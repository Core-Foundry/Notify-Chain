import type { BlockchainEvent } from '../types/event';

/**
 * Event feed grouping by ledger sequence (#1296).
 *
 * Grouping is purely presentational: every input event appears in exactly
 * one group, in its original relative order, so individual records remain
 * fully accessible.
 */

export type EventFeedView = 'flat' | 'ledger';

export const EVENT_FEED_VIEW_STORAGE_KEY = 'notify-chain:event-feed-view';
export const DEFAULT_EVENT_FEED_VIEW: EventFeedView = 'flat';

export interface LedgerGroup {
  /** Ledger sequence, or null for events without a valid ledger number. */
  ledger: number | null;
  /** Stable key for rendering and collapse state. */
  key: string;
  events: BlockchainEvent[];
}

function ledgerOf(event: BlockchainEvent): number | null {
  return typeof event.ledger === 'number' && Number.isFinite(event.ledger) ? event.ledger : null;
}

/**
 * Group events by ledger sequence. Groups are ordered by ledger (ascending by
 * default) and events without a valid ledger are collected in a final
 * "unknown" group.
 */
export function groupEventsByLedger(
  events: readonly BlockchainEvent[],
  order: 'asc' | 'desc' = 'asc',
): LedgerGroup[] {
  const byLedger = new Map<number, BlockchainEvent[]>();
  const unknown: BlockchainEvent[] = [];

  for (const event of events) {
    const ledger = ledgerOf(event);
    if (ledger === null) {
      unknown.push(event);
      continue;
    }
    const bucket = byLedger.get(ledger);
    if (bucket) {
      bucket.push(event);
    } else {
      byLedger.set(ledger, [event]);
    }
  }

  const groups: LedgerGroup[] = [...byLedger.entries()]
    .sort(([a], [b]) => (order === 'asc' ? a - b : b - a))
    .map(([ledger, grouped]) => ({ ledger, key: `ledger-${ledger}`, events: grouped }));

  if (unknown.length > 0) {
    groups.push({ ledger: null, key: 'ledger-unknown', events: unknown });
  }

  return groups;
}

export function formatEventCount(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'event' : 'events'}`;
}

export function formatLedgerLabel(ledger: number | null): string {
  return ledger === null ? 'Unknown ledger' : `Ledger ${ledger.toLocaleString('en-US')}`;
}

export function isEventFeedView(value: unknown): value is EventFeedView {
  return value === 'flat' || value === 'ledger';
}

export function loadEventFeedView(): EventFeedView {
  try {
    const stored = localStorage.getItem(EVENT_FEED_VIEW_STORAGE_KEY);
    return isEventFeedView(stored) ? stored : DEFAULT_EVENT_FEED_VIEW;
  } catch {
    return DEFAULT_EVENT_FEED_VIEW;
  }
}

export function persistEventFeedView(view: EventFeedView): void {
  try {
    localStorage.setItem(EVENT_FEED_VIEW_STORAGE_KEY, view);
  } catch {
    // Storage may be unavailable; the choice then lasts for the session only.
  }
}
