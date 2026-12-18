import {
  appendLatencySample,
  buildLatencySparkline,
  formatLatencyMs,
  summarizeLatency,
  toLatencyMs,
  type LatencySample,
} from './rpcLatency';

// Issue #1295: RPC latency history, summary and formatting.

const sample = (latencyMs: number | null, timestampMs = 0): LatencySample => ({
  timestampMs,
  latencyMs,
});

describe('toLatencyMs', () => {
  it('accepts finite, non-negative numbers only', () => {
    expect(toLatencyMs(0)).toBe(0);
    expect(toLatencyMs(42.5)).toBe(42.5);
    for (const bad of [null, undefined, NaN, Infinity, -1, '80', {}]) {
      expect(toLatencyMs(bad)).toBeNull();
    }
  });
});

describe('appendLatencySample', () => {
  it('appends without mutating and keeps only the newest entries', () => {
    const history: LatencySample[] = [];
    let next = history;
    for (let i = 0; i < 5; i += 1) {
      next = appendLatencySample(next, { timestampMs: i, latencyMs: i * 10 }, 3);
    }

    expect(history).toEqual([]);
    expect(next.map((s) => s.latencyMs)).toEqual([20, 30, 40]);
  });

  it('records invalid measurements as missing', () => {
    const next = appendLatencySample([], { timestampMs: 1, latencyMs: Number.NaN });
    expect(next).toEqual([{ timestampMs: 1, latencyMs: null }]);
  });

  it('replaces an invalid timestamp with the current time', () => {
    const before = Date.now();
    const [entry] = appendLatencySample([], { timestampMs: Number.NaN, latencyMs: 5 });
    expect(entry.timestampMs).toBeGreaterThanOrEqual(before);
  });
});

describe('summarizeLatency', () => {
  it('computes latest, min, max and average over measured samples', () => {
    expect(summarizeLatency([sample(100), sample(null), sample(300), sample(200)])).toEqual({
      latestMs: 200,
      minMs: 100,
      maxMs: 300,
      averageMs: 200,
      measuredCount: 3,
      missingCount: 1,
    });
  });

  it('reports a missing latest measurement as null', () => {
    expect(summarizeLatency([sample(100), sample(null)]).latestMs).toBeNull();
  });

  it('returns nulls, never NaN, when nothing was measured', () => {
    for (const samples of [[], [sample(null), sample(null)]]) {
      const summary = summarizeLatency(samples);
      expect(summary.averageMs).toBeNull();
      expect(summary.minMs).toBeNull();
      expect(summary.maxMs).toBeNull();
      expect(summary.measuredCount).toBe(0);
      expect(summary.missingCount).toBe(samples.length);
    }
  });
});

describe('formatLatencyMs', () => {
  it('always uses whole milliseconds', () => {
    expect(formatLatencyMs(80)).toBe('80 ms');
    expect(formatLatencyMs(79.6)).toBe('80 ms');
    expect(formatLatencyMs(2500)).toBe('2,500 ms');
    expect(formatLatencyMs(0)).toBe('0 ms');
  });

  it('uses a placeholder for missing values', () => {
    expect(formatLatencyMs(null)).toBe('—');
    expect(formatLatencyMs(undefined)).toBe('—');
    expect(formatLatencyMs(Number.NaN, 'Not measured')).toBe('Not measured');
  });
});

describe('buildLatencySparkline', () => {
  it('scales points to the box with zero at the bottom', () => {
    const line = buildLatencySparkline([sample(0), sample(50), sample(100)], 104, 54, 2);

    expect(line.scaleMaxMs).toBe(100);
    expect(line.points.map(({ x, y }) => [x, y])).toEqual([
      [2, 52],
      [52, 27],
      [102, 2],
    ]);
    expect(line.path).toBe('M2 52 L52 27 L102 2');
  });

  it('breaks the line where measurements are missing', () => {
    const line = buildLatencySparkline(
      [sample(10), sample(20), sample(null), sample(30)],
      100,
      50,
    );

    expect(line.points).toHaveLength(3);
    expect(line.path.match(/M/g)).toHaveLength(2);
  });

  it('returns an empty sparkline without measurements or a usable box', () => {
    expect(buildLatencySparkline([], 100, 50)).toEqual({ path: '', points: [], scaleMaxMs: 0 });
    expect(buildLatencySparkline([sample(null)], 100, 50).path).toBe('');
    expect(buildLatencySparkline([sample(10)], 0, 50).path).toBe('');
  });

  it('centres a single measurement and never emits NaN', () => {
    const line = buildLatencySparkline([sample(0)], 100, 50);
    expect(line.points[0].x).toBe(50);
    expect(line.path).not.toMatch(/NaN/);
  });
});
