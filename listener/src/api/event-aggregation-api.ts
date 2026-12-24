/**
 * Event Aggregation API (#1318).
 *
 *   GET /api/events/aggregations?groupBy=method|category&windowMs=<ms>
 *
 * Groups the events currently available to the listener by their associated
 * contract method (default) or notification category, over the configured
 * aggregation window (EVENT_AGGREGATION_WINDOW_MS) or a validated per-request
 * `windowMs` override. Response counts reconcile with the underlying event
 * records: every in-window event is counted exactly once, either in a group
 * or in the unmapped bucket, and unsupported metadata is reported with a
 * per-reason breakdown instead of being dropped.
 */

import http from 'http';
import logger from '../utils/logger';
import { sendOk, sendErr, ErrorCode } from '../utils/response';
import { ValidationError, validationErrorBody } from '../utils/validation';
import {
  EventAggregationService,
  getEventAggregationService,
  MIN_EVENT_AGGREGATION_WINDOW_MS,
  MAX_EVENT_AGGREGATION_WINDOW_MS,
} from '../services/event-aggregation-service';
import { eventRegistry } from '../store/event-registry';

const AGGREGATION_PATH = '/api/events/aggregations';

export interface EventAggregationRoutesDeps {
  /** Configured aggregation service; falls back to the process default. */
  service?: EventAggregationService | null;
}

export interface EventAggregationRequestMeta {
  requestId: string;
  correlationId: string;
  startTime: number;
}

function parseDimension(raw: string | null): 'method' | 'category' {
  if (raw === null || raw === '') return 'method';
  if (raw === 'method' || raw === 'category') return raw;
  throw new ValidationError({
    field: 'groupBy',
    message: 'must be one of: method, category',
  });
}

function parseWindowOverride(raw: string | null): number | undefined {
  if (raw === null || raw === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    throw new ValidationError({
      field: 'windowMs',
      message: `must be an integer between ${MIN_EVENT_AGGREGATION_WINDOW_MS} and ${MAX_EVENT_AGGREGATION_WINDOW_MS}`,
    });
  }
  if (parsed < MIN_EVENT_AGGREGATION_WINDOW_MS || parsed > MAX_EVENT_AGGREGATION_WINDOW_MS) {
    throw new ValidationError({
      field: 'windowMs',
      message: `must be between ${MIN_EVENT_AGGREGATION_WINDOW_MS} and ${MAX_EVENT_AGGREGATION_WINDOW_MS}`,
    });
  }
  return parsed;
}

/**
 * Handles `/api/events/aggregations`. Returns `true` when the request
 * matched the aggregation path and a response was sent. Must be dispatched
 * before the `/api/events` prefix handler in the events server.
 */
export function handleEventAggregationRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  deps: EventAggregationRoutesDeps,
  meta: EventAggregationRequestMeta,
): boolean {
  if (url.pathname !== AGGREGATION_PATH) {
    return false;
  }

  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendErr(res, 405, `Method ${req.method} not allowed`, ErrorCode.METHOD_NOT_ALLOWED);
    return true;
  }

  let dimension: 'method' | 'category';
  let windowOverrideMs: number | undefined;
  try {
    dimension = parseDimension(url.searchParams.get('groupBy'));
    windowOverrideMs = parseWindowOverride(url.searchParams.get('windowMs'));
  } catch (error) {
    if (error instanceof ValidationError) {
      sendErr(
        res,
        400,
        'Invalid event aggregation request',
        ErrorCode.VALIDATION_ERROR,
        validationErrorBody(error),
      );
      return true;
    }
    throw error;
  }

  const service = deps.service ?? getEventAggregationService();
  const events = eventRegistry.getEvents();
  const snapshot = service.snapshot(dimension, events, windowOverrideMs);

  logger.info('Handling GET /api/events/aggregations', {
    requestId: meta.requestId,
    correlationId: meta.correlationId,
    dimension,
    windowMs: snapshot.windowMs,
    totalEventsConsidered: snapshot.totalEventsConsidered,
    groupedEvents: snapshot.groupedEvents,
    unmappedEvents: snapshot.unmappedEvents,
  });

  sendOk(res, 200, snapshot);

  logger.info('GET /api/events/aggregations complete', {
    requestId: meta.requestId,
    correlationId: meta.correlationId,
    durationMs: Date.now() - meta.startTime,
  });

  return true;
}
