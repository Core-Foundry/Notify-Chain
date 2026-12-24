import type { BlockchainEvent } from '../types/event';
import {
  canMoveColumn,
  clearColumnLayout,
  COLUMN_LAYOUT_STORAGE_KEY,
  COLUMN_VISIBILITY_STORAGE_KEY,
  DEFAULT_VISIBLE_COLUMNS,
  defaultColumnLayout,
  findEmptyColumns,
  isDefaultColumnLayout,
  loadColumnLayout,
  loadVisibleColumns,
  moveColumn,
  normalizeColumnLayout,
  normalizeVisibleColumns,
  persistColumnLayout,
  persistVisibleColumns,
  toggleColumn,
  toggleColumnVisibility,
  visibleColumnsOf,
} from './eventTableColumns';

// Issue #1160: responsive data table column management.

const event = (overrides: Partial<BlockchainEvent> = {}): BlockchainEvent => ({
  eventId: 'evt-1',
  contractAddress: 'CABC',
  eventName: 'Transfer',
  type: 'contract',
  ledger: 10,
  topic: [],
  value: '{}',
  txHash: 'tx1',
  receivedAt: Date.UTC(2026, 0, 1),
  ...overrides,
});

describe('event table columns', () => {
  beforeEach(() => localStorage.clear());

  it('shows every column by default', () => {
    expect(loadVisibleColumns()).toEqual([...DEFAULT_VISIBLE_COLUMNS]);
  });

  it('hides and re-shows optional columns, keeping table order', () => {
    const hidden = toggleColumn(DEFAULT_VISIBLE_COLUMNS, 'kind');
    expect(hidden).not.toContain('kind');
    expect(toggleColumn(hidden, 'kind')).toEqual([...DEFAULT_VISIBLE_COLUMNS]);
  });

  it('never hides identifier columns', () => {
    for (const id of ['contract', 'event', 'ledger'] as const) {
      expect(toggleColumn(DEFAULT_VISIBLE_COLUMNS, id)).toContain(id);
    }
    expect(normalizeVisibleColumns([])).toEqual(['contract', 'event', 'ledger']);
  });

  it('persists the choice and ignores unknown or corrupt stored values', () => {
    persistVisibleColumns(['contract', 'event', 'ledger', 'transaction']);
    expect(loadVisibleColumns()).toEqual(['contract', 'event', 'ledger', 'transaction']);

    localStorage.setItem(COLUMN_VISIBILITY_STORAGE_KEY, JSON.stringify(['bogus', 'kind']));
    expect(loadVisibleColumns()).toEqual(['contract', 'event', 'kind', 'ledger']);

    localStorage.setItem(COLUMN_VISIBILITY_STORAGE_KEY, '{not json');
    expect(loadVisibleColumns()).toEqual([...DEFAULT_VISIBLE_COLUMNS]);
  });

  it('flags columns with no data on the current page', () => {
    const empty = findEmptyColumns([
      event({ txHash: undefined }),
      event({ eventId: 'evt-2', txHash: undefined, receivedAt: Number.NaN }),
    ]);
    expect(empty.has('transaction')).toBe(true);
    expect(empty.has('received')).toBe(false);
    expect(empty.has('ledger')).toBe(false);
  });

  it('reports nothing as empty when there are no events', () => {
    expect(findEmptyColumns([]).size).toBe(0);
  });
});

// Issue #1293: column ordering, reset and persisted layout preferences.
describe('event table column layout', () => {
  beforeEach(() => localStorage.clear());

  const DEFAULT_ORDER = ['contract', 'event', 'kind', 'received', 'ledger', 'transaction'];

  it('starts from the default order with nothing hidden', () => {
    const layout = loadColumnLayout();
    expect(layout).toEqual({ order: DEFAULT_ORDER, hidden: [] });
    expect(isDefaultColumnLayout(layout)).toBe(true);
    expect(visibleColumnsOf(layout)).toEqual(DEFAULT_ORDER);
  });

  it('moves columns one step and ignores moves past either end', () => {
    const layout = defaultColumnLayout();

    const moved = moveColumn(layout, 'ledger', 'up');
    expect(moved.order).toEqual(['contract', 'event', 'kind', 'ledger', 'received', 'transaction']);
    expect(moveColumn(moved, 'ledger', 'down').order).toEqual(DEFAULT_ORDER);

    expect(moveColumn(layout, 'contract', 'up')).toEqual(layout);
    expect(moveColumn(layout, 'transaction', 'down')).toEqual(layout);
    expect(canMoveColumn(layout, 'contract', 'up')).toBe(false);
    expect(canMoveColumn(layout, 'contract', 'down')).toBe(true);
    expect(layout.order).toEqual(DEFAULT_ORDER);
  });

  it('hides optional columns in display order but never locked ones', () => {
    let layout = moveColumn(defaultColumnLayout(), 'transaction', 'up');
    layout = toggleColumnVisibility(layout, 'transaction');
    layout = toggleColumnVisibility(layout, 'kind');
    layout = toggleColumnVisibility(layout, 'contract');

    expect(layout.hidden).toEqual(['kind', 'transaction']);
    expect(visibleColumnsOf(layout)).toEqual(['contract', 'event', 'received', 'ledger']);
    expect(toggleColumnVisibility(layout, 'kind').hidden).toEqual(['transaction']);
  });

  it('normalizes corrupt, partial and duplicate stored layouts', () => {
    expect(normalizeColumnLayout(null)).toEqual({ order: DEFAULT_ORDER, hidden: [] });
    expect(normalizeColumnLayout('nope')).toEqual({ order: DEFAULT_ORDER, hidden: [] });
    expect(
      normalizeColumnLayout({
        order: ['ledger', 'bogus', 'ledger', 'event'],
        hidden: ['event', 'kind', 'kind', 42],
      }),
    ).toEqual({
      order: ['ledger', 'event', 'contract', 'kind', 'received', 'transaction'],
      hidden: ['kind'],
    });
  });

  it('persists and reloads the full layout', () => {
    const layout = toggleColumnVisibility(moveColumn(defaultColumnLayout(), 'kind', 'up'), 'kind');
    persistColumnLayout(layout);

    expect(JSON.parse(localStorage.getItem(COLUMN_LAYOUT_STORAGE_KEY)!)).toEqual(layout);
    expect(loadColumnLayout()).toEqual(layout);
    expect(isDefaultColumnLayout(layout)).toBe(false);
  });

  it('migrates the legacy visibility list and falls back on corrupt JSON', () => {
    localStorage.setItem(COLUMN_VISIBILITY_STORAGE_KEY, JSON.stringify(['ledger', 'kind']));
    expect(loadColumnLayout()).toEqual({
      order: DEFAULT_ORDER,
      hidden: ['received', 'transaction'],
    });

    localStorage.setItem(COLUMN_LAYOUT_STORAGE_KEY, '{broken');
    expect(loadColumnLayout()).toEqual({ order: DEFAULT_ORDER, hidden: [] });
  });

  it('clears every saved layout', () => {
    persistColumnLayout(toggleColumnVisibility(defaultColumnLayout(), 'kind'));
    persistVisibleColumns(['contract']);
    clearColumnLayout();

    expect(localStorage.getItem(COLUMN_LAYOUT_STORAGE_KEY)).toBeNull();
    expect(loadColumnLayout()).toEqual({ order: DEFAULT_ORDER, hidden: [] });
  });

  it('returns a fresh default layout each time', () => {
    const a = defaultColumnLayout();
    a.order.reverse();
    expect(defaultColumnLayout().order).toEqual(DEFAULT_ORDER);
  });
});
