import {
  addSavedQuery,
  deleteSavedQuery,
  isDefaultFilters,
  loadSavedQueries,
  MAX_QUERY_NAME_LENGTH,
  MAX_SAVED_QUERIES,
  normalizeFilters,
  normalizeSavedQueries,
  persistSavedQueries,
  renameSavedQuery,
  SAVED_QUERIES_STORAGE_KEY,
  validateQueryName,
  type SavedQueryFilters,
} from './savedQueries';

const filters: SavedQueryFilters = {
  search: 'fail',
  contractAddress: 'CABC',
  eventType: 'notification_revoked',
  status: 'unread',
  dateFrom: '2026-01-01',
  dateTo: '2026-02-01',
  txHash: '',
  sortBy: 'oldest',
  topics: ['transfer'],
};

describe('saved queries', () => {
  beforeEach(() => window.localStorage.clear());

  it('saves, renames and deletes queries', () => {
    const added = addSavedQuery([], '  Failed  ', filters, 10);
    if (!added.ok) throw new Error('expected ok');
    expect(added.queries[0].name).toBe('Failed');
    expect(added.queries[0].filters).toEqual(filters);

    const renamed = renameSavedQuery(added.queries, added.id, 'Revoked', 20);
    if (!renamed.ok) throw new Error('expected ok');
    expect(renamed.queries[0].name).toBe('Revoked');
    expect(renamed.queries[0].updatedAt).toBe(20);

    expect(deleteSavedQuery(renamed.queries, added.id)).toEqual([]);
  });

  it('rejects empty, too long and duplicate names (case-insensitive)', () => {
    const first = addSavedQuery([], 'Mine', filters);
    if (!first.ok) throw new Error('expected ok');
    expect(validateQueryName('   ', first.queries)).toBe('empty');
    expect(validateQueryName('x'.repeat(MAX_QUERY_NAME_LENGTH + 1), first.queries)).toBe('too-long');
    expect(validateQueryName('mine', first.queries)).toBe('duplicate');
    // Renaming a query to its own name is allowed.
    expect(validateQueryName('MINE', first.queries, first.queries[0].id)).toBeNull();
    expect(addSavedQuery(first.queries, 'MINE', filters)).toEqual({ ok: false, error: 'duplicate' });
  });

  it('enforces the maximum number of queries', () => {
    let queries = [] as ReturnType<typeof normalizeSavedQueries>;
    for (let i = 0; i < MAX_SAVED_QUERIES; i++) {
      const r = addSavedQuery(queries, `q${i}`, filters);
      if (!r.ok) throw new Error('expected ok');
      queries = r.queries;
    }
    expect(addSavedQuery(queries, 'one-more', filters)).toEqual({ ok: false, error: 'limit' });
  });

  it('reports not-found when renaming a missing query', () => {
    expect(renameSavedQuery([], 'nope', 'x')).toEqual({ ok: false, error: 'not-found' });
  });

  it('persists across sessions via localStorage', () => {
    const r = addSavedQuery([], 'Persisted', filters);
    if (!r.ok) throw new Error('expected ok');
    persistSavedQueries(r.queries);
    const loaded = loadSavedQueries();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe('Persisted');
    expect(loaded[0].filters).toEqual(filters);
  });

  it('survives corrupt storage', () => {
    window.localStorage.setItem(SAVED_QUERIES_STORAGE_KEY, 'not json');
    expect(loadSavedQueries()).toEqual([]);
    expect(normalizeSavedQueries({})).toEqual([]);
    expect(
      normalizeSavedQueries([
        null,
        { id: '', name: 'x' },
        { id: 'a', name: 'A', filters: { status: 'bogus', dateFrom: 'junk', topics: [1, 'ok'] } },
        { id: 'a', name: 'dup id' },
        { id: 'b', name: 'a' },
      ]),
    ).toEqual([
      expect.objectContaining({
        id: 'a',
        filters: expect.objectContaining({ status: 'all', dateFrom: '', topics: ['ok'] }),
      }),
    ]);
  });

  it('normalizes partial filters and detects default filters', () => {
    const normalized = normalizeFilters({ search: 'x' });
    expect(normalized.contractAddress).toBe('all');
    expect(normalized.sortBy).toBe('newest');
    expect(isDefaultFilters(normalizeFilters(undefined))).toBe(true);
    expect(isDefaultFilters(normalized)).toBe(false);
  });
});
