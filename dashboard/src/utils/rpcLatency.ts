/**
 * RPC latency history and formatting for the dashboard (#1295).
 *
 * Every value is kept and displayed in milliseconds so the readout, summary
 * statistics and trend chart always use one consistent unit. Missing
 * measurements (the backend did not report latency, or the health request
 * failed) are recorded as `null` so the chart shows a gap instead of a
 * misleading zero, and nothing ever renders `NaN`.
 */

export const LATENCY_UNIT = 'ms';

/** Number of samples kept for the trend chart. */
export const DEFAULT_LATENCY_HISTORY_SIZE = 30;

export interface LatencySample {
  /** When the measurement was taken (ms since epoch). */
  timestampMs: number;
  /** Round-trip latency in milliseconds, or null when not measured. */
  latencyMs: number | null;
}

export interface LatencySummary {
  latestMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  averageMs: number | null;
  /** Samples with a real measurement. */
  measuredCount: number;
  /** Samples where the measurement was missing. */
  missingCount: number;
}

/** A latency value is usable only when it is a finite, non-negative number. */
export function toLatencyMs(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Append a sample, keeping only the newest `maxSize` entries. Never mutates. */
export function appendLatencySample(
  history: readonly LatencySample[],
  sample: { timestampMs: number; latencyMs: unknown },
  maxSize = DEFAULT_LATENCY_HISTORY_SIZE,
): LatencySample[] {
  const size = Math.max(1, Math.floor(maxSize));
  const timestampMs = Number.isFinite(sample.timestampMs) ? sample.timestampMs : Date.now();
  const next = [...history, { timestampMs, latencyMs: toLatencyMs(sample.latencyMs) }];
  return next.length > size ? next.slice(next.length - size) : next;
}

/** Summary statistics over the measured samples only. */
export function summarizeLatency(samples: readonly LatencySample[]): LatencySummary {
  const measured = samples
    .map((sample) => toLatencyMs(sample.latencyMs))
    .filter((value): value is number => value !== null);

  const latest = samples.length > 0 ? toLatencyMs(samples[samples.length - 1].latencyMs) : null;

  if (measured.length === 0) {
    return {
      latestMs: latest,
      minMs: null,
      maxMs: null,
      averageMs: null,
      measuredCount: 0,
      missingCount: samples.length,
    };
  }

  const total = measured.reduce((sum, value) => sum + value, 0);
  return {
    latestMs: latest,
    minMs: Math.min(...measured),
    maxMs: Math.max(...measured),
    averageMs: total / measured.length,
    measuredCount: measured.length,
    missingCount: samples.length - measured.length,
  };
}

/**
 * Format a latency in whole milliseconds with grouping, e.g. `80 ms`,
 * `1,250 ms`. Missing values render as the given placeholder.
 */
export function formatLatencyMs(value: number | null | undefined, placeholder = '—'): string {
  const ms = toLatencyMs(value);
  if (ms === null) return placeholder;
  return `${Math.round(ms).toLocaleString('en-US')} ${LATENCY_UNIT}`;
}

export interface SparklinePoint {
  x: number;
  y: number;
  sample: LatencySample;
}

export interface Sparkline {
  /** SVG path data; separate `M` segments where measurements are missing. */
  path: string;
  points: SparklinePoint[];
  /** Upper bound of the y axis in ms (0 when nothing was measured). */
  scaleMaxMs: number;
}

/**
 * Lay samples out on a `width` x `height` box: x by sample position, y with
 * 0 ms at the bottom. Missing samples break the line into segments.
 */
export function buildLatencySparkline(
  samples: readonly LatencySample[],
  width: number,
  height: number,
  padding = 2,
): Sparkline {
  const measured = samples
    .map((sample) => toLatencyMs(sample.latencyMs))
    .filter((value): value is number => value !== null);

  if (measured.length === 0 || width <= 0 || height <= 0) {
    return { path: '', points: [], scaleMaxMs: 0 };
  }

  const scaleMaxMs = Math.max(...measured, 1);
  const innerWidth = Math.max(0, width - padding * 2);
  const innerHeight = Math.max(0, height - padding * 2);
  const step = samples.length > 1 ? innerWidth / (samples.length - 1) : 0;

  const points: SparklinePoint[] = [];
  const segments: string[] = [];
  let penDown = false;

  samples.forEach((sample, index) => {
    const ms = toLatencyMs(sample.latencyMs);
    if (ms === null) {
      penDown = false;
      return;
    }
    const x = round2(samples.length > 1 ? padding + index * step : width / 2);
    const y = round2(padding + innerHeight - (ms / scaleMaxMs) * innerHeight);
    points.push({ x, y, sample });
    segments.push(`${penDown ? 'L' : 'M'}${x} ${y}`);
    penDown = true;
  });

  return { path: segments.join(' '), points, scaleMaxMs };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
