import {
  loadWatchlist,
  MAX_WATCHLIST_SIZE,
  normalizeWatchlist,
  saveWatchlist,
  useWatchlistStore,
  validateContractAddress,
  WATCHLIST_STORAGE_KEY,
} from './watchlistStore';

const CONTRACT_A = `C${'A'.repeat(55)}`;
const CONTRACT_B = `C${'B'.repeat(55)}`;

function contract(index: number): string {
  // Distinct, valid-looking StrKeys: C + 55 base32 characters.
  return `C${index.toString(2).replace(/0/g, 'A').replace(/1/g, 'B').padStart(55, 'Q')}`;
}

beforeEach(() => {
  localStorage.clear();
  useWatchlistStore.setState({ entries: [] });
});

describe('validateContractAddress', () => {
  it('accepts a 56-character C… or G… StrKey and trims whitespace', () => {
    expect(validateContractAddress(`  ${CONTRACT_A}  `)).toEqual({
      valid: true,
      address: CONTRACT_A,
    });
    expect(validateContractAddress(`G${'7'.repeat(55)}`).valid).toBe(true);
  });

  it.each([
    ['', /Enter a contract address/],
    ['   ', /Enter a contract address/],
    [`X${'A'.repeat(55)}`, /start with "C"/],
    ['CABC', /56 characters long; this one has 4/],
    [`C${'A'.repeat(56)}`, /this one has 57/],
    [`C${'a'.repeat(55)}`, /uppercase letters/],
    [`C${'1'.repeat(55)}`, /digits 2–7/],
  ])('rejects %p with an actionable message', (input, message) => {
    const result = validateContractAddress(input);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toMatch(message);
  });
});

describe('normalizeWatchlist', () => {
  it('returns [] for non-array input', () => {
    expect(normalizeWatchlist(null)).toEqual([]);
    expect(normalizeWatchlist({ address: CONTRACT_A })).toEqual([]);
    expect(normalizeWatchlist('nope')).toEqual([]);
  });

  it('drops malformed and duplicate entries', () => {
    expect(
      normalizeWatchlist([
        { address: CONTRACT_A, addedAt: 1 },
        { address: ` ${CONTRACT_A} `, addedAt: 2 },
        { address: '', addedAt: 3 },
        { address: CONTRACT_B, addedAt: Number.NaN },
        { address: 42, addedAt: 4 },
        null,
        { address: CONTRACT_B, addedAt: 5 },
      ]),
    ).toEqual([
      { address: CONTRACT_A, addedAt: 1 },
      { address: CONTRACT_B, addedAt: 5 },
    ]);
  });

  it('caps the list at MAX_WATCHLIST_SIZE', () => {
    const many = Array.from({ length: MAX_WATCHLIST_SIZE + 10 }, (_, i) => ({
      address: contract(i),
      addedAt: i,
    }));
    expect(normalizeWatchlist(many)).toHaveLength(MAX_WATCHLIST_SIZE);
  });
});

describe('persistence', () => {
  it('round-trips through localStorage', () => {
    saveWatchlist([{ address: CONTRACT_A, addedAt: 10 }]);
    expect(JSON.parse(localStorage.getItem(WATCHLIST_STORAGE_KEY) ?? 'null')).toEqual([
      { address: CONTRACT_A, addedAt: 10 },
    ]);
    expect(loadWatchlist()).toEqual([{ address: CONTRACT_A, addedAt: 10 }]);
  });

  it('ignores corrupt stored data', () => {
    localStorage.setItem(WATCHLIST_STORAGE_KEY, '{not json');
    expect(loadWatchlist()).toEqual([]);
  });

  it('hydrate() picks up entries written by another tab', () => {
    saveWatchlist([{ address: CONTRACT_B, addedAt: 1 }]);
    useWatchlistStore.getState().hydrate();
    expect(useWatchlistStore.getState().entries.map((e) => e.address)).toEqual([CONTRACT_B]);
  });
});

describe('useWatchlistStore actions', () => {
  it('adds a contract once and persists it', () => {
    const { add } = useWatchlistStore.getState();
    expect(add(CONTRACT_A, 100)).toBe('added');
    expect(add(` ${CONTRACT_A}`, 200)).toBe('duplicate');
    expect(useWatchlistStore.getState().entries).toEqual([{ address: CONTRACT_A, addedAt: 100 }]);
    expect(loadWatchlist()).toEqual([{ address: CONTRACT_A, addedAt: 100 }]);
  });

  it('rejects empty addresses', () => {
    expect(useWatchlistStore.getState().add('   ')).toBe('duplicate');
    expect(useWatchlistStore.getState().entries).toEqual([]);
  });

  it('reports a full watchlist', () => {
    useWatchlistStore.setState({
      entries: Array.from({ length: MAX_WATCHLIST_SIZE }, (_, i) => ({
        address: contract(i),
        addedAt: i,
      })),
    });
    expect(useWatchlistStore.getState().add(CONTRACT_A)).toBe('full');
  });

  it('removes, toggles and clears with persistence', () => {
    const store = useWatchlistStore.getState();
    store.add(CONTRACT_A, 1);
    store.add(CONTRACT_B, 2);

    useWatchlistStore.getState().remove(CONTRACT_A);
    expect(loadWatchlist().map((e) => e.address)).toEqual([CONTRACT_B]);

    useWatchlistStore.getState().toggle(CONTRACT_B);
    expect(useWatchlistStore.getState().entries).toEqual([]);

    useWatchlistStore.getState().toggle(CONTRACT_A);
    expect(useWatchlistStore.getState().entries.map((e) => e.address)).toEqual([CONTRACT_A]);

    useWatchlistStore.getState().clear();
    expect(useWatchlistStore.getState().entries).toEqual([]);
    expect(loadWatchlist()).toEqual([]);
  });
});
