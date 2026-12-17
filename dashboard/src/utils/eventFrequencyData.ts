/**
 * Event frequency trend-chart helpers (issue #1292).
 *
 * Three bucket widths are supported:
 *   hourly  – one bucket per clock hour  (3 600 000 ms)
 *   daily   – one bucket per calendar day (86 400 000 ms)
 *   weekly  – one bucket per 7-day period (604 800 000 ms)
 *
 * Every bucket is exactly one interval wide, contiguous, and non-overlapping.
 * The window is defined by a half-open interval [from, to) expressed as
 * epoch-millisecond integers.  When `from >= to` an empty bucket array is
 * returned gracefully.
 *
 * All bucket counts are integer ≥ 0.  The sum of bucket counts always equals
 * the number of events whose `receivedAt` falls strictly inside [from, to).
 */

import type { BlockchainEvent } from '../types/event';

// ---------------------------------------------------------------------------
// Public interval type
// ---------------------------------------------------------------------------

export type FrequencyInterval = 'hourly' | 'daily' | 'weekly';

export const FREQUENCY_INTERVALS: readonly FrequencyInterval[] = ['hourly', 'daily', 'weekly'];

/** Width (ms) of one bucket for each supported interval. */
export const INTERVAL_BUCKET_MS: Record<FrequencyInterval, number> = {
  hourly: 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

// ---------------------------------------------------------------------------
// Bucket shape
// ---------------------------------------------------------------------------

export interface FrequencyBucket {
  /** ISO-8601 string of the bucket's start boundary — stable across renders. */
  key: string;
  /** Inclusive start of the bucket (epoch ms). */
  startMs: number;
  /** Exclusive end of the bucket (epoch ms). */
  endMs: number;
  /** Short axis label suitable for chart ticks. */
  label: string;
  /** Longer, human-readable label for tooltips and screen readers. */
  displayLabel: string;
  /** Number of events in [startMs, endMs). Always an integer ≥ 0. */
  count: number;
}

export interface EventFrequencySummary {
  /** Buckets sorted oldest-first for left-to-right rendering. */
  buckets: FrequencyBucket[];
  /** Sum of all bucket counts.  Equals the filtered event count. */
  totalCount: number;
  /** Largest count across all buckets (0 when there are no events). */
  maxCount: number;
  /** The interval used to produce this summary. */
  interval: FrequencyInterval;
  /** Inclusive start of the queried date range (epoch ms). */
  fromMs: number;
  /** Exclusive end of the queried date range (epoch ms). */
  toMs: number;
  /** Width of each bucket in milliseconds. */
  bucketMs: number;
}

// ---------------------------------------------------------------------------
// Label helpers
// ---------------------------------------------------------------------------

function formatHourlyLabel(startMs: number): { label: string; displayLabel: string } {
  const d = new Date(startMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const time = `${hh}:${mm}`;
  const dateStr = d.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return { label: time, displayLabel: `${dateStr} ${time} UTC` };
}

function formatDailyLabel(startMs: number): { label: string; displayLabel: string } {
  const d = new Date(startMs);
  const shortDate = d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const longDate = d.toLocaleDateString([], {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return { label: shortDate, displayLabel: longDate };
}

function formatWeeklyLabel(startMs: number, endMs: number): { label: string; displayLabel: string } {
  const start = new Date(startMs);
  const end = new Date(endMs - 1); // last millisecond of the bucket
  const startStr = start.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const endStr = end.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return { label: startStr, displayLabel: `${startStr} – ${endStr}` };
}

function makeBucketLabels(
  interval: FrequencyInterval,
  startMs: number,
  bucketMs: number,
): { label: string; displayLabel: string } {
  if (interval === 'hourly') return formatHourlyLabel(startMs);
  if (interval === 'daily') return formatDailyLabel(startMs);
  return formatWeeklyLabel(startMs, startMs + bucketMs);
}

// ---------------------------------------------------------------------------
// Core bucketing function
// ---------------------------------------------------------------------------

/**
 * Returns whether `receivedAt` falls inside the half-open window [from, to).
 */
export function isInFrequencyWindow(receivedAt: number, fromMs: number, toMs: number): boolean {
  return receivedAt >= fromMs && receivedAt < toMs;
}

/**
 * Keeps only events within [fromMs, toMs).
 */
export function filterEventsToFrequencyWindow(
  events: readonly BlockchainEvent[],
  fromMs: number,
  toMs: number,
): BlockchainEvent[] {
  return events.filter((e) => isInFrequencyWindow(e.receivedAt, fromMs, toMs));
}

/**
 * Bucket events by frequency interval within a date range.
 *
 * The window is [fromMs, toMs).  When fromMs >= toMs an empty summary is
 * returned without throwing.  Empty periods produce zero-count buckets rather
 * than gaps, so callers never encounter NaN or missing entries.
 *
 * The first bucket starts at `fromMs` and the last bucket ends at or before
 * `toMs`.  Any fractional trailing bucket (less than one full interval) is
 * included with whatever events fell into it.
 */
export function computeEventFrequency(
  events: readonly BlockchainEvent[],
  interval: FrequencyInterval,
  fromMs: number,
  toMs: number,
): EventFrequencySummary {
  const bucketMs = INTERVAL_BUCKET_MS[interval];

  if (fromMs >= toMs || bucketMs <= 0) {
    return {
      buckets: [],
      totalCount: 0,
      maxCount: 0,
      interval,
      fromMs,
      toMs,
      bucketMs,
    };
  }

  // Compute how many buckets fit in the window.  Always at least 1.
  const numBuckets = Math.max(1, Math.ceil((toMs - fromMs) / bucketMs));

  const buckets: FrequencyBucket[] = Array.from({ length: numBuckets }, (_, i) => {
    const startMs = fromMs + i * bucketMs;
    const endMs = Math.min(startMs + bucketMs, toMs);
    const { label, displayLabel } = makeBucketLabels(interval, startMs, bucketMs);
    return {
      key: new Date(startMs).toISOString(),
      startMs,
      endMs,
      label,
      displayLabel,
      count: 0,
    };
  });

  for (const event of events) {
    if (!isInFrequencyWindow(event.receivedAt, fromMs, toMs)) continue;

    const offset = event.receivedAt - fromMs;
    const rawIndex = Math.floor(offset / bucketMs);
    // Clamp to guard against floating-point edge cases at the toMs boundary.
    const index = Math.min(numBuckets - 1, Math.max(0, rawIndex));
    buckets[index].count++;
  }

  const totalCount = buckets.reduce((s, b) => s + b.count, 0);
  const maxCount = buckets.reduce((m, b) => Math.max(m, b.count), 0);

  return { buckets, totalCount, maxCount, interval, fromMs, toMs, bucketMs };
}

// ---------------------------------------------------------------------------
// Convenience range helpers
// ---------------------------------------------------------------------------

/**
 * Convenience wrapper: build a summary for the last N days ending at `now`.
 */
export function computeFrequencyForLastDays(
  events: readonly BlockchainEvent[],
  interval: FrequencyInterval,
  days: number,
  now: number = Date.now(),
): EventFrequencySummary {
  const toMs = now;
  const fromMs = toMs - days * INTERVAL_BUCKET_MS['daily'];
  return computeEventFrequency(events, interval, fromMs, toMs);
}

/**
 * Returns a human-readable description of the date range, e.g. "Jan 1 – Jan 7".
 */
export function formatFrequencyRangeLabel(fromMs: number, toMs: number): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', timeZone: 'UTC' };
  const from = new Date(fromMs).toLocaleDateString([], opts);
  const to = new Date(toMs - 1).toLocaleDateString([], opts);
  return from === to ? from : `${from} – ${to}`;
}

/** Sum of all bucket counts (utility for external callers). */
export function sumFrequencyBuckets(buckets: readonly FrequencyBucket[]): number {
  return buckets.reduce((s, b) => s + b.count, 0);
}
