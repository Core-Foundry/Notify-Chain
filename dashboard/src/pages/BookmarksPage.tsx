import { useMemo, useState } from 'react';
import { useBookmarkStore } from '../store/bookmarkStore';
import { useEventStore } from '../store/eventStore';
import { filterBookmarks } from '../utils/bookmarks';
import { buildEventShareUrl } from '../utils/eventUrlState';
import { formatTimestamp } from '../utils/formatTime';
import { useActiveTimeZone } from '../store/timezoneStore';
import { EmptyState } from '../components/EmptyState';

function shorten(value: string, head = 8, tail = 6): string {
  return value.length <= head + tail + 3 ? value : `${value.slice(0, head)}...${value.slice(-tail)}`;
}

/** Dedicated view of bookmarked events with search, removal and deep links (#1294). */
export function BookmarksPage() {
  const bookmarks = useBookmarkStore((state) => state.bookmarks);
  const remove = useBookmarkStore((state) => state.removeBookmark);
  const events = useEventStore((state) => state.events);
  const timeZone = useActiveTimeZone();
  const [query, setQuery] = useState('');

  const loadedIds = useMemo(() => new Set(events.map((e) => e.eventId)), [events]);
  const visible = useMemo(() => filterBookmarks(bookmarks, query), [bookmarks, query]);

  if (bookmarks.length === 0) {
    return (
      <EmptyState
        icon="☆"
        title="No bookmarked events"
        message="Use the star on an event to bookmark it. Bookmarks are saved in this browser."
      />
    );
  }

  return (
    <section className="bookmarks" aria-labelledby="bookmarks-heading">
      <header className="bookmarks__header">
        <h1 id="bookmarks-heading">Bookmarked events</h1>
        <p className="bookmarks__count" role="status">
          {visible.length} of {bookmarks.length} shown
        </p>
        <label htmlFor="bookmarks-filter" className="bookmarks__filter-label">
          Filter bookmarks
        </label>
        <input
          id="bookmarks-filter"
          type="search"
          className="bookmarks__filter"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Event, contract or transaction"
        />
      </header>

      {visible.length === 0 ? (
        <p className="bookmarks__empty">No bookmarks match “{query}”.</p>
      ) : (
        <ul className="bookmarks__list">
          {visible.map((bookmark) => {
            const label = bookmark.eventName ?? (bookmark.type || 'Unknown event');
            return (
              <li key={bookmark.eventId} className="bookmarks__item" data-event-id={bookmark.eventId}>
                <div className="bookmarks__main">
                  <strong className="bookmarks__name">{label}</strong>
                  <span className="bookmarks__meta" title={bookmark.contractAddress}>
                    {bookmark.contractAddress ? shorten(bookmark.contractAddress) : 'Unknown contract'}
                  </span>
                  <span className="bookmarks__meta">
                    {bookmark.ledger !== null ? `Ledger ${bookmark.ledger.toLocaleString()}` : 'Ledger unknown'}
                  </span>
                  <span className="bookmarks__meta">
                    {bookmark.receivedAt !== null
                      ? formatTimestamp(bookmark.receivedAt, timeZone)
                      : 'Time unknown'}
                  </span>
                  {!loadedIds.has(bookmark.eventId) && (
                    <span className="bookmarks__badge">Not in loaded events</span>
                  )}
                </div>
                <div className="bookmarks__actions">
                  <a
                    className="bookmarks__link"
                    href={buildEventShareUrl(bookmark.eventId)}
                    aria-label={`Open details for ${label}`}
                  >
                    View details
                  </a>
                  <button
                    type="button"
                    className="bookmarks__remove"
                    onClick={() => remove(bookmark.eventId)}
                    aria-label={`Remove bookmark for ${label}`}
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
