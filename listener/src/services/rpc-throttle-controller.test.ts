import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import logger from '../utils/logger';
import {
  RpcThrottleController,
  detectRpcThrottle,
  parseRetryAfterMs,
  rpcThrottleController,
  type RpcThrottleControllerOptions,
} from './rpc-throttle-controller';

jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

/**
 * Deterministic harness: a manual clock and a sleep recorder, plus jitter
 * disabled, so pause and interval arithmetic is exact (#1255).
 */
function makeController(
  overrides: Partial<RpcThrottleControllerOptions> = {},
): { controller: RpcThrottleController; sleeps: number[]; clock: { now: number } } {
  const clock = { now: 1_000_000 };
  const sleeps: number[] = [];
  const controller = new RpcThrottleController({
    enabled: true,
    basePollIntervalMs: 1_000,
    maxPollIntervalMs: 8_000,
    maxRetryAfterMs: 5_000,
    backoff: { initialDelayMs: 100, multiplier: 2, maxDelayMs: 1_000, jitter: false },
    now: () => clock.now,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...overrides,
  });
  return { controller, sleeps, clock };
}

const THROTTLE_429 = detectRpcThrottle(
  Object.assign(new Error('Too Many Requests'), { status: 429 }),
);

describe('parseRetryAfterMs (#1255)', () => {
  it('parses delay-seconds strings into milliseconds', () => {
    expect(parseRetryAfterMs('2')).toBe(2_000);
    expect(parseRetryAfterMs(' 120 ')).toBe(120_000);
  });

  it('accepts numeric millisecond values from SDK error objects', () => {
    expect(parseRetryAfterMs(1_500)).toBe(1_500);
  });

  it('parses HTTP-date values relative to the provided clock', () => {
    const fixedNow = () => Date.UTC(2026, 0, 1, 0, 0, 0);
    const future = new Date(fixedNow() + 30_000).toUTCString();
    expect(parseRetryAfterMs(future, fixedNow)).toBe(30_000);

    const past = new Date(fixedNow() - 30_000).toUTCString();
    expect(parseRetryAfterMs(past, fixedNow)).toBeNull();
  });

  it('rejects zero, empty and malformed values', () => {
    expect(parseRetryAfterMs('0')).toBeNull();
    expect(parseRetryAfterMs('')).toBeNull();
    expect(parseRetryAfterMs('soon')).toBeNull();
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs(undefined)).toBeNull();
  });
});

describe('detectRpcThrottle (#1255)', () => {
  it('detects a plain HTTP 429 status', () => {
    const detection = detectRpcThrottle(
      Object.assign(new Error('Too Many Requests'), { status: 429 }),
    );
    expect(detection.throttled).toBe(true);
    expect(detection.retryAfterMs).toBeNull();
    expect(detection.detail).toContain('HTTP 429');
  });

  it('extracts Retry-After from response headers on a 429', () => {
    const detection = detectRpcThrottle(
      Object.assign(new Error('rate limited'), {
        status: 429,
        response: { headers: { 'retry-after': '3' } },
      }),
    );
    expect(detection.throttled).toBe(true);
    expect(detection.retryAfterMs).toBe(3_000);
  });

  it('recognises provider throttle phrasing inside aggregated manager errors', () => {
    const aggregated = new Error(
      'Stellar RPC operation "getEvents" failed across 2 endpoint(s): ' +
        '[https://rpc.example.test]: RPC service rate limit exceeded (HTTP 429 / Rate Limited)',
    );
    const detection = detectRpcThrottle(aggregated);
    expect(detection.throttled).toBe(true);
  });

  it('recognises quota and throttle phrasing without an HTTP status', () => {
    expect(detectRpcThrottle(new Error('quota exceeded for this key')).throttled).toBe(true);
    expect(detectRpcThrottle(new Error('request was throttled by provider')).throttled).toBe(true);
  });

  it('does not classify unrelated transport errors as throttles', () => {
    expect(detectRpcThrottle(new Error('connect ECONNREFUSED 127.0.0.1:443')).throttled).toBe(false);
    expect(detectRpcThrottle(new Error('Contract data not found')).throttled).toBe(false);
    expect(detectRpcThrottle(null).throttled).toBe(false);
  });
});

describe('RpcThrottleController (#1255)', () => {
  const mockLogger = logger as jest.Mocked<typeof logger>;

  beforeEach(() => {
    jest.clearAllMocks();
    rpcThrottleController.reset();
  });

  describe('exponential backoff pauses', () => {
    it('grows the pause exponentially across consecutive throttles and caps it', () => {
      const { controller } = makeController();

      expect(controller.recordThrottle(THROTTLE_429)).toBe(100); // initial delay
      expect(controller.recordThrottle(THROTTLE_429)).toBe(200);
      expect(controller.recordThrottle(THROTTLE_429)).toBe(400);
      expect(controller.snapshot().consecutiveThrottles).toBe(3);
      expect(controller.snapshot().totalThrottles).toBe(3);

      // Backoff ceiling from the resolved backoff config (1000 ms).
      for (let i = 0; i < 5; i++) {
        controller.recordThrottle(THROTTLE_429);
      }
      const pauses: number[] = [];
      for (let i = 0; i < 3; i++) {
        pauses.push(controller.recordThrottle(THROTTLE_429));
      }
      expect(pauses.every((pause) => pause <= 1_000)).toBe(true);

      // Each throttle episode is surfaced through the structured warn log.
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Stellar RPC rate limit detected; backing off',
        expect.objectContaining({ consecutiveThrottles: expect.any(Number) }),
      );
    });

    it('honours a longer Retry-After over the computed backoff', () => {
      const { controller } = makeController();

      const pause = controller.recordThrottle(
        detectRpcThrottle(
          Object.assign(new Error('Too Many Requests'), {
            status: 429,
            response: { headers: { 'retry-after': '4' } },
          }),
        ),
      );
      expect(pause).toBe(4_000);
      expect(controller.snapshot().retryAfterHonored + controller.snapshot().retryAfterClamped)
        .toBeGreaterThan(0);
    });

    it('clamps an excessive Retry-After to the configured ceiling', () => {
      const { controller } = makeController();

      const pause = controller.recordThrottle(
        detectRpcThrottle(
          Object.assign(new Error('Too Many Requests'), {
            status: 429,
            response: { headers: { 'retry-after': '600' } }, // 10 minutes
          }),
        ),
      );
      expect(pause).toBe(5_000); // maxRetryAfterMs ceiling wins
      expect(controller.snapshot().retryAfterClamped).toBe(1);
    });
  });

  describe('adaptive polling interval', () => {
    it('widens while throttled and decays back to the base after recovery', () => {
      const { controller } = makeController();

      controller.recordThrottle(THROTTLE_429);
      expect(controller.snapshot().effectivePollIntervalMs).toBe(2_000);
      controller.recordThrottle(THROTTLE_429);
      expect(controller.snapshot().effectivePollIntervalMs).toBe(4_000);
      controller.recordThrottle(THROTTLE_429);
      controller.recordThrottle(THROTTLE_429);
      // Clamped at maxPollIntervalMs.
      expect(controller.snapshot().effectivePollIntervalMs).toBe(8_000);

      // Successes walk the interval back down toward the base.
      controller.recordSuccess();
      expect(controller.snapshot().effectivePollIntervalMs).toBe(4_000);
      controller.recordSuccess();
      expect(controller.snapshot().effectivePollIntervalMs).toBe(2_000);
      controller.recordSuccess();
      controller.recordSuccess();
      expect(controller.snapshot().effectivePollIntervalMs).toBe(1_000);
      expect(controller.nextPollDelayMs()).toBe(1_000);
    });

    it('ends the throttle episode on the first success after throttling', () => {
      const { controller } = makeController();

      controller.recordThrottle(THROTTLE_429);
      expect(controller.snapshot().currentlyThrottled).toBe(true);

      controller.recordSuccess();
      const snapshot = controller.snapshot();
      expect(snapshot.currentlyThrottled).toBe(false);
      expect(snapshot.throttleEpisodes).toBe(1);
      expect(snapshot.lastRecoveryAt).not.toBeNull();
      expect(mockLogger.info).toHaveBeenCalledWith(
        'Stellar RPC rate limit recovered; resuming normal polling',
        expect.anything(),
      );
    });
  });

  describe('waitIfNeeded', () => {
    it('waits out the remaining pause and reports the wait duration', async () => {
      const { controller, sleeps, clock } = makeController();

      expect(await controller.waitIfNeeded()).toBe(0);
      expect(sleeps).toHaveLength(0);

      controller.recordThrottle(THROTTLE_429); // 100 ms pause
      clock.now += 40; // 40 ms of the pause elapse

      const waited = await controller.waitIfNeeded({ requestId: 'req-1' });
      expect(waited).toBe(60);
      expect(sleeps).toEqual([60]);

      // Once the pause elapsed, no further wait is imposed.
      clock.now += 60;
      expect(await controller.waitIfNeeded()).toBe(0);
    });
  });

  describe('disabled adaptive handling', () => {
    it('counts throttles but never pauses or widens the interval', () => {
      const { controller } = makeController({ enabled: false });

      expect(controller.recordThrottle(THROTTLE_429)).toBe(0);
      expect(controller.snapshot().currentlyThrottled).toBe(false);
      expect(controller.snapshot().totalThrottles).toBe(1);
      expect(controller.nextPollDelayMs()).toBe(1_000);
      expect(controller.isEnabled()).toBe(false);
    });
  });

  describe('singleton and reset', () => {
    it('exposes a process-wide controller that resets cleanly', () => {
      rpcThrottleController.configure({
        enabled: true,
        basePollIntervalMs: 2_000,
        maxPollIntervalMs: 16_000,
        backoff: { initialDelayMs: 50, multiplier: 2, maxDelayMs: 400, jitter: false },
      });

      expect(rpcThrottleController.snapshot().basePollIntervalMs).toBe(2_000);
      expect(rpcThrottleController.snapshot().effectivePollIntervalMs).toBe(2_000);

      rpcThrottleController.reset();
      const snapshot = rpcThrottleController.snapshot();
      expect(snapshot.totalThrottles).toBe(0);
      expect(snapshot.throttleEpisodes).toBe(0);
      expect(snapshot.currentlyThrottled).toBe(false);
      expect(snapshot.effectivePollIntervalMs).toBe(2_000);
    });
  });
});
