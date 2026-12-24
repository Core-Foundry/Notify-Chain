import { create } from 'zustand';

/**
 * Contract watchlist (#1284): contracts a user monitors frequently. Entries
 * are persisted in localStorage so the watchlist survives reloads.
 */

export const WATCHLIST_STORAGE_KEY = 'notify-chain:contract-watchlist:v1';

/** Upper bound that keeps storage and the UI manageable. */
export const MAX_WATCHLIST_SIZE = 100;

export interface WatchlistEntry {
  address: string;
  /** When the contract was added (ms since epoch). */
  addedAt: number;
}

/**
 * Soroban contract ids (C…) and account ids (G…) are 56-character base32
 * StrKeys. The dashboard identifies contracts by either form. Typed input is
 * validated against this; contracts picked from loaded events are trusted.
 */
const STRKEY_PATTERN = /^[CG][A-Z2-7]{55}$/;

/**
 * Addresses are compared exactly as the listener reports them (StrKeys are
 * case-sensitive), so only surrounding whitespace is removed.
 */
export function normalizeContractAddress(value: string): string {
  return value.trim();
}

export type ContractAddressValidation =
  | { valid: true; address: string }
  | { valid: false; error: string };

export function validateContractAddress(input: string): ContractAddressValidation {
  const address = normalizeContractAddress(input);
  if (address === '') {
    return { valid: false, error: 'Enter a contract address to add it to the watchlist.' };
  }
  if (!/^[CG]/.test(address)) {
    return { valid: false, error: 'Contract addresses start with "C" (or "G" for accounts).' };
  }
  if (address.length !== 56) {
    return {
      valid: false,
      error: `Contract addresses are 56 characters long; this one has ${address.length}.`,
    };
  }
  if (!STRKEY_PATTERN.test(address)) {
    return {
      valid: false,
      error: 'Contract addresses only contain uppercase letters A–Z and the digits 2–7.',
    };
  }
  return { valid: true, address };
}

function isEntry(value: unknown): value is WatchlistEntry {
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.address === 'string' &&
    candidate.address.trim() !== '' &&
    typeof candidate.addedAt === 'number' &&
    Number.isFinite(candidate.addedAt)
  );
}

/** Drop malformed and duplicate entries; never throws. */
export function normalizeWatchlist(value: unknown): WatchlistEntry[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const entries: WatchlistEntry[] = [];
  for (const item of value) {
    if (!isEntry(item)) continue;
    const address = normalizeContractAddress(item.address);
    if (seen.has(address)) continue;
    seen.add(address);
    entries.push({ address, addedAt: item.addedAt });
    if (entries.length >= MAX_WATCHLIST_SIZE) break;
  }
  return entries;
}

export function loadWatchlist(): WatchlistEntry[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    return raw ? normalizeWatchlist(JSON.parse(raw) as unknown) : [];
  } catch {
    return [];
  }
}

export function saveWatchlist(entries: readonly WatchlistEntry[]): void {
  try {
    localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Storage may be unavailable; the watchlist still works for this session.
  }
}

export type AddToWatchlistResult = 'added' | 'duplicate' | 'full';

export interface WatchlistState {
  entries: WatchlistEntry[];
  add: (address: string, now?: number) => AddToWatchlistResult;
  remove: (address: string) => void;
  toggle: (address: string) => void;
  clear: () => void;
  /** Re-read from storage (another tab, or tests). */
  hydrate: () => void;
}

export const useWatchlistStore = create<WatchlistState>((set, get) => ({
  entries: loadWatchlist(),
  add: (value, now = Date.now()) => {
    const address = normalizeContractAddress(value);
    const { entries } = get();
    if (address === '' || entries.some((entry) => entry.address === address)) return 'duplicate';
    if (entries.length >= MAX_WATCHLIST_SIZE) return 'full';
    const next = [...entries, { address, addedAt: now }];
    saveWatchlist(next);
    set({ entries: next });
    return 'added';
  },
  remove: (value) => {
    const address = normalizeContractAddress(value);
    const next = get().entries.filter((entry) => entry.address !== address);
    saveWatchlist(next);
    set({ entries: next });
  },
  toggle: (value) => {
    const address = normalizeContractAddress(value);
    if (get().entries.some((entry) => entry.address === address)) {
      get().remove(address);
    } else {
      get().add(address);
    }
  },
  clear: () => {
    saveWatchlist([]);
    set({ entries: [] });
  },
  hydrate: () => set({ entries: loadWatchlist() }),
}));

/** Subscribe to whether one contract is on the watchlist. */
export function useIsWatchlisted(address: string): boolean {
  const normalized = normalizeContractAddress(address);
  return useWatchlistStore((state) =>
    state.entries.some((entry) => entry.address === normalized),
  );
}
