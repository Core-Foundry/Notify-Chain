/**
 * Event source health classification (issue #1309).
 *
 * A successful RPC call does not mean the event source is useful: an RPC
 * node that has stopped ingesting still answers `getLatestLedger`, just with
 * an old ledger. This module turns one probe of the source into one of three
 * states:
 *
 * - `unavailable` — the RPC could not be reached, timed out, errored, or
 *   answered without a usable ledger sequence. No data can be read.
 * - `stale` — the RPC answered, but its latest ledger is older than
 *   `staleAfterMs` (default 60 s; Stellar closes a ledger about every 5 s).
 *   Reads succeed but return old data.
 * - `healthy` — the RPC answered with a ledger that closed within
 *   `staleAfterMs`.
 *
 * Ledger age comes from the ledger's `closeTime`. When the RPC omits it, the
 * classifier falls back to how long the reported sequence has stayed the same
 * across probes. Until the sequence has been seen to advance, it is assumed
 * fresh: one probe alone cannot tell whether a sequence is stuck.
 */

import * as StellarSDK from '@stellar/stellar-sdk';

export type EventSourceHealthStatus = 'healthy' | 'stale' | 'unavailable';

export const DEFAULT_STALE_AFTER_MS = 60_000;
export const DEFAULT_PROBE_TIMEOUT_MS = 5_000;

/** The raw outcome of asking the RPC for its latest ledger. */
export type EventSourceProbe =
  | { reachable: true; latestLedger: number | null; closeTimeMs: number | null }
  | { reachable: false; error: string };

export interface EventSourceHealth {
  status: EventSourceHealthStatus;
  checkedAt: string;
  latestLedger: number | null;
  /** ISO time the latest ledger closed, when known. */
  latestLedgerClosedAt: string | null;
  /** Milliseconds since the latest ledger closed (or stopped advancing). Null when unknown. */
  ledgerAgeMs: number | null;
  staleAfterMs: number;
  /** Why the source is not healthy. Null when healthy. */
  detail: string | null;
}

/** Parses the RPC's `closeTime` (Unix seconds as a string or number) into milliseconds. */
export function parseCloseTimeMs(closeTime: unknown): number | null {
  const seconds =
    typeof closeTime === 'number'
      ? closeTime
      : typeof closeTime === 'string' && /^\d+$/.test(closeTime.trim())
        ? Number(closeTime.trim())
        : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

/**
 * Classifies event source health over successive probes. Keeps the last
 * sequence it saw so that sources without `closeTime` can still be judged.
 */
export class EventSourceHealthClassifier {
  private lastSequence: number | null = null;
  private sequenceSeenAt: number | null = null;

  constructor(private readonly staleAfterMs: number = DEFAULT_STALE_AFTER_MS) {
    if (!Number.isFinite(staleAfterMs) || staleAfterMs <= 0) {
      throw new Error('staleAfterMs must be a positive number');
    }
  }

  classify(probe: EventSourceProbe, now: number = Date.now()): EventSourceHealth {
    const base = {
      checkedAt: new Date(now).toISOString(),
      staleAfterMs: this.staleAfterMs,
    };

    if (!probe.reachable) {
      return {
        ...base,
        status: 'unavailable',
        latestLedger: null,
        latestLedgerClosedAt: null,
        ledgerAgeMs: null,
        detail: `Event source unreachable: ${probe.error}`,
      };
    }

    const { latestLedger, closeTimeMs } = probe;
    if (latestLedger === null || !Number.isInteger(latestLedger) || latestLedger <= 0) {
      return {
        ...base,
        status: 'unavailable',
        latestLedger: null,
        latestLedgerClosedAt: null,
        ledgerAgeMs: null,
        detail: 'Event source responded without a usable ledger sequence.',
      };
    }

    if (latestLedger !== this.lastSequence) {
      this.lastSequence = latestLedger;
      this.sequenceSeenAt = now;
    }

    // Prefer the ledger's own close time; fall back to how long this sequence
    // has been reported unchanged.
    const ledgerAgeMs =
      closeTimeMs !== null
        ? Math.max(0, now - closeTimeMs)
        : this.sequenceSeenAt !== null
          ? now - this.sequenceSeenAt
          : null;
    const latestLedgerClosedAt = closeTimeMs !== null ? new Date(closeTimeMs).toISOString() : null;

    if (ledgerAgeMs !== null && ledgerAgeMs > this.staleAfterMs) {
      return {
        ...base,
        status: 'stale',
        latestLedger,
        latestLedgerClosedAt,
        ledgerAgeMs,
        detail: `Latest ledger ${latestLedger} is ${Math.round(ledgerAgeMs / 1000)}s old (limit ${Math.round(
          this.staleAfterMs / 1000,
        )}s).`,
      };
    }

    return {
      ...base,
      status: 'healthy',
      latestLedger,
      latestLedgerClosedAt,
      ledgerAgeMs,
      detail: null,
    };
  }
}

/** Probes the RPC once with a timeout. Never throws. */
export async function probeEventSource(
  rpcUrl: string,
  timeoutMs: number = DEFAULT_PROBE_TIMEOUT_MS,
  getLatestLedger: () => Promise<unknown> = () =>
    new StellarSDK.rpc.Server(rpcUrl).getLatestLedger(),
): Promise<EventSourceProbe> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
    });
    const latest = (await Promise.race([getLatestLedger(), timeout])) as {
      sequence?: unknown;
      closeTime?: unknown;
    } | null;
    const sequence = typeof latest?.sequence === 'number' ? latest.sequence : null;
    return {
      reachable: true,
      latestLedger: sequence,
      closeTimeMs: parseCloseTimeMs(latest?.closeTime),
    };
  } catch (error) {
    return { reachable: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
