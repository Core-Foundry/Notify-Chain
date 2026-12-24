import { useIsWatchlisted, useWatchlistStore } from '../store/watchlistStore';

function shortAddress(address: string): string {
  return address.length <= 14 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * Marker shown next to a watchlisted contract wherever it appears (#1284).
 * Renders nothing for contracts that are not on the watchlist.
 */
export function WatchlistBadge({ address }: { address: string }) {
  const watched = useIsWatchlisted(address);
  if (!watched) return null;
  return (
    <span className="watchlist-badge" title="On your watchlist" data-watchlisted="true">
      <span aria-hidden="true">★</span>
      <span className="watchlist-badge__label">Watchlisted</span>
    </span>
  );
}

/** Add/remove a contract from the watchlist (#1284). */
export function WatchlistToggleButton({
  address,
  compact = false,
}: {
  address: string;
  /** Icon-only variant for dense rows. */
  compact?: boolean;
}) {
  const watched = useIsWatchlisted(address);
  const toggle = useWatchlistStore((state) => state.toggle);
  const label = watched
    ? `Remove ${shortAddress(address)} from watchlist`
    : `Add ${shortAddress(address)} to watchlist`;

  return (
    <button
      type="button"
      className={`watchlist-toggle${watched ? ' watchlist-toggle--active' : ''}${
        compact ? ' watchlist-toggle--compact' : ''
      }`}
      aria-pressed={watched}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        toggle(address);
      }}
    >
      <span aria-hidden="true">{watched ? '★' : '☆'}</span>
      {!compact && <span>{watched ? 'Watching' : 'Watch'}</span>}
    </button>
  );
}
