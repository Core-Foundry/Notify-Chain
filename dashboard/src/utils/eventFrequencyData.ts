/**
 * Event frequency aggregation utilities for the Event Frequency Trend Chart
 * (issue #1292).
 *
 * Supports three interval widths — `hourly`, `daily`, and `weekly` — and an
 * optional date-range filter. Each bucket covers a half-open interval
 * [startMs, endMs) so counts are unambiguous at boundary timestamps.
 */

import type { BlockchainEvent } from '../types/event';

export type FrequencyInterval = 'hourly' | 'daily' | 'weekly';

export const FREQUENCY_INTERVALS: readonly FrequencyInterval[] = ['hourly', 'daily', 'weekly'];

export const DEFAULT_FREQUENCY_INTERVAL: FrequencyInterval = 'daily';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

export const INTERVAL_MS: Record<FrequencyInterval, number> = {
  hourly: HOUR_MS,
  daily: DAY_MS,
  weekly: WEEK_MS,
};

export const INTERVAL_LABELS: Record<FrequencyInterval, string> = {
  hourly: 'Hourly',
  daily: 'Daily',
  weekly: 'Weekly',
};

export interface FrequencyBucket {
  key: string;
  startMs: number;
  endMs: number;
  label: string;
  displayLabel: string;
  count: number;
}

export interface FrequencySummary {
  buckets: FrequencyBucket[];
  totalCount: number;
  maxCount: number;
  rangeStartMs: number;
  rangeEndMs: number;
  intervalMs: number;
}

export function alignToIntervalFloor(epochMs: number, interval: FrequencyInterval): number {
  const d = new Date(epochMs);
  if (interval === 'hourly') {
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), 0, 0, 0);
  }
  if (interval === 'daily') {
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
  }
  const dayOfWeek = d.getUTCDay();
  const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysFromMonday, 0, 0, 0, 0);
}

function formatHourlyLabel(startMs: number): string {
  const d = new Date(startMs);
  return `${String(d.getUTCHours()).padStart(2, '0')}:00`;
}

function formatHourlyDisplayLabel(startMs: number): string {
  const d = new Date(startMs);
  const month = d.toLocaleString('en', { month: 'short', timeZone: 'UTC' });
  return `${month} ${d.getUTCDate()}, ${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, '0')}:00 UTC`;
}

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatDailyLabel(startMs: number): string {
  const d = new Date(startMs);
  return `${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}`;
}

function formatDailyDisplayLabel(startMs: number): string {
  const d = new Date(startMs);
  const month = d.toLocaleString('en', { month: 'short', timeZone: 'UTC' });
  return `${SHORT_WEEKDAYS[d.getUTCDay()]}, ${month} ${d.getUTCDate()} ${d.getUTCFullYear()}`;
}

function formatWeeklyLabel(startMs: number): string {
  const d = new Date(startMs);
  return `${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}`;
}

function formatWeeklyDisplayLabel(startMs: number, endMs: number): string {
  const start = new Date(startMs);
  const end = new Date(endMs - 1);
  const sm = start.toLocaleString('en', { month: 'short', timeZone: 'UTC' });
  const em = end.toLocaleString('en', { month: 'short', timeZone: 'UTC' });
  const year = end.getUTCFullYear();
  if (sm === em) return `${sm} ${start.getUTCDate()}\u2013${end.getUTCDate()}, ${year}`;
  return `${sm} ${start.getUTCDate()} \u2013 ${em} ${end.getUTCDate()}, ${year}`;
}

function makeBucketLabel(startMs: number, endMs: number, interval: FrequencyInterval): { label: string; displayLabel: string } {
  if (interval === 'hourly') return { label: formatHourlyLabel(startMs), displayLabel: formatHourlyDisplayLabel(startMs) };
  if (interval === 'daily') return { label: formatDailyLabel(startMs), displayLabel: formatDailyDisplayLabel(startMs) };
  return { label: formatWeeklyLabel(startMs), displayLabel: formatWeeklyDisplayLabel(startMs, endMs) };
}

export function filterEventsToRange(events: readonly BlockchainEvent[], rangeStartMs: number, rangeEndMs: number): BlockchainEvent[] {
  return events.filter((e) => e.receivedAt >= rangeStartMs && e.receivedAt < rangeEndMs);
}

export function computeEventFrequency(
  events: readonly BlockchainEvent[],
  rangeStartMs: number,
  rangeEndMs: number,
  interval: FrequencyInterval,
): FrequencySummary {
  const bucketMs = INTERVAL_MS[interval];
  const alignedStart = alignToIntervalFloor(rangeStartMs, interval);
  const alignedEnd = alignToIntervalFloor(rangeEndMs - 1, interval) + bucketMs;
  const numBuckets = Math.max(1, Math.round((alignedEnd - alignedStart) / bucketMs));

  const buckets: FrequencyBucket[] = Array.from({ length: numBuckets }, (_, i) => {
    const startMs = alignedStart + i * bucketMs;
    const endMs = startMs + bucketMs;
    const { label, displayLabel } = makeBucketLabel(startMs, endMs, interval);
    return { key: new Date(startMs).toISOString(), startMs, endMs, label, displayLabel, count: 0 };
  });

  for (const event of events) {
    const { receivedAt } = event;
    if (receivedAt < alignedStart || receivedAt >= alignedEnd) continue;
    const index = Math.floor((receivedAt - alignedStart) / bucketMs);
    if (index >= 0 && index < buckets.length) buckets[index].count++;
  }

  const totalCount = buckets.reduce((s, b) => s + b.count, 0);
  const maxCount = buckets.reduce((m, b) => Math.max(m, b.count), 0);
  return { buckets, totalCount, maxCount, rangeStartMs: alignedStart, rangeEndMs: alignedEnd, intervalMs: bucketMs };
}

export function sumFrequencyCounts(buckets: readonly FrequencyBucket[]): number {
  return buckets.reduce((s, b) => s + b.count, 0);
}
