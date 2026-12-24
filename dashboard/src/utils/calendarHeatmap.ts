import type { BlockchainEvent } from '../types/event';

/**
 * Calendar-style event activity heatmap (#1287).
 *
 * Events are bucketed by UTC calendar day so the same data always lands on
 * the same cells regardless of the viewer's timezone. Each day gets an
 * intensity level from 0 (no events) to 4 (busiest), relative to the
 * busiest day in the selected period.
 */

export type CalendarPeriod = '30d' | '90d' | '180d' | '365d';

export const CALENDAR_PERIODS: readonly { id: CalendarPeriod; label: string; days: number }[] = [
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
  { id: '180d', label: '6 months', days: 180 },
  { id: '365d', label: '1 year', days: 365 },
];

export const DEFAULT_CALENDAR_PERIOD: CalendarPeriod = '90d';

/** Number of non-zero intensity levels. */
export const MAX_INTENSITY_LEVEL = 4;

export type IntensityLevel = 0 | 1 | 2 | 3 | 4;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface EventTypeCount {
  name: string;
  count: number;
}

export interface CalendarDay {
  /** UTC date key, `YYYY-MM-DD`. */
  date: string;
  /** Midnight UTC of the day (ms). */
  startMs: number;
  /** 0 = Sunday … 6 = Saturday (UTC). */
  weekday: number;
  count: number;
  level: IntensityLevel;
  /** Event counts by event name, busiest first. */
  breakdown: EventTypeCount[];
}

export interface CalendarHeatmap {
  period: CalendarPeriod;
  days: CalendarDay[];
  /** Busiest single day in the period (0 when there were no events). */
  maxCount: number;
  totalCount: number;
  activeDays: number;
}

export function periodDays(period: CalendarPeriod): number {
  return CALENDAR_PERIODS.find((p) => p.id === period)?.days ?? 90;
}

export function isCalendarPeriod(value: unknown): value is CalendarPeriod {
  return CALENDAR_PERIODS.some((p) => p.id === value);
}

/** Midnight UTC for the day containing `ms`. */
export function startOfUtcDay(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

export function toUtcDateKey(ms: number): string {
  return new Date(startOfUtcDay(ms)).toISOString().slice(0, 10);
}

/**
 * Map a day's event count to an intensity level. Zero is always level 0;
 * any activity is at least level 1, and the busiest day is level 4.
 */
export function intensityLevel(count: number, maxCount: number): IntensityLevel {
  if (!Number.isFinite(count) || count <= 0 || !Number.isFinite(maxCount) || maxCount <= 0) {
    return 0;
  }
  const level = Math.ceil((Math.min(count, maxCount) / maxCount) * MAX_INTENSITY_LEVEL);
  return Math.max(1, Math.min(MAX_INTENSITY_LEVEL, level)) as IntensityLevel;
}

/**
 * Build the heatmap for the `period` ending on the UTC day containing `nowMs`.
 * Every day in the period is present, including days without events; events
 * with invalid timestamps or outside the period are ignored.
 */
export function buildCalendarHeatmap(
  events: readonly BlockchainEvent[],
  period: CalendarPeriod,
  nowMs: number = Date.now(),
): CalendarHeatmap {
  const dayCount = periodDays(period);
  const lastDayStart = startOfUtcDay(nowMs);
  const firstDayStart = lastDayStart - (dayCount - 1) * DAY_MS;
  const endExclusive = lastDayStart + DAY_MS;

  const counts = new Map<number, Map<string, number>>();
  for (const event of events) {
    const ts = event.receivedAt;
    if (!Number.isFinite(ts) || ts < firstDayStart || ts >= endExclusive) continue;
    const day = startOfUtcDay(ts);
    const name = event.eventName ?? event.type ?? 'unknown';
    const byType = counts.get(day) ?? new Map<string, number>();
    byType.set(name, (byType.get(name) ?? 0) + 1);
    counts.set(day, byType);
  }

  let maxCount = 0;
  let totalCount = 0;
  const raw = Array.from({ length: dayCount }, (_, index) => {
    const startMs = firstDayStart + index * DAY_MS;
    const byType = counts.get(startMs);
    const breakdown = byType
      ? [...byType.entries()]
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      : [];
    const count = breakdown.reduce((sum, entry) => sum + entry.count, 0);
    maxCount = Math.max(maxCount, count);
    totalCount += count;
    return { startMs, count, breakdown };
  });

  const days: CalendarDay[] = raw.map(({ startMs, count, breakdown }) => ({
    date: toUtcDateKey(startMs),
    startMs,
    weekday: new Date(startMs).getUTCDay(),
    count,
    level: intensityLevel(count, maxCount),
    breakdown,
  }));

  return {
    period,
    days,
    maxCount,
    totalCount,
    activeDays: days.filter((day) => day.count > 0).length,
  };
}

/** Human-readable UTC date, e.g. `Tue, Mar 3, 2026`. */
export function formatCalendarDate(day: Pick<CalendarDay, 'startMs'>): string {
  return new Date(day.startMs).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function describeCalendarDay(day: CalendarDay): string {
  const noun = day.count === 1 ? 'event' : 'events';
  const events = day.count === 0 ? 'no events' : `${day.count.toLocaleString('en-US')} ${noun}`;
  return `${formatCalendarDate(day)}: ${events}`;
}
