import {
  buildCalendarHeatmap,
  CALENDAR_PERIODS,
  describeCalendarDay,
  formatCalendarDate,
  intensityLevel,
  isCalendarPeriod,
  periodDays,
  startOfUtcDay,
  toUtcDateKey,
} from './calendarHeatmap';
import type { BlockchainEvent } from '../types/event';

const NOW = Date.UTC(2026, 2, 31, 15, 30); // Tue, Mar 31, 2026 15:30 UTC

function event(
  receivedAt: number,
  eventName: string | null = 'transfer',
  id = '1',
): BlockchainEvent {
  return {
    eventId: id,
    contractAddress: 'CTEST',
    eventName,
    ledger: 1,
    type: 'contract',
    topic: [],
    value: '{}',
    receivedAt,
  };
}

describe('intensityLevel', () => {
  it('maps zero, invalid and empty-period counts to level 0', () => {
    expect(intensityLevel(0, 10)).toBe(0);
    expect(intensityLevel(-1, 10)).toBe(0);
    expect(intensityLevel(Number.NaN, 10)).toBe(0);
    expect(intensityLevel(5, 0)).toBe(0);
    expect(intensityLevel(5, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('scales into four levels relative to the busiest day', () => {
    expect(intensityLevel(1, 100)).toBe(1); // any activity is visible
    expect(intensityLevel(25, 100)).toBe(1);
    expect(intensityLevel(26, 100)).toBe(2);
    expect(intensityLevel(50, 100)).toBe(2);
    expect(intensityLevel(75, 100)).toBe(3);
    expect(intensityLevel(76, 100)).toBe(4);
    expect(intensityLevel(100, 100)).toBe(4);
  });

  it('clamps counts above the max', () => {
    expect(intensityLevel(500, 100)).toBe(4);
  });

  it('is monotonic', () => {
    let previous = 0;
    for (let count = 0; count <= 40; count += 1) {
      const level = intensityLevel(count, 40);
      expect(level).toBeGreaterThanOrEqual(previous);
      previous = level;
    }
  });
});

describe('period helpers', () => {
  it('knows every period length', () => {
    expect(CALENDAR_PERIODS.map((p) => periodDays(p.id))).toEqual([30, 90, 180, 365]);
    expect(isCalendarPeriod('90d')).toBe(true);
    expect(isCalendarPeriod('7d')).toBe(false);
  });

  it('computes UTC day boundaries and keys', () => {
    expect(startOfUtcDay(NOW)).toBe(Date.UTC(2026, 2, 31));
    expect(toUtcDateKey(NOW)).toBe('2026-03-31');
    expect(toUtcDateKey(Date.UTC(2026, 2, 31, 23, 59, 59, 999))).toBe('2026-03-31');
  });
});

describe('buildCalendarHeatmap', () => {
  it('includes every day of the period, ending today, with zero-activity days', () => {
    const heatmap = buildCalendarHeatmap([], '30d', NOW);
    expect(heatmap.days).toHaveLength(30);
    expect(heatmap.days[0].date).toBe('2026-03-02');
    expect(heatmap.days[29].date).toBe('2026-03-31');
    expect(heatmap.days.every((day) => day.count === 0 && day.level === 0)).toBe(true);
    expect(heatmap.days.every((day) => day.breakdown.length === 0)).toBe(true);
    expect(heatmap).toMatchObject({ maxCount: 0, totalCount: 0, activeDays: 0 });
  });

  it('counts events per UTC day with a per-type breakdown', () => {
    const day = Date.UTC(2026, 2, 30);
    const heatmap = buildCalendarHeatmap(
      [
        event(day + 1_000, 'transfer'),
        event(day + 2_000, 'transfer'),
        event(day + 3_000, 'mint'),
        event(day + 86_399_999, null), // last ms of the day, falls back to `type`
        event(NOW, 'burn'),
      ],
      '30d',
      NOW,
    );

    const mar30 = heatmap.days.find((d) => d.date === '2026-03-30');
    expect(mar30?.count).toBe(4);
    expect(mar30?.level).toBe(4);
    expect(mar30?.breakdown).toEqual([
      { name: 'transfer', count: 2 },
      { name: 'contract', count: 1 },
      { name: 'mint', count: 1 },
    ]);

    const mar31 = heatmap.days.find((d) => d.date === '2026-03-31');
    expect(mar31?.count).toBe(1);
    expect(mar31?.level).toBe(1);

    expect(heatmap).toMatchObject({ maxCount: 4, totalCount: 5, activeDays: 2 });
  });

  it('ignores events outside the period and with invalid timestamps', () => {
    const heatmap = buildCalendarHeatmap(
      [
        event(Date.UTC(2026, 2, 1, 23)), // one day before a 30d window
        event(Date.UTC(2026, 3, 1)), // tomorrow
        event(Number.NaN),
        event(Date.UTC(2026, 2, 2)), // first day of the window
      ],
      '30d',
      NOW,
    );
    expect(heatmap.totalCount).toBe(1);
    expect(heatmap.days[0].count).toBe(1);
  });

  it('widens the window when switching to a longer period', () => {
    const old = event(Date.UTC(2026, 0, 15));
    expect(buildCalendarHeatmap([old], '30d', NOW).totalCount).toBe(0);
    const ninety = buildCalendarHeatmap([old], '90d', NOW);
    expect(ninety.days).toHaveLength(90);
    expect(ninety.totalCount).toBe(1);
    expect(buildCalendarHeatmap([old], '365d', NOW).days).toHaveLength(365);
  });

  it('records the UTC weekday of each day', () => {
    const heatmap = buildCalendarHeatmap([], '30d', NOW);
    expect(heatmap.days[29].weekday).toBe(2); // Tuesday
    expect(heatmap.days[28].weekday).toBe(1);
  });
});

describe('labels', () => {
  it('formats dates in UTC and describes counts', () => {
    const [day] = buildCalendarHeatmap([event(NOW)], '30d', NOW).days.slice(-1);
    expect(formatCalendarDate(day)).toBe('Tue, Mar 31, 2026');
    expect(describeCalendarDay(day)).toBe('Tue, Mar 31, 2026: 1 event');
    expect(describeCalendarDay({ ...day, count: 0 })).toBe('Tue, Mar 31, 2026: no events');
    expect(describeCalendarDay({ ...day, count: 1234 })).toBe('Tue, Mar 31, 2026: 1,234 events');
  });
});
