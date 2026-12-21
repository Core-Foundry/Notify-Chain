/**
 * Adaptive Stellar RPC throttle handling (issue #1255).
 *
 * The existing pieces each solve half of the problem:
 *
 *   - `RpcRateLimiter` (rpc-rate-limiter.ts) throttles *our own* outgoing
 *     request rate with a token bucket — it is proactive and knows nothing
 *     about the provider's opinion of our traffic.
 *   - `StellarRpcManager` detects HTTP 429 as a failover condition and moves
 *     to the next endpoint, but its retry loop is immediate: under a
 *     provider-wide throttle every endpoint fails in quick succession, which
 *     is exactly the aggressive re-request behaviour that keeps the
 *     throttling alive.
 *
 * This controller owns the *reactive* half:
 *
 *   1. Detect provider rate-limit responses (HTTP 429, provider phrasing
 *      such as "too many requests" / "rate limit exceeded" / "quota", and
 *      SDK errors carrying a Retry-After header).
 *   2. Honour Retry-After when the provider supplies one, clamped by a
 *      configurable ceiling so a hostile or misbehaving endpoint cannot
 *      stall ingestion indefinitely.
 *   3. Fall back to jittered exponential backoff (reusing the shared
 *      `retry-backoff-config` calculator used by the notification retry
 *      schedulers) when no Retry-After is present.
 *   4. Adaptively widen the polling interval while throttling persists and
 *      decay it back toward the configured base once the provider recovers,
 *      so normal polling resumes without a restart.
 *   5. Expose counters and the live backoff/poll-interval state through a
 *      snapshot consumed by the indexing-health endpoint and structured
 *      logs.
 *
 * Throttle episodes never count as reconnection attempts: an RPC throttle is
 * an expected, transient condition, not an endpoint outage.
 */

import logger from '../utils/logger';
import {
  calculateBackoffDelay,
  resolveRetryBackoffConfig,
  type PartialRetryBackoffConfig,
  type RetryBackoffConfig,
} from '../utils/retry-backoff-config';

// ---------------------------------------------------------------------------
// Detection helpers (pure, exported for unit tests)
// ---------------------------------------------------------------------------

/** Ceiling applied to any Retry-After value we honour, by default. */
export const DEFAULT_MAX_RETRY_AFTER_MS = 60_000;
/** Default ceiling for the adaptive poll interval while throttled. */
export const DEFAULT_MAX_POLL_INTERVAL_MS = 300_000;
/** Default poll interval used before any configuration arrives. */
export const DEFAULT_BASE_POLL_INTERVAL_MS = 30_000;

const THROTTLE_MESSAGE_PATTERNS = [
  'too many requests',
  'rate limit',
  'ratelimit',
  'rate-limit',
  'throttl', // matches throttle/throttled/throttling
  'limit exceeded',
  'quota exceeded',
  'http 429',
  'status code 429',
  'response status: 429',
];

export interface RpcThrottleDetection {
  /** Whether the error represents a provider rate-limit response. */
  throttled: boolean;
  /** Retry-After honoured from the response, in ms, when parseable. */
  retryAfterMs: number | null;
  /** Short human explanation for logs and metrics. */
  detail: string;
}

/**
 * Parses an HTTP `Retry-After` value into milliseconds.
 *
 * Per RFC 7231 the header is either delay-seconds ("120") or an HTTP-date.
 * Stellar SDK errors surface it in a handful of shapes (`response.headers`,
 * `headers`, axios-style `retryAfter`), all of which are accepted.
 * Returns `null` when the value is absent or unusable — callers then fall
 * back to exponential backoff.
 */
export function parseRetryAfterMs(
  raw: unknown,
  now: () => number = Date.now,
): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }

  // Numeric form: SDKs usually expose milliseconds when numeric.
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 0 ? raw : null;
  }

  if (typeof raw !== 'string') {
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed === '') {
    return null;
  }

  // Delay-seconds form (the RFC default).
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return seconds > 0 ? seconds * 1_000 : null;
  }

  // HTTP-date form.
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    const deltaMs = parsed - now();
    return deltaMs > 0 ? deltaMs : null;
  }

  return null;
}

/** Reads the Retry-After value off an SDK/network error object, if present. */
function extractRetryAfterMsFromError(
  error: Record<string, any>,
  now: () => number,
): number | null {
  const candidates: unknown[] = [
    error.retryAfterMs,
    error.retryAfter,
    error.response?.headers?.['retry-after'],
    error.response?.headers?.['Retry-After'],
    error.response?.headers?.get?.('retry-after'),
    error.response?.headers?.get?.('Retry-After'),
    error.headers?.['retry-after'],
    error.headers?.['Retry-After'],
    error.headers?.get?.('retry-after'),
    error.headers?.get?.('Retry-After'),
  ];

  for (const candidate of candidates) {
    const ms = parseRetryAfterMs(candidate, now);
    if (ms !== null) {
      return ms;
    }
  }
  return null;
}

/**
 * Classifies an error raised by the RPC layer (including the aggregated
 * multi-endpoint error thrown by `StellarRpcManager.executeWithFallback`,
 * which embeds each endpoint's failure reason text) as a provider
 * rate-limit response or not.
 */
export function detectRpcThrottle(
  error: unknown,
  now: () => number = Date.now,
): RpcThrottleDetection {
  if (!error) {
    return { throttled: false, retryAfterMs: null, detail: 'empty error' };
  }

  const errObj = error as Record<string, any>;
  const message = String(errObj.message ?? error);
  const status = Number(
    errObj.status ??
      errObj.statusCode ??
      errObj.response?.status ??
      errObj.response?.statusCode ??
      0,
  );

  if (status === 429) {
    return {
      throttled: true,
      retryAfterMs: extractRetryAfterMsFromError(errObj, now),
      detail: `HTTP 429 from RPC provider${message ? `: ${message}` : ''}`,
    };
  }

  const lowerMessage = message.toLowerCase();
  const matched = THROTTLE_MESSAGE_PATTERNS.find((pattern) =>
    lowerMessage.includes(pattern),
  );

  if (matched) {
    return {
      throttled: true,
      retryAfterMs: extractRetryAfterMsFromError(errObj, now),
      detail: `RPC provider throttle signal "${matched}"${message ? `: ${message}` : ''}`,
    };
  }

  return { throttled: false, retryAfterMs: null, detail: message || 'unknown error' };
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export interface RpcThrottleControllerOptions {
  /** Enables adaptive handling. Defaults to true. */
  enabled?: boolean;
  /** Configured (base) poll interval the loop returns to after recovery. */
  basePollIntervalMs?: number;
  /** Ceiling for the adaptive poll interval while a provider is throttling. */
  maxPollIntervalMs?: number;
  /** Ceiling applied to any honoured Retry-After value. */
  maxRetryAfterMs?: number;
  /**
   * Backoff parameters for the exponential-with-jitter pause between
   * throttle episodes. Validated and defaulted through the shared
   * `resolveRetryBackoffConfig`.
   */
  backoff?: PartialRetryBackoffConfig;
  /** Injectable clock and sleeper so tests stay deterministic. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface RpcThrottleSnapshot {
  enabled: boolean;
  /** Whether the controller currently holds the poll loop back. */
  currentlyThrottled: boolean;
  /** Consecutive throttle responses observed without an intervening success. */
  consecutiveThrottles: number;
  /** Total rate-limit responses detected since the last reset. */
  totalThrottles: number;
  /** Completed throttle episodes (throttled → recovered transitions). */
  throttleEpisodes: number;
  /** Retry-After values honoured (used rather than computed backoff). */
  retryAfterHonored: number;
  /** Retry-After values clamped to the configured ceiling. */
  retryAfterClamped: number;
  /** Successful polls recorded since the last reset. */
  totalSuccesses: number;
  /** Remaining pause before the next poll attempt, in ms. */
  pauseRemainingMs: number;
  /** Pause applied by the most recent throttle record, in ms. */
  lastPauseMs: number | null;
  lastThrottleAt: string | null;
  lastRecoveryAt: string | null;
  /** Poll interval currently in effect, in ms. */
  effectivePollIntervalMs: number;
  basePollIntervalMs: number;
  maxPollIntervalMs: number;
  /** Resolved backoff parameters (jitter/initial/multiplier/max). */
  backoff: Pick<RetryBackoffConfig, 'initialDelayMs' | 'multiplier' | 'maxDelayMs' | 'jitter'>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (timer && typeof (timer as any).unref === 'function') {
      (timer as any).unref();
    }
  });
}

/**
 * Tracks provider rate-limit responses and converts them into pauses and an
 * adaptive poll interval for the event subscriber's loop.
 *
 * Intentionally holds no reference to the subscriber or the RPC manager:
 * the subscriber feeds detections in (`recordThrottle` / `recordSuccess`) and
 * reads pauses and delays out. That keeps the controller unit-testable in
 * isolation and lets the API layer expose its snapshot without reaching into
 * subscriber internals.
 */
export class RpcThrottleController {
  private enabled = true;
  private basePollIntervalMs = DEFAULT_BASE_POLL_INTERVAL_MS;
  private maxPollIntervalMs = DEFAULT_MAX_POLL_INTERVAL_MS;
  private maxRetryAfterMs = DEFAULT_MAX_RETRY_AFTER_MS;
  private backoff: RetryBackoffConfig;
  private readonly now: () => number;
  private readonly sleepImpl: (ms: number) => Promise<void>;

  private pauseUntil: number | null = null;
  private lastPauseMs: number | null = null;
  private consecutiveThrottles = 0;
  private effectivePollIntervalMs = DEFAULT_BASE_POLL_INTERVAL_MS;

  private totalThrottles = 0;
  private throttleEpisodes = 0;
  private retryAfterHonored = 0;
  private retryAfterClamped = 0;
  private totalSuccesses = 0;
  private lastThrottleAt: number | null = null;
  private lastRecoveryAt: number | null = null;

  constructor(options: RpcThrottleControllerOptions = {}) {
    this.backoff = resolveRetryBackoffConfig(options.backoff ?? {});
    this.now = options.now ?? Date.now;
    this.sleepImpl = options.sleep ?? defaultSleep;
    this.configure(options);
  }

  /**
   * (Re)applies configuration. Safe to call repeatedly; counters and any
   * active pause are preserved so a mid-flight reconfigure cannot silently
   * drop a pending backoff.
   */
  configure(options: RpcThrottleControllerOptions): void {
    if (options.enabled !== undefined) {
      this.enabled = options.enabled;
    }
    if (options.basePollIntervalMs !== undefined) {
      this.basePollIntervalMs = Math.max(0, options.basePollIntervalMs);
      // If the configured interval shrank below the currently effective one
      // while healthy, adopt it immediately so widening starts from the right
      // baseline. A pause already in flight is deliberately untouched.
      if (this.consecutiveThrottles === 0) {
        this.effectivePollIntervalMs = this.basePollIntervalMs;
      }
    }
    if (options.maxPollIntervalMs !== undefined) {
      this.maxPollIntervalMs = Math.max(
        options.maxPollIntervalMs,
        this.basePollIntervalMs,
      );
    }
    if (options.maxRetryAfterMs !== undefined) {
      this.maxRetryAfterMs = Math.max(0, options.maxRetryAfterMs);
    }
    if (options.backoff !== undefined) {
      this.backoff = resolveRetryBackoffConfig(options.backoff);
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Pause the controller is still holding, in ms (0 once it has elapsed). */
  pauseRemainingMs(): number {
    if (this.pauseUntil === null) {
      return 0;
    }
    return Math.max(0, this.pauseUntil - this.now());
  }

  /**
   * Records a provider rate-limit response and computes the pause to apply.
   *
   * The pause is `max(honoured Retry-After, jittered exponential backoff)`
   * clamped by the Retry-After ceiling; the Retry-After always wins when it
   * is longer, because the provider is the authority on its own limits.
   */
  recordThrottle(
    detection: RpcThrottleDetection,
    context?: { requestId?: string; retryAfterMs?: number | null },
  ): number {
    const rawRetryAfter =
      context?.retryAfterMs !== undefined && context.retryAfterMs !== null
        ? context.retryAfterMs
        : detection.retryAfterMs;

    if (!this.enabled) {
      // Counters still advance so operators can see throttling even with
      // adaptive handling switched off; no pause is imposed.
      this.totalThrottles++;
      this.consecutiveThrottles++;
      this.lastThrottleAt = this.now();
      return 0;
    }

    this.totalThrottles++;
    this.consecutiveThrottles++;
    this.lastThrottleAt = this.now();

    const backoffMs = calculateBackoffDelay(
      // Retry index counts retries already attempted; the first observed
      // throttle therefore uses the initial delay, matching the shared
      // calculator's contract.
      this.consecutiveThrottles - 1,
      this.backoff,
    );

    let pauseMs = backoffMs;
    let honoredRetryAfter = false;

    if (rawRetryAfter !== null && rawRetryAfter !== undefined && rawRetryAfter > 0) {
      const clamped = Math.min(rawRetryAfter, this.maxRetryAfterMs);
      if (clamped < rawRetryAfter) {
        this.retryAfterClamped++;
      }
      // Only let Retry-After *extend* the pause; a shorter header value
      // never shortens the safety backoff computed locally.
      if (clamped > pauseMs) {
        pauseMs = clamped;
        honoredRetryAfter = true;
      } else {
        this.retryAfterHonored++;
      }
    }

    pauseMs = Math.min(Math.max(pauseMs, 0), this.maxPollIntervalMs);
    this.lastPauseMs = pauseMs;
    this.pauseUntil = this.now() + pauseMs;

    // Widen the poll interval exponentially (same multiplier as the pause
    // schedule) and clamp it at the configured ceiling.
    this.effectivePollIntervalMs = Math.min(
      Math.max(
        Math.round(this.effectivePollIntervalMs * this.backoff.multiplier),
        this.basePollIntervalMs,
      ),
      this.maxPollIntervalMs,
    );

    logger.warn('Stellar RPC rate limit detected; backing off', {
      requestId: context?.requestId,
      detail: detection.detail,
      consecutiveThrottles: this.consecutiveThrottles,
      pauseMs,
      retryAfterMs: rawRetryAfter ?? null,
      retryAfterHonored: honoredRetryAfter,
      effectivePollIntervalMs: this.effectivePollIntervalMs,
    });

    return pauseMs;
  }

  /**
   * Records a successful poll. Ends the current throttle episode (if any)
   * and steps the poll interval back down toward the configured base, so
   * normal polling resumes progressively instead of snapping back.
   */
  recordSuccess(): void {
    this.totalSuccesses++;
    this.consecutiveThrottles = 0;

    if (this.pauseUntil !== null) {
      this.pauseUntil = null;
      this.throttleEpisodes++;
      this.lastRecoveryAt = this.now();
      logger.info('Stellar RPC rate limit recovered; resuming normal polling', {
        effectivePollIntervalMs: this.effectivePollIntervalMs,
        totalThrottles: this.totalThrottles,
      });
    }

    if (this.effectivePollIntervalMs > this.basePollIntervalMs) {
      // Decay by the backoff multiplier's reciprocal: each successful poll
      // undoes one widening step. Guarded so the interval lands exactly on
      // the base rather than oscillating beneath it.
      const decayed = this.effectivePollIntervalMs / this.backoff.multiplier;
      this.effectivePollIntervalMs =
        decayed <= this.basePollIntervalMs
          ? this.basePollIntervalMs
          : Math.round(decayed);
    }
  }

  /**
   * Sleeps for the remaining pause, if any, before the caller issues its
   * next RPC poll. Returns the milliseconds actually waited so callers can
   * log honest cycle durations.
   */
  async waitIfNeeded(context?: { requestId?: string }): Promise<number> {
    const remaining = this.pauseRemainingMs();
    if (remaining <= 0) {
      return 0;
    }

    logger.info('Stellar RPC throttle pause active; delaying next poll', {
      requestId: context?.requestId,
      pauseRemainingMs: remaining,
    });

    await this.sleepImpl(remaining);
    return remaining;
  }

  /**
   * Poll delay the subscriber should apply after a *successful* cycle:
   * the adaptive interval while recovering from throttling, the configured
   * base once healthy.
   */
  nextPollDelayMs(): number {
    return this.pauseRemainingMs() > 0
      ? Math.max(this.pauseRemainingMs(), this.effectivePollIntervalMs)
      : this.effectivePollIntervalMs;
  }

  /** Serialisable view consumed by the indexing-health endpoint. */
  snapshot(): RpcThrottleSnapshot {
    return {
      enabled: this.enabled,
      currentlyThrottled: this.pauseRemainingMs() > 0,
      consecutiveThrottles: this.consecutiveThrottles,
      totalThrottles: this.totalThrottles,
      throttleEpisodes: this.throttleEpisodes,
      retryAfterHonored: this.retryAfterHonored,
      retryAfterClamped: this.retryAfterClamped,
      totalSuccesses: this.totalSuccesses,
      pauseRemainingMs: this.pauseRemainingMs(),
      lastPauseMs: this.lastPauseMs,
      lastThrottleAt:
        this.lastThrottleAt !== null ? new Date(this.lastThrottleAt).toISOString() : null,
      lastRecoveryAt:
        this.lastRecoveryAt !== null ? new Date(this.lastRecoveryAt).toISOString() : null,
      effectivePollIntervalMs: this.effectivePollIntervalMs,
      basePollIntervalMs: this.basePollIntervalMs,
      maxPollIntervalMs: this.maxPollIntervalMs,
      backoff: {
        initialDelayMs: this.backoff.initialDelayMs,
        multiplier: this.backoff.multiplier,
        maxDelayMs: this.backoff.maxDelayMs,
        jitter: this.backoff.jitter,
      },
    };
  }

  /** Returns the controller to its post-construction state. */
  reset(): void {
    this.pauseUntil = null;
    this.lastPauseMs = null;
    this.consecutiveThrottles = 0;
    this.effectivePollIntervalMs = this.basePollIntervalMs;
    this.totalThrottles = 0;
    this.throttleEpisodes = 0;
    this.retryAfterHonored = 0;
    this.retryAfterClamped = 0;
    this.totalSuccesses = 0;
    this.lastThrottleAt = null;
    this.lastRecoveryAt = null;
  }
}

/**
 * Process-wide controller shared by the event subscriber and the API layer
 * (mirrors the `pollingMetrics` singleton pattern). The subscriber owns
 * configuration; `/api/indexing/health` only reads the snapshot.
 */
export const rpcThrottleController = new RpcThrottleController();
