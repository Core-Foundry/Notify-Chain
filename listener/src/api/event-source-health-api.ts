/**
 * GET /api/indexing/source-health — event source health (issue #1309).
 *
 * Probes the configured Stellar RPC and reports whether it is `healthy`,
 * `stale` (answering with old data) or `unavailable` (not answering).
 * Classification rules live in `services/event-source-health.ts` and are
 * documented in API.md. Always responds 200; read `status` for the result.
 */

import http from 'http';
import { sendOk } from '../utils/response';
import logger from '../utils/logger';
import {
  EventSourceHealthClassifier,
  EventSourceProbe,
  probeEventSource,
} from '../services/event-source-health';

export const EVENT_SOURCE_HEALTH_PATH = '/api/indexing/source-health';

export interface EventSourceHealthDeps {
  rpcUrl: string;
  /** Override for tests. Defaults to a process-wide classifier so state carries across requests. */
  classifier?: EventSourceHealthClassifier;
  /** Override for tests. Defaults to probing `rpcUrl`. */
  probe?: (rpcUrl: string) => Promise<EventSourceProbe>;
}

const defaultClassifier = new EventSourceHealthClassifier();

export async function handleEventSourceHealthRequest(
  res: http.ServerResponse,
  deps: EventSourceHealthDeps,
): Promise<void> {
  const probe = await (deps.probe ?? probeEventSource)(deps.rpcUrl);
  const health = (deps.classifier ?? defaultClassifier).classify(probe);
  if (health.status !== 'healthy') {
    logger.warn('Event source not healthy', {
      status: health.status,
      latestLedger: health.latestLedger,
      ledgerAgeMs: health.ledgerAgeMs,
      detail: health.detail,
    });
  }
  sendOk(res, 200, health);
}
