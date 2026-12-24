import { memo } from 'react';
import type { BlockchainEvent } from '../types/event';
import { useBookmarkStore } from '../store/bookmarkStore';

export interface BookmarkButtonProps {
  event: BlockchainEvent;
  className?: string;
}

/** Star toggle that adds/removes an event from the user's bookmarks (#1294). */
export const BookmarkButton = memo(function BookmarkButton({
  event,
  className = '',
}: BookmarkButtonProps) {
  const bookmarked = useBookmarkStore((state) =>
    state.bookmarks.some((b) => b.eventId === event.eventId),
  );
  const toggle = useBookmarkStore((state) => state.toggleBookmark);

  return (
    <button
      type="button"
      className={`bookmark-btn${bookmarked ? ' bookmark-btn--active' : ''} ${className}`.trim()}
      aria-pressed={bookmarked}
      aria-label="Bookmark event"
      title={bookmarked ? 'Remove bookmark' : 'Bookmark event'}
      onClick={(e) => {
        // Cards and rows are clickable; toggling must not open the details view.
        e.stopPropagation();
        toggle(event);
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span aria-hidden="true">{bookmarked ? '★' : '☆'}</span>
    </button>
  );
});
