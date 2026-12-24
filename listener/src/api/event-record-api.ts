/**
 * Event Record Retrieval API (#1319).
 *
 *   GET /api/events/records/:eventId?contractAddress=<C...>
 *
 * Retrieves a single event record through the unified active/archived
 * retrieval interface: the response identifies where the record lives
 * (`origin: 'active' | 'archived'`, plus an explicit `archived` flag) and,
 * for archived records, carries `archivedAt` and the archived-record shape so
 * archival data stays distinguishable from active storage.
 */

import http from 'http';
import logger from '../utils/logger';
import { sendOk, sendErr, ErrorCode } from '../utils/response';
import {
  InputValidator,
  isValidStellarContractId,
  ValidationError,
  validationErrorBody,
} from '../utils/validation';
import { EventRecordRetrievalService } from '../services/event-record-retrieval';

const RECORD_PATTERN = /^\/api\/events\/records\/([^/]+)$/;

export interface EventRecordRoutesDeps {
  /** Unified active/archived retrieval service (optional; 503 when absent). */
  retrieval?: EventRecordRetrievalService | null;
}

export interface EventRecordRequestMeta {
  requestId: string;
  correlationId: string;
  startTime: number;
}

/**
 * Handles `/api/events/records/:eventId`. Returns `true` when the request
 * matched the route and a response was sent. Must be dispatched before the
 * `/api/events` prefix handler in the events server.
 */
export async function handleEventRecordRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  deps: EventRecordRoutesDeps,
  meta: EventRecordRequestMeta,
): Promise<boolean> {
  const match = RECORD_PATTERN.exec(url.pathname);
  if (!match) {
    return false;
  }

  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendErr(res, 405, `Method ${req.method} not allowed`, ErrorCode.METHOD_NOT_ALLOWED);
    return true;
  }

  const eventId = decodeURIComponent(match[1]);
  const contractAddress = url.searchParams.get('contractAddress');

  const v = new InputValidator();
  v.check(!!eventId.trim(), 'eventId', 'must be a non-empty path segment');
  v.check(
    isValidStellarContractId(contractAddress),
    'contractAddress',
    'is required and must be a valid Stellar contract address (56 characters starting with "C")',
  );
  if (v.hasIssues()) {
    sendErr(
      res,
      400,
      'Invalid event record request',
      ErrorCode.VALIDATION_ERROR,
      validationErrorBody(new ValidationError(v.getIssues())),
    );
    return true;
  }

  const retrieval = deps.retrieval ?? null;
  if (!retrieval) {
    sendErr(res, 503, 'Event record retrieval is not configured', ErrorCode.SERVICE_UNAVAILABLE);
    return true;
  }

  logger.info('Handling GET /api/events/records/:eventId', {
    requestId: meta.requestId,
    correlationId: meta.correlationId,
    eventId,
    contractAddress,
  });

  try {
    const result = await retrieval.getEventRecord(eventId, contractAddress as string);
    if (!result) {
      sendErr(res, 404, 'Event record not found', ErrorCode.NOT_FOUND);
      return true;
    }
    sendOk(res, 200, result);
    logger.info('GET /api/events/records/:eventId complete', {
      requestId: meta.requestId,
      correlationId: meta.correlationId,
      origin: result.origin,
      archived: result.archived,
      durationMs: Date.now() - meta.startTime,
    });
    return true;
  } catch (error) {
    logger.error('Event record retrieval failed', {
      error,
      requestId: meta.requestId,
      correlationId: meta.correlationId,
      eventId,
      contractAddress,
    });
    sendErr(res, 500, 'Event record retrieval failed', ErrorCode.INTERNAL_ERROR);
    return true;
  }
}
