/**
 * Tests for EventFrequencyTrendChart and its supporting utilities.  #1292.
 *
 * Coverage goals:
 *   - Hourly / daily / weekly bucketing produces correct bucket counts.
 *   - Date-range filtering: events outside [fromMs, toMs) are excluded.
 *   - Empty-period handling: zero-filled buckets exist, no NaN, no empty SVG.
 *   - Total consistency: sum of rendered bar data-count attributes equals the
 *     number of qualifying events.
 *   - Interval selector changes the displayed buckets.
 *   - Loading skeleton replaces the chart body.
 *   - getFrequencyTickIndices thinning behaves correctly.
 */

import { render, screen, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import {
  EventFrequencyTrendChart,
  EventFrequencyTrendChartStateful,
  getFrequencyTickIndices,
} from './EventFrequencyTrendChart';
import {
  computeEventFrequency,
  filterEventsToFrequencyWindow,
  isInFrequencyWindow,
  sumFrequencyBuckets,
  INTERVAL_BUCKET_MS,
} from '../utils/eventFrequencyData';
import type { BlockchainEvent } from '../types/event';

expect.extend(toHaveNoViolations);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const NOW = Date.UTC(2026, 0, 20, 12, 0, 0, 0); // 2026-01-20T12:00:00Z
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function makeEvent(receivedAt: number, index = 0): BlockchainEvent {
  return {
    eventId: `evt-${index}`,
    contractAddress: 'C'.repeat(56),
    eventName: 'notification_scheduled',
    ledger: 1000 + index,
    type: 'contract',
    topic: ['notification_scheduled'],
    value: '{}',
    receivedAt,
  };
}

function makeEvents(times: number[]): BlockchainEvent[] {
  return times.map((t, i) => makeEvent(t, i));
}

/** Extract data-count attributes from every rendered bar. */
function getBarCounts(container: HTMLElement): number[] {
  return Array.from(container.querySelectorAll('.event-frequency-chart__bar')).map((el) =>
    Number(el.getAttribute('data-count')),
  );
}

// Fixed 7-day window used by most render tests
const FROM = NOW - 7 * DAY_MS;
const TO = NOW;

// ---------------------------------------------------------------------------
// computeEventFrequency unit tests
// ---------------------------------------------------------------------------

describe('computeEventFrequency', () => {
  describe('hourly interval', () => {
    it('produces one bucket per hour within the window', () => {
      const { buckets, bucketMs } = computeEventFrequency([], 'hourly', FROM, TO);
      expect(bucketMs).toBe(INTERVAL_BUCKET_MS['hourly']);
      // 7 days × 24 hours = 168 buckets
      expect(buckets).toHaveLength(168);
    });

    it('assigns events to the correct hour bucket', () => {
      const events = makeEvents([
        NOW - 1 * HOUR_MS,       // last hour
        NOW - 1 * HOUR_MS - 30 * 60 * 1000, // same hour
        NOW - 25 * HOUR_MS,      // 25 h ago (different hour)
      ]);
      const { buckets, totalCount } = computeEventFrequency(events, 'hourly', FROM, TO);
      expect(totalCount).toBe(3);
      const sumCounts = buckets.reduce((s, b) => s + b.count, 0);
      expect(sumCounts).toBe(totalCount);
    });

    it('bucket counts sum to the total number of qualifying events', () => {
      const times = Array.from({ length: 50 }, (_, i) => NOW - i * 30 * 60 * 1000);
      const events = makeEvents(times.filter((t) => t >= FROM && t < TO));
      const { buckets, totalCount } = computeEventFrequency(events, 'hourly', FROM, TO);
      expect(buckets.reduce((s, b) => s + b.count, 0)).toBe(totalCount);
      expect(totalCount).toBe(events.length);
    });
  });

  describe('daily interval', () => {
    it('produces 7 buckets for a 7-day window', () => {
      const { buckets, bucketMs } = computeEventFrequency([], 'daily', FROM, TO);
      expect(bucketMs).toBe(INTERVAL_BUCKET_MS['daily']);
      expect(buckets).toHaveLength(7);
    });

    it('buckets are contiguous and non-overlapping', () => {
      const { buckets, bucketMs } = computeEventFrequency([], 'daily', FROM, TO);
      for (let i = 1; i < buckets.length; i++) {
        expect(buckets[i].startMs).toBe(buckets[i - 1].endMs);
        expect(buckets[i].endMs - buckets[i].startMs).toBe(bucketMs);
      }
    });

    it('places boundary event in bucket 0 (startMs) and penultimate bucket (toMs - 1)', () => {
      const exactly_at_start = makeEvents([FROM]);
      const just_before_end = makeEvents([TO - 1]);

      const r1 = computeEventFrequency(exactly_at_start, 'daily', FROM, TO);
      expect(r1.buckets[0].count).toBe(1);

      const r2 = computeEventFrequency(just_before_end, 'daily', FROM, TO);
      expect(r2.buckets[r2.buckets.length - 1].count).toBe(1);
    });

    it('assigns events to the correct day', () => {
      const day2Start = FROM + DAY_MS;
      const events = makeEvents([day2Start + 100, day2Start + 200, day2Start + DAY_MS - 1]);
      const { buckets, totalCount } = computeEventFrequency(events, 'daily', FROM, TO);
      expect(totalCount).toBe(3);
      expect(buckets[1].count).toBe(3);
    });
  });

  describe('weekly interval', () => {
    it('produces the correct number of weekly buckets', () => {
      // 14-day window → 2 weekly buckets
      const { buckets, bucketMs } = computeEventFrequency(
        [],
        'weekly',
        NOW - 14 * DAY_MS,
        NOW,
      );
      expect(bucketMs).toBe(INTERVAL_BUCKET_MS['weekly']);
      expect(buckets).toHaveLength(2);
    });

    it('bucket counts reconcile with underlying events', () => {
      const events = makeEvents([
        NOW - 3 * DAY_MS,
        NOW - 10 * DAY_MS,
        NOW - 10 * DAY_MS + 100,
      ]);
      const from = NOW - 14 * DAY_MS;
      const { buckets, totalCount } = computeEventFrequency(events, 'weekly', from, NOW);
      expect(totalCount).toBe(3);
      expect(buckets.reduce((s, b) => s + b.count, 0)).toBe(3);
      // Events 2 & 3 are in the first week bucket (older)
      expect(buckets[0].count).toBe(2);
      // Event 1 is in the second week bucket (more recent)
      expect(buckets[1].count).toBe(1);
    });
  });

  describe('date-range filtering', () => {
    it('excludes events before fromMs', () => {
      const events = makeEvents([FROM - 1, FROM, FROM + 1]);
      const { totalCount } = computeEventFrequency(events, 'daily', FROM, TO);
      expect(totalCount).toBe(2); // FROM and FROM+1 are included; FROM-1 is not
    });

    it('excludes events at and after toMs', () => {
      const events = makeEvents([TO - 1, TO, TO + 1]);
      const { totalCount } = computeEventFrequency(events, 'daily', FROM, TO);
      expect(totalCount).toBe(1); // only TO-1 is in [FROM, TO)
    });

    it('returns empty buckets for fromMs === toMs (degenerate range)', () => {
      const { buckets, totalCount } = computeEventFrequency(
        makeEvents([FROM]),
        'daily',
        FROM,
        FROM,
      );
      expect(buckets).toHaveLength(0);
      expect(totalCount).toBe(0);
    });

    it('returns empty buckets when fromMs > toMs', () => {
      const { buckets, totalCount } = computeEventFrequency(
        makeEvents([FROM]),
        'daily',
        TO,
        FROM,
      );
      expect(buckets).toHaveLength(0);
      expect(totalCount).toBe(0);
    });
  });

  describe('empty period handling', () => {
    it('zero-fills all buckets when no events exist', () => {
      const { buckets, totalCount, maxCount } = computeEventFrequency([], 'daily', FROM, TO);
      expect(totalCount).toBe(0);
      expect(maxCount).toBe(0);
      expect(buckets.every((b) => b.count === 0)).toBe(true);
    });

    it('zero-fills sparse buckets between active ones', () => {
      const events = makeEvents([FROM + 100, FROM + 6 * DAY_MS + 100]);
      const { buckets } = computeEventFrequency(events, 'daily', FROM, TO);
      // Days 1 through 5 (indices 1–5) should be zero
      for (let i = 1; i <= 5; i++) {
        expect(buckets[i].count).toBe(0);
      }
    });

    it('bucket counts are always integers and never NaN', () => {
      const events = makeEvents([FROM + 1000, FROM + 5000, FROM + 2 * DAY_MS]);
      const { buckets } = computeEventFrequency(events, 'daily', FROM, TO);
      for (const b of buckets) {
        expect(Number.isInteger(b.count)).toBe(true);
        expect(Number.isNaN(b.count)).toBe(false);
      }
    });
  });

  describe('total consistency', () => {
    it('sum of bucket counts always equals totalCount', () => {
      const events = makeEvents([
        FROM + 100, FROM + DAY_MS, FROM + 2 * DAY_MS, FROM + 6 * DAY_MS,
      ]);
      for (const interval of ['hourly', 'daily', 'weekly'] as const) {
        const summary = computeEventFrequency(events, interval, FROM, TO);
        expect(sumFrequencyBuckets(summary.buckets)).toBe(summary.totalCount);
        expect(summary.totalCount).toBe(
          filterEventsToFrequencyWindow(events, FROM, TO).length,
        );
      }
    });

    it('totalCount equals filtered event count across all intervals', () => {
      const times = Array.from({ length: 30 }, (_, i) => FROM + i * 6 * HOUR_MS);
      const events = makeEvents(times);
      const inWindow = filterEventsToFrequencyWindow(events, FROM, TO);

      for (const interval of ['hourly', 'daily', 'weekly'] as const) {
        const summary = computeEventFrequency(events, interval, FROM, TO);
        expect(summary.totalCount).toBe(inWindow.length);
      }
    });
  });
});

// ---------------------------------------------------------------------------
// isInFrequencyWindow unit tests
// ---------------------------------------------------------------------------

describe('isInFrequencyWindow', () => {
  it('is inclusive at fromMs and exclusive at toMs', () => {
    expect(isInFrequencyWindow(FROM, FROM, TO)).toBe(true);
    expect(isInFrequencyWindow(TO - 1, FROM, TO)).toBe(true);
    expect(isInFrequencyWindow(TO, FROM, TO)).toBe(false);
    expect(isInFrequencyWindow(FROM - 1, FROM, TO)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// EventFrequencyTrendChart component tests
// ---------------------------------------------------------------------------

describe('EventFrequencyTrendChart', () => {
  it('renders one bar per bucket with correct data-count attributes', () => {
    const events = makeEvents([FROM + HOUR_MS, FROM + 2 * HOUR_MS]);
    const { container } = render(
      <EventFrequencyTrendChart
        events={events}
        interval="daily"
        fromMs={FROM}
        toMs={TO}
        now={NOW}
      />,
    );

    const bars = container.querySelectorAll('.event-frequency-chart__bar');
    expect(bars).toHaveLength(7); // 7 daily buckets

    const counts = Array.from(bars).map((b) => Number(b.getAttribute('data-count')));
    expect(counts.every((c) => !Number.isNaN(c))).toBe(true);

    // The 2 events land in the first bucket; all others are 0.
    expect(counts[0]).toBe(2);
    expect(counts.slice(1).every((c) => c === 0)).toBe(true);
  });

  it('shows the correct total count in the summary text', () => {
    const events = makeEvents([FROM + HOUR_MS, FROM + HOUR_MS + 100, FROM + 2 * DAY_MS]);
    render(
      <EventFrequencyTrendChart
        events={events}
        interval="daily"
        fromMs={FROM}
        toMs={TO}
        now={NOW}
      />,
    );

    expect(screen.getByTestId('frequency-total')).toHaveTextContent('3');
  });

  it('total rendered by the component equals the sum of bar data-count values', () => {
    const events = makeEvents([
      FROM + HOUR_MS,
      FROM + 2 * HOUR_MS,
      FROM + DAY_MS,
      FROM + 3 * DAY_MS,
    ]);
    const { container } = render(
      <EventFrequencyTrendChart
        events={events}
        interval="daily"
        fromMs={FROM}
        toMs={TO}
        now={NOW}
      />,
    );

    const totalEl = screen.getByTestId('frequency-total');
    const displayedTotal = Number(totalEl.textContent?.replace(/,/g, ''));
    const barSum = getBarCounts(container).reduce((s, c) => s + c, 0);
    expect(barSum).toBe(displayedTotal);
    expect(displayedTotal).toBe(4);
  });

  it('shows the EmptyState when fromMs === toMs (zero-width range)', () => {
    render(
      <EventFrequencyTrendChart
        events={[]}
        interval="daily"
        fromMs={FROM}
        toMs={FROM}
        now={NOW}
      />,
    );

    expect(screen.getByText('No events in range')).toBeInTheDocument();
    expect(document.querySelectorAll('.event-frequency-chart__bar')).toHaveLength(0);
  });

  it('renders zero-filled bars without the EmptyState for sparse-but-valid data', () => {
    render(
      <EventFrequencyTrendChart
        events={[]}
        interval="daily"
        fromMs={FROM}
        toMs={TO}
        now={NOW}
      />,
    );

    // 7 daily buckets, all zeroed — not the empty state
    expect(screen.queryByText('No events in range')).not.toBeInTheDocument();
    const counts = getBarCounts(document.body);
    expect(counts).toHaveLength(7);
    expect(counts.every((c) => c === 0)).toBe(true);
  });

  it('shows the skeleton when isLoading is true', () => {
    const { container } = render(
      <EventFrequencyTrendChart
        events={[]}
        interval="daily"
        fromMs={FROM}
        toMs={TO}
        isLoading
        now={NOW}
      />,
    );

    expect(container.querySelectorAll('.event-frequency-chart__bar')).toHaveLength(0);
    expect(container.querySelectorAll('.event-frequency-chart__skeleton-bar').length).toBeGreaterThan(0);
  });

  it('renders hourly buckets when the hourly interval is selected', () => {
    const { container } = render(
      <EventFrequencyTrendChart
        events={[]}
        interval="hourly"
        fromMs={FROM}
        toMs={TO}
        now={NOW}
      />,
    );
    // 7 days × 24 hours = 168 hourly buckets
    expect(container.querySelectorAll('.event-frequency-chart__bar')).toHaveLength(168);
  });

  it('renders weekly buckets when the weekly interval is selected', () => {
    // 14-day window, weekly interval → 2 buckets
    const { container } = render(
      <EventFrequencyTrendChart
        events={[]}
        interval="weekly"
        fromMs={NOW - 14 * DAY_MS}
        toMs={NOW}
        now={NOW}
      />,
    );
    expect(container.querySelectorAll('.event-frequency-chart__bar')).toHaveLength(2);
  });

  it('calls onIntervalChange when the user picks a different interval', () => {
    const handler = jest.fn();
    render(
      <EventFrequencyTrendChart
        events={[]}
        interval="daily"
        fromMs={FROM}
        toMs={TO}
        onIntervalChange={handler}
        now={NOW}
      />,
    );

    const hourlyRadio = screen.getByRole('radio', { name: 'Hourly' });
    fireEvent.click(hourlyRadio);
    expect(handler).toHaveBeenCalledWith('hourly');
  });

  it('applies the new interval after the user switches (stateful variant)', () => {
    const { container } = render(
      <EventFrequencyTrendChartStateful
        events={[]}
        defaultInterval="daily"
        fromMs={FROM}
        toMs={TO}
        now={NOW}
      />,
    );

    // Initially 7 daily bars
    expect(container.querySelectorAll('.event-frequency-chart__bar')).toHaveLength(7);

    fireEvent.click(screen.getByRole('radio', { name: 'Hourly' }));

    // After switching: 168 hourly bars
    expect(container.querySelectorAll('.event-frequency-chart__bar')).toHaveLength(168);
  });

  it('highlights the active interval radio', () => {
    render(
      <EventFrequencyTrendChart
        events={[]}
        interval="weekly"
        fromMs={FROM}
        toMs={TO}
        now={NOW}
      />,
    );

    const weekly = screen.getByRole('radio', { name: 'Weekly' }) as HTMLInputElement;
    const daily = screen.getByRole('radio', { name: 'Daily' }) as HTMLInputElement;
    expect(weekly.checked).toBe(true);
    expect(daily.checked).toBe(false);
  });

  it('renders the range label in the section aria-label', () => {
    const from = Date.UTC(2026, 0, 1, 0, 0, 0);
    const to = Date.UTC(2026, 0, 8, 0, 0, 0);
    render(
      <EventFrequencyTrendChart
        events={[]}
        interval="daily"
        fromMs={from}
        toMs={to}
        now={to}
      />,
    );

    const section = screen.getByRole('region', { name: /Event frequency trend/i });
    expect(section).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <EventFrequencyTrendChart
        events={makeEvents([FROM + HOUR_MS, FROM + DAY_MS])}
        interval="daily"
        fromMs={FROM}
        toMs={TO}
        now={NOW}
      />,
    );
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});

// ---------------------------------------------------------------------------
// getFrequencyTickIndices tests
// ---------------------------------------------------------------------------

describe('getFrequencyTickIndices', () => {
  it('returns every index when count <= maxTicks', () => {
    expect(getFrequencyTickIndices(5)).toEqual([0, 1, 2, 3, 4]);
    expect(getFrequencyTickIndices(8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('thins to at most maxTicks + 1 (last index always included)', () => {
    const indices = getFrequencyTickIndices(168, 8);
    expect(indices.length).toBeLessThanOrEqual(9);
    expect(indices[0]).toBe(0);
    expect(indices[indices.length - 1]).toBe(167);
  });

  it('always includes the last index', () => {
    const indices = getFrequencyTickIndices(50, 7);
    expect(indices[indices.length - 1]).toBe(49);
  });

  it('returns empty array for 0 count', () => {
    expect(getFrequencyTickIndices(0)).toEqual([]);
  });

  it('returns [0] for a single bucket', () => {
    expect(getFrequencyTickIndices(1)).toEqual([0]);
  });
});
