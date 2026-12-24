import { memo } from 'react';
import {
  REFRESH_INTERVAL_OPTIONS,
  type RefreshIntervalMs,
} from '../utils/dashboardPreferences';

interface RefreshPreferencesProps {
  /** Current interval value in milliseconds (0 = manual only). */
  intervalMs: RefreshIntervalMs;
  /** Whether a refresh is currently in-flight. */
  isRefreshing: boolean;
  /** Called when the user picks a new interval. */
  onIntervalChange: (interval: RefreshIntervalMs) => void;
  /** Called when the user clicks "Refresh now". */
  onManualRefresh: () => void;
}

/**
 * Refresh preference controls (#1286).
 *
 * Displays the available auto-refresh intervals as a button group so the
 * currently selected interval is immediately visible. A "Refresh now" button
 * lets the user trigger a one-shot fetch independent of the auto-refresh timer.
 * The manual refresh button is disabled while a refresh is already in progress
 * so double-fetches cannot occur.
 *
 * Changing the interval does NOT reset any active filters.
 */
export const RefreshPreferences = memo(function RefreshPreferences({
  intervalMs,
  isRefreshing,
  onIntervalChange,
  onManualRefresh,
}: RefreshPreferencesProps) {
  return (
    <div className="refresh-preferences" role="group" aria-label="Refresh preferences">
      <div className="refresh-preferences__interval-group" role="group" aria-label="Auto-refresh interval">
        <span className="refresh-preferences__label" aria-hidden="true">
          Auto-refresh
        </span>
        {REFRESH_INTERVAL_OPTIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            className={`refresh-preferences__interval-btn${value === intervalMs ? ' refresh-preferences__interval-btn--active' : ''}`}
            aria-pressed={value === intervalMs}
            onClick={() => onIntervalChange(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <button
        type="button"
        className="refresh-preferences__manual-btn"
        onClick={onManualRefresh}
        disabled={isRefreshing}
        aria-label="Refresh events now"
        aria-busy={isRefreshing}
      >
        {isRefreshing ? 'Refreshing…' : 'Refresh now'}
      </button>

      <span
        className="refresh-preferences__status"
        aria-live="polite"
        aria-atomic="true"
      >
        {intervalMs === 0
          ? 'Auto-refresh off — use Refresh now to update'
          : `Auto-refreshing every ${REFRESH_INTERVAL_OPTIONS.find((o) => o.value === intervalMs)?.label ?? intervalMs + ' ms'}`}
      </span>
    </div>
  );
});
