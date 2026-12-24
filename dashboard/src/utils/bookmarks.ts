/**
 * Event bookmarks (issue #1294) — pure helpers and storage.
 *
 * A bookmark keeps a small snapshot of the event so the bookmarks view still
 * renders after the event has dropped out of the loaded event window.
 */
import type { BlockchainEvent } from '../types/event';

export const BOOKMARKS_STORAGE_KEY = 'notify-chain:event-bookmarks:v1';
export const MAX_BOOKMARKS = 500;

export interface EventBookmark {
  eventId: string;
  contractAddress: string;
  eventName: string | null;
  type: string;
  ledger: number | null;
  txHash?: string;
  receivedAt: number | null;
  bookmarkedAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function createBookmark(event: BlockchainEvent, now: number = Date.now()): EventBookmark {
  return {
    eventId: event.eventId,
    contractAddress: str(event.contractAddress),
    eventName: typeof event.eventName === 'string' ? event.eventName : null,
    type: str(event.type),
    ledger: finiteOrNull(event.ledger),
    txHash: typeof event.txHash === 'string' && event.txHash ? event.txHash : undefined,
    receivedAt: finiteOrNull(event.receivedAt),
    bookmarkedAt: now,
  };
}

/** Validates untrusted stored data; malformed entries are dropped, never thrown on. */
export function normalizeBookmarks(value: unknown): EventBookmark[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: EventBookmark[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const eventId = str(item.eventId).trim();
    if (!eventId || seen.has(eventId)) continue;
    seen.add(eventId);
    result.push({
      eventId,
      contractAddress: str(item.contractAddress),
      eventName: typeof item.eventName === 'string' ? item.eventName : null,
      type: str(item.type),
      ledger: finiteOrNull(item.ledger),
      txHash: typeof item.txHash === 'string' && item.txHash ? item.txHash : undefined,
      receivedAt: finiteOrNull(item.receivedAt),
      bookmarkedAt: finiteOrNull(item.bookmarkedAt) ?? 0,
    });
    if (result.length >= MAX_BOOKMARKS) break;
  }
  return result;
}

export function loadBookmarks(): EventBookmark[] {
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    return raw ? normalizeBookmarks(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveBookmarks(bookmarks: readonly EventBookmark[]): void {
  try {
    window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks));
  } catch {
    // Storage may be full or unavailable (private mode): bookmarks stay in memory.
  }
}

/** Adds a bookmark (newest first), evicting the oldest beyond MAX_BOOKMARKS. */
export function addBookmark(
  bookmarks: readonly EventBookmark[],
  event: BlockchainEvent,
  now: number = Date.now(),
): EventBookmark[] {
  if (!event?.eventId || bookmarks.some((b) => b.eventId === event.eventId)) {
    return [...bookmarks];
  }
  return [createBookmark(event, now), ...bookmarks].slice(0, MAX_BOOKMARKS);
}

export function removeBookmark(
  bookmarks: readonly EventBookmark[],
  eventId: string,
): EventBookmark[] {
  return bookmarks.filter((b) => b.eventId !== eventId);
}

export function filterBookmarks(bookmarks: readonly EventBookmark[], query: string): EventBookmark[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...bookmarks];
  return bookmarks.filter((b) =>
    [b.eventId, b.contractAddress, b.eventName ?? '', b.type, b.txHash ?? '']
      .join('\n')
      .toLowerCase()
      .includes(needle),
  );
}
