/**
 * Saved event search queries (issue #1290) — pure helpers and storage.
 */
import type { EventFilters, NotificationReadFilter, NotificationSortOption } from '../types/event';

export const SAVED_QUERIES_STORAGE_KEY = 'notify-chain:saved-event-queries:v1';
export const MAX_SAVED_QUERIES = 50;
export const MAX_QUERY_NAME_LENGTH = 60;
const MAX_TEXT = 500;
const MAX_TOPICS = 20;

/** The subset of event filters a saved query captures. */
export type SavedQueryFilters = Pick<
  EventFilters,
  'search' | 'contractAddress' | 'eventType' | 'status' | 'dateFrom' | 'dateTo' | 'txHash' | 'sortBy' | 'topics'
>;

export interface SavedQuery {
  id: string;
  name: string;
  filters: SavedQueryFilters;
  createdAt: number;
  updatedAt: number;
}

export type QueryNameError = 'empty' | 'too-long' | 'duplicate';

const STATUS_VALUES = new Set<NotificationReadFilter>(['all', 'read', 'unread']);
const SORT_VALUES = new Set<NotificationSortOption>(['newest', 'oldest', 'priority', 'delivery_status']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.slice(0, MAX_TEXT) : fallback;
}

function date(value: unknown): string {
  return typeof value === 'string' && DATE_PATTERN.test(value) ? value : '';
}

/** Coerces untrusted filter data into a valid SavedQueryFilters. */
export function normalizeFilters(value: unknown): SavedQueryFilters {
  const v = isRecord(value) ? value : {};
  return {
    search: text(v.search, ''),
    contractAddress: text(v.contractAddress, 'all') || 'all',
    eventType: text(v.eventType, 'all') || 'all',
    status: STATUS_VALUES.has(v.status as NotificationReadFilter)
      ? (v.status as NotificationReadFilter)
      : 'all',
    dateFrom: date(v.dateFrom),
    dateTo: date(v.dateTo),
    txHash: text(v.txHash, ''),
    sortBy: SORT_VALUES.has(v.sortBy as NotificationSortOption)
      ? (v.sortBy as NotificationSortOption)
      : 'newest',
    topics: Array.isArray(v.topics)
      ? v.topics.filter((t): t is string => typeof t === 'string' && t !== '').slice(0, MAX_TOPICS)
      : [],
  };
}

/** Extracts the saveable part of the live filters. */
export function pickFilters(filters: EventFilters): SavedQueryFilters {
  return normalizeFilters(filters);
}

/** True when the filters would not narrow the event list at all. */
export function isDefaultFilters(filters: SavedQueryFilters): boolean {
  return (
    filters.search === '' &&
    filters.contractAddress === 'all' &&
    filters.eventType === 'all' &&
    filters.status === 'all' &&
    filters.dateFrom === '' &&
    filters.dateTo === '' &&
    !filters.txHash &&
    (filters.topics?.length ?? 0) === 0
  );
}

export function validateQueryName(
  name: string,
  existing: readonly SavedQuery[],
  ignoreId?: string,
): QueryNameError | null {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  if (trimmed.length > MAX_QUERY_NAME_LENGTH) return 'too-long';
  const lower = trimmed.toLowerCase();
  if (existing.some((q) => q.id !== ignoreId && q.name.toLowerCase() === lower)) return 'duplicate';
  return null;
}

export const QUERY_NAME_ERROR_MESSAGES: Record<QueryNameError, string> = {
  empty: 'Enter a name for this query.',
  'too-long': `Names can be at most ${MAX_QUERY_NAME_LENGTH} characters.`,
  duplicate: 'A saved query with this name already exists.',
};

function newId(): string {
  const c = typeof globalThis !== 'undefined' ? (globalThis as { crypto?: Crypto }).crypto : undefined;
  return c?.randomUUID ? c.randomUUID() : `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export type MutationResult =
  | { ok: true; queries: SavedQuery[]; id: string }
  | { ok: false; error: QueryNameError | 'limit' | 'not-found' };

export function addSavedQuery(
  queries: readonly SavedQuery[],
  name: string,
  filters: SavedQueryFilters,
  now: number = Date.now(),
): MutationResult {
  const error = validateQueryName(name, queries);
  if (error) return { ok: false, error };
  if (queries.length >= MAX_SAVED_QUERIES) return { ok: false, error: 'limit' };
  const query: SavedQuery = {
    id: newId(),
    name: name.trim(),
    filters: normalizeFilters(filters),
    createdAt: now,
    updatedAt: now,
  };
  return { ok: true, queries: [query, ...queries], id: query.id };
}

export function renameSavedQuery(
  queries: readonly SavedQuery[],
  id: string,
  name: string,
  now: number = Date.now(),
): MutationResult {
  if (!queries.some((q) => q.id === id)) return { ok: false, error: 'not-found' };
  const error = validateQueryName(name, queries, id);
  if (error) return { ok: false, error };
  return {
    ok: true,
    id,
    queries: queries.map((q) => (q.id === id ? { ...q, name: name.trim(), updatedAt: now } : q)),
  };
}

export function deleteSavedQuery(queries: readonly SavedQuery[], id: string): SavedQuery[] {
  return queries.filter((q) => q.id !== id);
}

/** Validates untrusted stored data; malformed or duplicate entries are dropped. */
export function normalizeSavedQueries(value: unknown): SavedQuery[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const result: SavedQuery[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!id || !name || name.length > MAX_QUERY_NAME_LENGTH) continue;
    if (ids.has(id) || names.has(name.toLowerCase())) continue;
    ids.add(id);
    names.add(name.toLowerCase());
    const createdAt = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : 0;
    result.push({
      id,
      name,
      filters: normalizeFilters(item.filters),
      createdAt,
      updatedAt:
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : createdAt,
    });
    if (result.length >= MAX_SAVED_QUERIES) break;
  }
  return result;
}

export function loadSavedQueries(): SavedQuery[] {
  try {
    const raw = window.localStorage.getItem(SAVED_QUERIES_STORAGE_KEY);
    return raw ? normalizeSavedQueries(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function persistSavedQueries(queries: readonly SavedQuery[]): void {
  try {
    window.localStorage.setItem(SAVED_QUERIES_STORAGE_KEY, JSON.stringify(queries));
  } catch {
    // Storage unavailable or full: queries remain usable for this session.
  }
}
