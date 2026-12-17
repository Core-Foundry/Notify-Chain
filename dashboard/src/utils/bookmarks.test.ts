import type { BlockchainEvent } from '../types/event';
import {
  addBookmark,
  BOOKMARKS_STORAGE_KEY,
  filterBookmarks,
  loadBookmarks,
  MAX_BOOKMARKS,
  normalizeBookmarks,
  removeBookmark,
  saveBookmarks,
} from './bookmarks';

function makeEvent(id: string, overrides: Partial<BlockchainEvent> = {}): BlockchainEvent {
  return {
    eventId: id,
    contractAddress: 'CABC',
    eventName: 'notification_scheduled',
    ledger: 10,
    type: 'contract',
    topic: [],
    value: '',
    receivedAt: 1000,
    ...overrides,
  };
}

describe('bookmarks utils', () => {
  beforeEach(() => window.localStorage.clear());

  it('adds, de-duplicates and removes bookmarks', () => {
    let list = addBookmark([], makeEvent('a'), 1);
    list = addBookmark(list, makeEvent('a'), 2);
    list = addBookmark(list, makeEvent('b'), 3);
    expect(list.map((b) => b.eventId)).toEqual(['b', 'a']);
    expect(removeBookmark(list, 'a').map((b) => b.eventId)).toEqual(['b']);
  });

  it('snapshots partial events without throwing', () => {
    const partial = makeEvent('p', { eventName: null, txHash: undefined, ledger: Number.NaN });
    const [bookmark] = addBookmark([], partial, 5);
    expect(bookmark.eventName).toBeNull();
    expect(bookmark.ledger).toBeNull();
    expect(bookmark.txHash).toBeUndefined();
  });

  it('bounds the list size', () => {
    let list = [] as ReturnType<typeof addBookmark>;
    for (let i = 0; i < MAX_BOOKMARKS + 10; i++) list = addBookmark(list, makeEvent(`e${i}`), i);
    expect(list).toHaveLength(MAX_BOOKMARKS);
  });

  it('round-trips through localStorage', () => {
    saveBookmarks(addBookmark([], makeEvent('x'), 7));
    expect(loadBookmarks().map((b) => b.eventId)).toEqual(['x']);
  });

  it('ignores corrupt or malformed stored data', () => {
    window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, '{not json');
    expect(loadBookmarks()).toEqual([]);
    expect(normalizeBookmarks('nope')).toEqual([]);
    expect(
      normalizeBookmarks([null, 5, { eventId: '' }, { eventId: 'ok' }, { eventId: 'ok' }]).map(
        (b) => b.eventId,
      ),
    ).toEqual(['ok']);
  });

  it('filters by event, contract and tx hash', () => {
    const list = [
      ...addBookmark([], makeEvent('a', { txHash: 'HASH1' }), 1),
      ...addBookmark([], makeEvent('b', { contractAddress: 'CZZZ', eventName: 'other' }), 2),
    ];
    expect(filterBookmarks(list, 'czzz').map((b) => b.eventId)).toEqual(['b']);
    expect(filterBookmarks(list, 'hash1').map((b) => b.eventId)).toEqual(['a']);
    expect(filterBookmarks(list, '  ')).toHaveLength(2);
  });
});
