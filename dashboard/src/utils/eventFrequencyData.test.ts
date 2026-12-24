import { alignToIntervalFloor, computeEventFrequency, filterEventsToRange, INTERVAL_MS, sumFrequencyCounts, type FrequencyBucket } from './eventFrequencyData';
import type { BlockchainEvent } from '../types/event';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const REF = Date.UTC(2026, 0, 15, 12, 0, 0, 0);

function makeEvent(receivedAt: number, index = 0): BlockchainEvent {
  return { eventId: `evt-${index}`, contractAddress: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4', eventName: 'notification_scheduled', ledger: 1000 + index, type: 'contract', topic: ['notification_scheduled'], value: '{}', receivedAt };
}
function makeEvents(times: number[]): BlockchainEvent[] { return times.map((t, i) => makeEvent(t, i)); }

describe('alignToIntervalFloor', () => {
  it('aligns hourly to the start of the UTC hour', () => {
    expect(alignToIntervalFloor(Date.UTC(2026,0,15,14,37,22,500), 'hourly')).toBe(Date.UTC(2026,0,15,14,0,0,0));
  });
  it('is idempotent on an already-aligned hourly boundary', () => {
    const ts = Date.UTC(2026,0,15,14,0,0,0);
    expect(alignToIntervalFloor(ts, 'hourly')).toBe(ts);
  });
  it('aligns daily to UTC midnight', () => {
    expect(alignToIntervalFloor(Date.UTC(2026,0,15,14,37,22,500), 'daily')).toBe(Date.UTC(2026,0,15,0,0,0,0));
  });
  it('aligns weekly to Monday midnight UTC (Thursday -> Monday)', () => {
    expect(alignToIntervalFloor(Date.UTC(2026,0,15,14,37,22,500), 'weekly')).toBe(Date.UTC(2026,0,12,0,0,0,0));
  });
  it('aligns weekly correctly when today is Monday', () => {
    expect(alignToIntervalFloor(Date.UTC(2026,0,12,23,59,59,999), 'weekly')).toBe(Date.UTC(2026,0,12,0,0,0,0));
  });
  it('aligns weekly correctly when today is Sunday (wraps to previous Monday)', () => {
    expect(alignToIntervalFloor(Date.UTC(2026,0,18,10,0,0,0), 'weekly')).toBe(Date.UTC(2026,0,12,0,0,0,0));
  });
});

describe('computeEventFrequency -- bucket structure', () => {
  it('produces equal-width contiguous buckets for each interval', () => {
    const rangeStart = Date.UTC(2026,0,13,0,0,0);
    const rangeEnd = Date.UTC(2026,0,15,12,0,0);
    for (const interval of ['hourly','daily','weekly'] as const) {
      const { buckets, intervalMs } = computeEventFrequency([], rangeStart, rangeEnd, interval);
      expect(intervalMs).toBe(INTERVAL_MS[interval]);
      expect(buckets.length).toBeGreaterThan(0);
      buckets.forEach((b, i) => {
        expect(b.endMs - b.startMs).toBe(intervalMs);
        if (i > 0) expect(b.startMs).toBe(buckets[i-1].endMs);
      });
    }
  });
  it('yields at least one bucket for a zero-length range', () => {
    const ts = Date.UTC(2026,0,15,12,0,0);
    expect(computeEventFrequency([], ts, ts, 'daily').buckets.length).toBeGreaterThanOrEqual(1);
  });
  it('assigns unique keys to every bucket', () => {
    const { buckets } = computeEventFrequency([], Date.UTC(2026,0,1,0,0,0), Date.UTC(2026,0,8,0,0,0), 'daily');
    const keys = buckets.map((b: FrequencyBucket) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('places buckets oldest-first', () => {
    const { buckets } = computeEventFrequency([], Date.UTC(2026,0,1,0,0,0), Date.UTC(2026,0,4,0,0,0), 'daily');
    for (let i = 1; i < buckets.length; i++) expect(buckets[i].startMs).toBeGreaterThan(buckets[i-1].startMs);
  });
});

describe('computeEventFrequency -- count reconciliation', () => {
  it('zeroes all buckets for an empty event list', () => {
    const s = computeEventFrequency([], Date.UTC(2026,0,1,0,0,0), Date.UTC(2026,0,8,0,0,0), 'daily');
    expect(s.totalCount).toBe(0);
    expect(s.maxCount).toBe(0);
    expect(s.buckets.every(b => b.count === 0)).toBe(true);
  });
  it('reconciles bucket counts with the in-range event count', () => {
    const rangeStart = Date.UTC(2026,0,13,0,0,0);
    const rangeEnd = Date.UTC(2026,0,16,0,0,0);
    const times = [Date.UTC(2026,0,13,6,0,0), Date.UTC(2026,0,13,20,0,0), Date.UTC(2026,0,14,10,0,0), Date.UTC(2026,0,15,2,0,0)];
    const events = makeEvents(times);
    const summary = computeEventFrequency(events, rangeStart, rangeEnd, 'daily');
    const inRange = filterEventsToRange(events, summary.rangeStartMs, summary.rangeEndMs);
    expect(summary.buckets.reduce((s,b) => s+b.count, 0)).toBe(inRange.length);
    expect(summary.totalCount).toBe(inRange.length);
  });
  it('excludes events outside the range', () => {
    const events = makeEvents([Date.UTC(2026,0,12,23,59,59,999), Date.UTC(2026,0,14,12,0,0), Date.UTC(2026,0,16,0,0,0)]);
    expect(computeEventFrequency(events, Date.UTC(2026,0,13,0,0,0), Date.UTC(2026,0,16,0,0,0), 'daily').totalCount).toBe(1);
  });
  it('assigns boundary events to the correct bucket (half-open)', () => {
    const boundary = Date.UTC(2026,0,14,0,0,0);
    const { buckets } = computeEventFrequency(makeEvents([boundary]), Date.UTC(2026,0,13,0,0,0), Date.UTC(2026,0,16,0,0,0), 'daily');
    expect(buckets.find(b => b.startMs === Date.UTC(2026,0,14,0,0,0))!.count).toBe(1);
    expect(buckets.find(b => b.startMs === Date.UTC(2026,0,13,0,0,0))!.count).toBe(0);
  });
  it('reports the maximum bucket count correctly', () => {
    const events = makeEvents([Date.UTC(2026,0,13,1,0,0), Date.UTC(2026,0,13,2,0,0), Date.UTC(2026,0,13,3,0,0), Date.UTC(2026,0,14,1,0,0)]);
    expect(computeEventFrequency(events, Date.UTC(2026,0,13,0,0,0), Date.UTC(2026,0,17,0,0,0), 'daily').maxCount).toBe(3);
  });
  it('handles hourly bucketing -- groups events within the same hour', () => {
    const events = makeEvents([Date.UTC(2026,0,15,10,15,0), Date.UTC(2026,0,15,10,45,0), Date.UTC(2026,0,15,11,30,0)]);
    const { buckets } = computeEventFrequency(events, Date.UTC(2026,0,15,10,0,0), Date.UTC(2026,0,15,12,0,0), 'hourly');
    expect(buckets.find(b => b.startMs === Date.UTC(2026,0,15,10,0,0))!.count).toBe(2);
    expect(buckets.find(b => b.startMs === Date.UTC(2026,0,15,11,0,0))!.count).toBe(1);
  });
  it('handles weekly bucketing -- groups events within the same ISO week', () => {
    const events = makeEvents([Date.UTC(2026,0,12,10,0,0), Date.UTC(2026,0,14,12,0,0), Date.UTC(2026,0,19,8,0,0)]);
    const { buckets } = computeEventFrequency(events, Date.UTC(2026,0,12,0,0,0), Date.UTC(2026,0,26,0,0,0), 'weekly');
    expect(buckets.find(b => b.startMs === Date.UTC(2026,0,12,0,0,0))!.count).toBe(2);
    expect(buckets.find(b => b.startMs === Date.UTC(2026,0,19,0,0,0))!.count).toBe(1);
  });
});

describe('computeEventFrequency -- labels', () => {
  it('gives daily buckets a recognisable label', () => {
    const { buckets } = computeEventFrequency([], Date.UTC(2026,0,15,0,0,0), Date.UTC(2026,0,16,0,0,0), 'daily');
    expect(buckets[0].label).toMatch(/Jan\s+15/);
  });
  it('gives hourly buckets a time label', () => {
    const { buckets } = computeEventFrequency([], Date.UTC(2026,0,15,9,0,0), Date.UTC(2026,0,15,11,0,0), 'hourly');
    expect(buckets[0].label).toBe('09:00');
  });
  it('gives weekly buckets a label matching the Monday start date', () => {
    const { buckets } = computeEventFrequency([], Date.UTC(2026,0,12,0,0,0), Date.UTC(2026,0,19,0,0,0), 'weekly');
    expect(buckets[0].label).toMatch(/Jan\s+12/);
  });
});

describe('filterEventsToRange', () => {
  it('treats the range as half-open [start, end)', () => {
    const start = REF, end = REF + DAY_MS;
    const events = makeEvents([start-1, start, end-1, end, end+1]);
    expect(filterEventsToRange(events, start, end).map(e => e.receivedAt)).toEqual([start, end-1]);
  });
});

describe('sumFrequencyCounts', () => {
  it('sums counts correctly', () => {
    const buckets: FrequencyBucket[] = [
      { key:'a', startMs:0, endMs:HOUR_MS, label:'a', displayLabel:'a', count:3 },
      { key:'b', startMs:HOUR_MS, endMs:2*HOUR_MS, label:'b', displayLabel:'b', count:7 },
    ];
    expect(sumFrequencyCounts(buckets)).toBe(10);
    expect(sumFrequencyCounts([])).toBe(0);
  });
});
