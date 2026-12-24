import { compareEvents, orderEvents, positionFromPagingToken, OrderableEvent } from './event-ordering';

describe('event-ordering (#1256)', () => {
  const evs: OrderableEvent[] = [
    { id: 'e', ledger: 11, txIndex: 0, opIndex: 0 },
    { id: 'd', ledger: 10, txIndex: 2, opIndex: 1 },
    { id: 'c', ledger: 10, txIndex: 2, opIndex: 0 },
    { id: 'b', ledger: 10, txIndex: 1, opIndex: 5 },
    { id: 'a2', ledger: 10, txIndex: 1, opIndex: 5 },
  ];

  it('orders by ledger, tx, op, then id', () => {
    expect(orderEvents(evs).map((e) => e.id)).toEqual(['a2', 'b', 'c', 'd', 'e']);
  });

  it('is deterministic regardless of input order', () => {
    const shuffled = [evs[3], evs[0], evs[4], evs[2], evs[1]];
    expect(orderEvents(shuffled)).toEqual(orderEvents(evs));
  });

  it('does not mutate input', () => {
    const copy = [...evs];
    orderEvents(evs);
    expect(evs).toEqual(copy);
  });

  it('places events with missing metadata after known positions', () => {
    const out = orderEvents([
      { id: 'x', ledger: 10 },
      { id: 'y', ledger: 10, txIndex: 3 },
      { id: 'z' },
      { id: 'w', ledger: 9, txIndex: null },
    ]);
    expect(out.map((e) => e.id)).toEqual(['w', 'y', 'x', 'z']);
  });

  it('compareEvents is a total order (equal only for same id)', () => {
    expect(compareEvents({ id: 'a' }, { id: 'a' })).toBe(0);
    expect(compareEvents({ id: 'a' }, { id: 'b' })).toBeLessThan(0);
  });

  it('parses paging tokens into positions', () => {
    const toid = (BigInt(123) << 32n) | (BigInt(4) << 12n) | BigInt(2);
    expect(positionFromPagingToken(`${toid}-7`)).toEqual({ ledger: 123, txIndex: 4, opIndex: 2, eventIndex: 7 });
    expect(positionFromPagingToken('garbage')).toEqual({});
  });
});
