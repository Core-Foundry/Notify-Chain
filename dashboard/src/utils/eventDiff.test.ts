import {
  compareEvents,
  diffJson,
  displayValue,
  formatPayloadForDisplay,
  parsePayload,
  summarizeDiff,
} from './eventDiff';
import type { BlockchainEvent } from '../types/event';

function event(overrides: Partial<BlockchainEvent> = {}): BlockchainEvent {
  return {
    eventId: 'evt-a',
    contractAddress: 'CTEST',
    eventName: 'transfer',
    ledger: 100,
    type: 'contract',
    topic: ['transfer'],
    value: '{}',
    txHash: 'ab'.repeat(32),
    receivedAt: Date.UTC(2026, 0, 1),
    ...overrides,
  };
}

function byPath(entries: ReturnType<typeof diffJson>) {
  return Object.fromEntries(entries.map((entry) => [entry.path, entry]));
}

describe('parsePayload / displayValue / formatPayloadForDisplay', () => {
  it('parses JSON and falls back to text', () => {
    expect(parsePayload('{"a":1}')).toEqual({ json: true, value: { a: 1 } });
    expect(parsePayload('not json')).toEqual({ json: false, value: 'not json' });
    expect(parsePayload(null)).toEqual({ json: false, value: '' });
    expect(parsePayload(undefined)).toEqual({ json: false, value: '' });
  });

  it('displays strings raw and everything else as JSON', () => {
    expect(displayValue('x')).toBe('x');
    expect(displayValue(1)).toBe('1');
    expect(displayValue(null)).toBe('null');
    expect(displayValue({ a: [1] })).toBe('{"a":[1]}');
    expect(displayValue(undefined)).toBeUndefined();
  });

  it('pretty-prints JSON payloads and leaves text untouched', () => {
    expect(formatPayloadForDisplay('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(formatPayloadForDisplay('raw text')).toBe('raw text');
  });
});

describe('diffJson', () => {
  it('classifies unchanged, changed, added and removed leaves', () => {
    const entries = byPath(
      diffJson({ same: 1, changed: 'a', removed: true }, { same: 1, changed: 'b', added: null }),
    );
    expect(entries.same).toMatchObject({ kind: 'unchanged', left: '1', right: '1' });
    expect(entries.changed).toMatchObject({ kind: 'changed', left: 'a', right: 'b' });
    expect(entries.removed).toMatchObject({ kind: 'removed', left: 'true' });
    expect(entries.removed.right).toBeUndefined();
    expect(entries.added).toMatchObject({ kind: 'added', right: 'null' });
    expect(entries.added.left).toBeUndefined();
  });

  it('walks nested objects and arrays with readable paths', () => {
    const entries = byPath(
      diffJson(
        { recipient: { address: 'G1' }, items: [{ id: 1 }, { id: 2 }] },
        { recipient: { address: 'G2' }, items: [{ id: 1 }, { id: 3 }, { id: 4 }] },
      ),
    );
    expect(entries['recipient.address'].kind).toBe('changed');
    expect(entries['items[0].id'].kind).toBe('unchanged');
    expect(entries['items[1].id'].kind).toBe('changed');
    expect(entries['items[2]']).toMatchObject({ kind: 'added', right: '{"id":4}' });
  });

  it('quotes keys that are not identifiers', () => {
    const entries = diffJson(
      { 'a-b': 1, nested: { 'x y': 2 } },
      { 'a-b': 2, nested: { 'x y': 2 } },
    );
    expect(entries.map((entry) => entry.path)).toEqual(['["a-b"]', 'nested["x y"]']);
  });

  it('treats a type change as a change even when the text matches', () => {
    expect(diffJson({ n: 1 }, { n: '1' })[0]).toMatchObject({ path: 'n', kind: 'changed' });
    expect(diffJson({ v: [1] }, { v: { 0: 1 } })[0]).toMatchObject({ path: 'v', kind: 'changed' });
  });

  it('keeps empty containers and root-level primitives', () => {
    expect(diffJson({}, {})).toEqual([
      { path: '(root)', kind: 'unchanged', left: '{}', right: '{}' },
    ]);
    expect(diffJson({ list: [] }, { list: [] })[0]).toMatchObject({
      path: 'list',
      kind: 'unchanged',
    });
    expect(diffJson(1, 2)).toEqual([{ path: '(root)', kind: 'changed', left: '1', right: '2' }]);
  });

  it('ignores inherited properties', () => {
    const left = JSON.parse('{"toString":"x"}');
    expect(diffJson(left, {})).toEqual([{ path: 'toString', kind: 'removed', left: 'x' }]);
  });
});

describe('compareEvents', () => {
  it('diffs metadata and payload and summarizes the result', () => {
    const left = event({ value: JSON.stringify({ amount: 10, memo: 'hi' }) });
    const right = event({
      eventId: 'evt-b',
      ledger: 101,
      value: JSON.stringify({ amount: 12, fee: 1 }),
      txHash: undefined,
    });

    const comparison = compareEvents(left, right);
    const metadata = Object.fromEntries(comparison.metadata.map((e) => [e.path, e]));
    expect(metadata['Event ID']).toMatchObject({ kind: 'changed', left: 'evt-a', right: 'evt-b' });
    expect(metadata.Ledger).toMatchObject({ kind: 'changed', left: '100', right: '101' });
    expect(metadata.Contract.kind).toBe('unchanged');
    expect(metadata.Transaction).toMatchObject({ kind: 'removed' });
    expect(metadata['Received at (UTC)']).toMatchObject({
      kind: 'unchanged',
      left: '2026-01-01T00:00:00.000Z',
    });
    // Fields absent on both sides are omitted.
    expect(metadata['Notification status']).toBeUndefined();

    const payload = Object.fromEntries(comparison.payload.map((e) => [e.path, e.kind]));
    expect(payload).toEqual({ amount: 'changed', fee: 'added', memo: 'removed' });
    expect(comparison.payloadIsJson).toEqual({ left: true, right: true });

    expect(comparison.summary).toEqual(
      summarizeDiff([...comparison.metadata, ...comparison.payload]),
    );
    expect(comparison.summary.changed).toBe(3); // event id, ledger, amount
    expect(comparison.summary.added).toBe(1);
    expect(comparison.summary.removed).toBe(2); // transaction, memo
  });

  it('compares non-JSON payloads as whole text values', () => {
    const comparison = compareEvents(event({ value: 'raw-a' }), event({ value: '{"a":1}' }));
    expect(comparison.payloadIsJson).toEqual({ left: false, right: true });
    expect(comparison.payload).toEqual([
      { path: '(payload)', kind: 'changed', left: 'raw-a', right: '{"a":1}' },
    ]);
    const same = compareEvents(event({ value: 'raw' }), event({ value: 'raw' }));
    expect(same.payload[0].kind).toBe('unchanged');
  });

  it('reports identical events as fully unchanged', () => {
    const e = event({ value: '{"a":{"b":[1,2]}}', notificationStatus: 'active' });
    const comparison = compareEvents(e, e);
    const { changed, added, removed } = comparison.summary;
    expect(changed + added + removed).toBe(0);
  });

  it('handles large payloads', () => {
    const big = JSON.stringify(
      Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`k${i}`, i])),
    );
    const tweaked = big.replace('"k999":999', '"k999":-1');
    const comparison = compareEvents(event({ value: big }), event({ value: tweaked }));
    expect(comparison.payload).toHaveLength(1000);
    const changedPaths = comparison.payload
      .filter((entry) => entry.kind === 'changed')
      .map((entry) => entry.path);
    expect(changedPaths).toEqual(['k999']);
  });
});
