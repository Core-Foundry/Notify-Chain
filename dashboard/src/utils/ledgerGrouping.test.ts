import type { BlockchainEvent } from '../types/event';
import {
  DEFAULT_EVENT_FEED_VIEW,
  EVENT_FEED_VIEW_STORAGE_KEY,
  formatEventCount,
  formatLedgerLabel,
  groupEventsByLedger,
  isEventFeedView,
  loadEventFeedView,
  persistEventFeedView,
} from './ledgerGrouping';

// Issue #1296: event feed grouping by ledger sequence.

const event = (eventId: string, ledger: number, receivedAt = 0): BlockchainEvent => ({
  eventId,
  contractAddress: 'CABC',
  eventName: 'Transfer',
  type: 'contract',
  ledger,
  topic: [],
  value: '{}',
  receivedAt,
});

describe('groupEventsByLedger', () => {
  const events = [
    event('a', 12),
    event('b', 10),
    event('c', 12),
    event('d', Number.NaN),
    event('e', 11),
    event('f', 12),
  ];

  it('groups by ledger in ascending order and keeps every event exactly once', () => {
    const groups = groupEventsByLedger(events);

    expect(groups.map((g) => g.ledger)).toEqual([10, 11, 12, null]);
    expect(groups.map((g) => g.events.length)).toEqual([1, 1, 3, 1]);
    expect(groups.flatMap((g) => g.events.map((e) => e.eventId)).sort()).toEqual(
      ['a', 'b', 'c', 'd', 'e', 'f'].sort(),
    );
  });

  it('preserves the original relative order inside a group', () => {
    const group = groupEventsByLedger(events).find((g) => g.ledger === 12);
    expect(group?.events.map((e) => e.eventId)).toEqual(['a', 'c', 'f']);
  });

  it('supports descending order and keeps unknown ledgers last', () => {
    expect(groupEventsByLedger(events, 'desc').map((g) => g.ledger)).toEqual([12, 11, 10, null]);
  });

  it('gives each group a stable, unique key', () => {
    const keys = groupEventsByLedger(events).map((g) => g.key);
    expect(keys).toEqual(['ledger-10', 'ledger-11', 'ledger-12', 'ledger-unknown']);
  });

  it('returns no groups for an empty feed', () => {
    expect(groupEventsByLedger([])).toEqual([]);
  });
});

describe('labels', () => {
  it('pluralizes event counts', () => {
    expect(formatEventCount(1)).toBe('1 event');
    expect(formatEventCount(2)).toBe('2 events');
    expect(formatEventCount(1200)).toBe('1,200 events');
  });

  it('labels known and unknown ledgers', () => {
    expect(formatLedgerLabel(51234)).toBe('Ledger 51,234');
    expect(formatLedgerLabel(null)).toBe('Unknown ledger');
  });
});

describe('feed view preference', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to the flat view and persists the choice', () => {
    expect(loadEventFeedView()).toBe(DEFAULT_EVENT_FEED_VIEW);
    persistEventFeedView('ledger');
    expect(loadEventFeedView()).toBe('ledger');
  });

  it('ignores invalid stored values', () => {
    localStorage.setItem(EVENT_FEED_VIEW_STORAGE_KEY, 'grid');
    expect(loadEventFeedView()).toBe('flat');
    expect(isEventFeedView('ledger')).toBe(true);
    expect(isEventFeedView(undefined)).toBe(false);
  });
});
