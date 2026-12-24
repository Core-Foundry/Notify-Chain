import { create } from 'zustand';
import type { BlockchainEvent } from '../types/event';
import {
  addBookmark,
  loadBookmarks,
  removeBookmark,
  saveBookmarks,
  type EventBookmark,
} from '../utils/bookmarks';

interface BookmarkState {
  bookmarks: EventBookmark[];
  isBookmarked: (eventId: string) => boolean;
  toggleBookmark: (event: BlockchainEvent) => void;
  removeBookmark: (eventId: string) => void;
  /** Re-reads localStorage (used by tests and cross-tab sync). */
  reload: () => void;
}

export const useBookmarkStore = create<BookmarkState>((set, get) => ({
  bookmarks: loadBookmarks(),

  isBookmarked: (eventId) => get().bookmarks.some((b) => b.eventId === eventId),

  toggleBookmark: (event) => {
    const current = get().bookmarks;
    const next = current.some((b) => b.eventId === event.eventId)
      ? removeBookmark(current, event.eventId)
      : addBookmark(current, event);
    saveBookmarks(next);
    set({ bookmarks: next });
  },

  removeBookmark: (eventId) => {
    const next = removeBookmark(get().bookmarks, eventId);
    saveBookmarks(next);
    set({ bookmarks: next });
  },

  reload: () => set({ bookmarks: loadBookmarks() }),
}));
