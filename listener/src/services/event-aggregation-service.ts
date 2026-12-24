/**
 * Event aggregation service (#1318).
 *
 * Groups the events currently available to the listener (the in-process
 * event registry) by their associated contract method or notification
 * category, over a configurable aggregation window. Aggregation is a pure
 * read over the stored event records: every event inside the window is
 * counted exactly once, either in a group or in the unmapped bucket, so
 * group counts always reconcile with the underlying event records.
 *
 * Unsupported metadata is never dropped silently: events with a missing
 * event name, an event absent from the catalog, or a catalog entry without
 * the requested dimension (e.g. a TaskBounty event aggregated by category)
 * are counted under `unmapped` with a per-reason breakdown and a bounded
 * list of the offending event names.
 */

import logger from '../utils/logger';
import {
  EventGroupUnmappedReason,
  EventGroupCategory,
  resolveEventGroup,
} from './event-group-catalog';

export type EventAggregationDimension = 'method' | 'category';

/** Bounds for the aggregation window, including per-request overrides. */
export const MIN_EVENT_AGGREGATION_WINDOW_MS = 1_000;
export const MAX_EVENT_AGGREGATION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_EVENT_AGGREGATION_WINDOW_MS = 60 * 60 * 1000;

export interface AggregatableEvent {
  eventName: string | null;
  topic?: readonly string[];
  receivedAt: number;
}

export interface EventAggregationGroup {
  /** Grouping key: contract method name or category, per the dimension. */
  key: string;
  count: number;
  category: EventGroupCategory | null;
  contractMethod: string | null;
}

export interface EventAggregationSnapshot {
  dimension: EventAggregationDimension;
  /** Aggregation window length in milliseconds. */
  windowMs: number;
  windowStart: number;
  windowEnd: number;
  /** Events inside the window considered by this aggregation. */
  totalEventsConsidered: number;
  /** Events the aggregation excluded because they fall outside the window. */
  eventsOutsideWindow: number;
  /** Events placed into a group; plus unmapped, reconciles with total. */
  groupedEvents: number;
  /** Events that could not be attributed to the requested dimension. */
  unmappedEvents: number;
  /** True when grouped + unmapped equals the events considered. */
  countsReconciled: boolean;
  groups: EventAggregationGroup[];
  unmapped: {
    reasons: Partial<Record<string, number>>;
    unsupportedEventNames: Array<{ name: string; count: number }>;
  };
}

export interface EventAggregationServiceOptions {
  /** Aggregation window; defaults to EVENT_AGGREGATION_WINDOW_MS's default. */
  windowMs?: number;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
  /** Cap on distinct unsupported event names reported. Default 25. */
  maxUnsupportedNames?: number;
}

function sanitizeWindowMs(windowMs: number): number {
  if (!Number.isFinite(windowMs) || windowMs < MIN_EVENT_AGGREGATION_WINDOW_MS) {
    return DEFAULT_EVENT_AGGREGATION_WINDOW_MS;
  }
  return Math.min(windowMs, MAX_EVENT_AGGREGATION_WINDOW_MS);
}

/**
 * Pure aggregation over a supplied event list. Kept free of I/O so the
 * count-reconciliation invariant is directly testable.
 */
export function aggregateEvents(
  events: readonly AggregatableEvent[],
  dimension: EventAggregationDimension,
  options: EventAggregationServiceOptions = {},
): EventAggregationSnapshot {
  const now = options.now ? options.now() : Date.now();
  const windowMs = sanitizeWindowMs(options.windowMs ?? DEFAULT_EVENT_AGGREGATION_WINDOW_MS);
  const windowStart = now - windowMs;

  let totalEventsConsidered = 0;
  let eventsOutsideWindow = 0;
  let unmappedEvents = 0;
  const reasons: Record<string, number> = {};
  const unsupportedNames = new Map<string, number>();
  const groups = new Map<string, EventAggregationGroup>();

  for (const event of events) {
    if (typeof event?.receivedAt !== 'number' || event.receivedAt < windowStart) {
      eventsOutsideWindow++;
      continue;
    }
    totalEventsConsidered++;

    const eventName =
      typeof event.eventName === 'string' && event.eventName.trim().length > 0
        ? event.eventName
        : null;
    if (!eventName) {
      unmappedEvents++;
      reasons[EventGroupUnmappedReason.MissingEventName] =
        (reasons[EventGroupUnmappedReason.MissingEventName] ?? 0) + 1;
      continue;
    }

    const group = resolveEventGroup(eventName, event.topic ?? []);
    if (!group) {
      unmappedEvents++;
      reasons[EventGroupUnmappedReason.EventNotInCatalog] =
        (reasons[EventGroupUnmappedReason.EventNotInCatalog] ?? 0) + 1;
      unsupportedNames.set(eventName, (unsupportedNames.get(eventName) ?? 0) + 1);
      continue;
    }

    const key = dimension === 'method' ? group.contractMethod : group.category;
    if (!key) {
      unmappedEvents++;
      reasons[
        dimension === 'method'
          ? EventGroupUnmappedReason.MethodNotAvailable
          : EventGroupUnmappedReason.CategoryNotAvailable
      ] =
        (reasons[
          dimension === 'method'
            ? EventGroupUnmappedReason.MethodNotAvailable
            : EventGroupUnmappedReason.CategoryNotAvailable
        ] ?? 0) + 1;
      unsupportedNames.set(eventName, (unsupportedNames.get(eventName) ?? 0) + 1);
      continue;
    }

    const entry = groups.get(key) ?? {
      key,
      count: 0,
      category: group.category,
      contractMethod: group.contractMethod,
    };
    entry.count++;
    groups.set(key, entry);
  }

  const sortedGroups = Array.from(groups.values()).sort((a, b) => b.count - a.count);
  const groupedEvents = sortedGroups.reduce((sum, g) => sum + g.count, 0);
  const nameCap = options.maxUnsupportedNames ?? 25;
  const unsupportedEventNames = Array.from(unsupportedNames.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(0, nameCap))
    .map(([name, count]) => ({ name, count }));

  return {
    dimension,
    windowMs,
    windowStart,
    windowEnd: now,
    totalEventsConsidered,
    eventsOutsideWindow,
    groupedEvents,
    unmappedEvents,
    countsReconciled: groupedEvents + unmappedEvents === totalEventsConsidered,
    groups: sortedGroups,
    unmapped: { reasons, unsupportedEventNames },
  };
}

/**
 * Service wrapper holding the configured aggregation period. Reads the
 * process-wide event registry on demand; no background state, so a change
 * to the configured window takes effect on the next request.
 */
export class EventAggregationService {
  private readonly options: EventAggregationServiceOptions;

  constructor(options: EventAggregationServiceOptions = {}) {
    this.options = options;
  }

  /** The configured aggregation window, in milliseconds. */
  get windowMs(): number {
    return sanitizeWindowMs(this.options.windowMs ?? DEFAULT_EVENT_AGGREGATION_WINDOW_MS);
  }

  snapshot(
    dimension: EventAggregationDimension,
    events: readonly AggregatableEvent[],
    windowOverrideMs?: number,
  ): EventAggregationSnapshot {
    const snapshot = aggregateEvents(events, dimension, {
      ...this.options,
      windowMs: windowOverrideMs ?? this.windowMs,
    });
    logger.debug('Event aggregation snapshot produced', {
      dimension,
      windowMs: snapshot.windowMs,
      totalEventsConsidered: snapshot.totalEventsConsidered,
      groupedEvents: snapshot.groupedEvents,
      unmappedEvents: snapshot.unmappedEvents,
    });
    return snapshot;
  }
}

/**
 * Process-wide default service used when the server wiring does not provide
 * one (mirrors the analytics aggregator default-instance pattern).
 */
let defaultInstance: EventAggregationService | null = null;

export function getEventAggregationService(): EventAggregationService {
  if (!defaultInstance) {
    defaultInstance = new EventAggregationService();
  }
  return defaultInstance;
}

export function setEventAggregationService(instance: EventAggregationService | null): void {
  defaultInstance = instance;
}
