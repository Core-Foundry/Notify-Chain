import http from 'http';

jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import {
  DEFAULT_STALE_AFTER_MS,
  EventSourceHealthClassifier,
  parseCloseTimeMs,
  probeEventSource,
} from './event-source-health';
import { handleEventSourceHealthRequest } from '../api/event-source-health-api';

const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const fresh = (ageMs: number, latestLedger = 1000) => ({
  reachable: true as const,
  latestLedger,
  closeTimeMs: NOW - ageMs,
});

describe('EventSourceHealthClassifier (#1309)', () => {
  it('is healthy when the latest ledger closed within the limit', () => {
    const health = new EventSourceHealthClassifier().classify(fresh(5_000), NOW);

    expect(health).toEqual({
      status: 'healthy',
      checkedAt: new Date(NOW).toISOString(),
      latestLedger: 1000,
      latestLedgerClosedAt: new Date(NOW - 5_000).toISOString(),
      ledgerAgeMs: 5_000,
      staleAfterMs: DEFAULT_STALE_AFTER_MS,
      detail: null,
    });
  });

  it('treats a ledger exactly at the limit as healthy and one past it as stale', () => {
    const classifier = new EventSourceHealthClassifier(60_000);
    expect(classifier.classify(fresh(60_000), NOW).status).toBe('healthy');
    expect(classifier.classify(fresh(60_001), NOW).status).toBe('stale');
  });

  it('reports stale data separately from an unreachable source', () => {
    const classifier = new EventSourceHealthClassifier();
    const stale = classifier.classify(fresh(10 * 60_000), NOW);
    const unavailable = classifier.classify({ reachable: false, error: 'ECONNREFUSED' }, NOW);

    expect(stale).toMatchObject({ status: 'stale', latestLedger: 1000, ledgerAgeMs: 600_000 });
    expect(stale.detail).toBe('Latest ledger 1000 is 600s old (limit 60s).');
    expect(unavailable).toMatchObject({
      status: 'unavailable',
      latestLedger: null,
      ledgerAgeMs: null,
      detail: 'Event source unreachable: ECONNREFUSED',
    });
  });

  it.each([null, 0, -5, 1.5])(
    'is unavailable when the response has no usable sequence (%p)',
    (seq) => {
      const health = new EventSourceHealthClassifier().classify(
        { reachable: true, latestLedger: seq, closeTimeMs: NOW },
        NOW,
      );
      expect(health.status).toBe('unavailable');
      expect(health.detail).toBe('Event source responded without a usable ledger sequence.');
    },
  );

  describe('without closeTime', () => {
    const noCloseTime = (latestLedger: number) => ({
      reachable: true as const,
      latestLedger,
      closeTimeMs: null,
    });

    it('is healthy while the sequence keeps advancing', () => {
      const classifier = new EventSourceHealthClassifier(60_000);
      expect(classifier.classify(noCloseTime(100), NOW).status).toBe('healthy');
      expect(classifier.classify(noCloseTime(112), NOW + 59_000).status).toBe('healthy');
      expect(classifier.classify(noCloseTime(125), NOW + 120_000)).toMatchObject({
        status: 'healthy',
        ledgerAgeMs: 0,
        latestLedgerClosedAt: null,
      });
    });

    it('becomes stale once the same sequence is reported past the limit', () => {
      const classifier = new EventSourceHealthClassifier(60_000);
      classifier.classify(noCloseTime(100), NOW);
      expect(classifier.classify(noCloseTime(100), NOW + 30_000).status).toBe('healthy');
      expect(classifier.classify(noCloseTime(100), NOW + 61_000)).toMatchObject({
        status: 'stale',
        ledgerAgeMs: 61_000,
      });
    });
  });

  it('rejects a non-positive limit', () => {
    expect(() => new EventSourceHealthClassifier(0)).toThrow('staleAfterMs');
  });
});

describe('parseCloseTimeMs', () => {
  it.each([
    ['1734436800', 1734436800000],
    [1734436800, 1734436800000],
    [' 1734436800 ', 1734436800000],
    ['', null],
    ['abc', null],
    [undefined, null],
    [0, null],
  ])('parses %p', (input, expected) => {
    expect(parseCloseTimeMs(input)).toBe(expected);
  });
});

describe('probeEventSource', () => {
  it('reads sequence and closeTime from getLatestLedger', async () => {
    const probe = await probeEventSource('http://rpc', 1000, async () => ({
      id: 'x',
      sequence: 4242,
      closeTime: '1734436800',
    }));
    expect(probe).toEqual({ reachable: true, latestLedger: 4242, closeTimeMs: 1734436800000 });
  });

  it('reports an RPC error as unreachable', async () => {
    const probe = await probeEventSource('http://rpc', 1000, async () => {
      throw new Error('503 Service Unavailable');
    });
    expect(probe).toEqual({ reachable: false, error: '503 Service Unavailable' });
  });

  it('reports a timeout as unreachable', async () => {
    const probe = await probeEventSource('http://rpc', 10, () => new Promise(() => undefined));
    expect(probe).toEqual({ reachable: false, error: 'timed out after 10ms' });
  });
});

describe('GET /api/indexing/source-health handler', () => {
  function captureResponse() {
    const res = {
      setHeader: jest.fn(),
      writeHead: jest.fn(),
      end: jest.fn(),
    } as unknown as http.ServerResponse;
    const body = () => JSON.parse((res.end as jest.Mock).mock.calls[0][0]);
    return { res, body };
  }

  it('returns the classification in the standard envelope', async () => {
    const { res, body } = captureResponse();
    await handleEventSourceHealthRequest(res, {
      rpcUrl: 'http://rpc',
      classifier: new EventSourceHealthClassifier(),
      probe: async () => ({ reachable: false, error: 'ENOTFOUND' }),
    });

    expect(res.writeHead).toHaveBeenCalledWith(200, { 'Content-Type': 'application/json' });
    expect(body()).toMatchObject({
      success: true,
      data: { status: 'unavailable', detail: 'Event source unreachable: ENOTFOUND' },
    });
  });

  it('passes the configured RPC URL to the probe', async () => {
    const { res, body } = captureResponse();
    const probe = jest.fn(async () => ({
      reachable: true as const,
      latestLedger: 7,
      closeTimeMs: Date.now(),
    }));
    await handleEventSourceHealthRequest(res, {
      rpcUrl: 'https://soroban-testnet.stellar.org',
      classifier: new EventSourceHealthClassifier(),
      probe,
    });

    expect(probe).toHaveBeenCalledWith('https://soroban-testnet.stellar.org');
    expect(body().data).toMatchObject({ status: 'healthy', latestLedger: 7 });
  });
});
