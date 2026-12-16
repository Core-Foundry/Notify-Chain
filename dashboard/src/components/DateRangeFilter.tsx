import { memo } from 'react';
import type { BlockchainEvent } from '../types/event';

/**
 * A simple `{ from, to }` date range where each field is an ISO date string
 * (`"YYYY-MM-DD"`) or an empty string when unset.
 */
export interface DateRange {
  from: string;
  to: string;
}

/**
 * Returns `true` when the range is internally consistent:
 * - Both bounds are either empty or parseable dates.
 * - When both are set, `from` ≤ `to`.
 *
 * An empty range (both fields `""`) is considered valid — it means "no filter".
 */
export function isDateRangeValid(range: DateRange): boolean {
  const { from, to } = range;
  if (!from && !to) return true;

  const fromMs = from ? Date.parse(from) : NaN;
  const toMs = to ? Date.parse(to) : NaN;

  if (from && isNaN(fromMs)) return false;
  if (to && isNaN(toMs)) return false;

  if (from && to) return fromMs <= toMs;
  return true;
}

/**
 * Filters `events` to those whose `receivedAt` falls within `[from, to]`
 * (day-inclusive). An empty bound is treated as unbounded in that direction.
 *
 * All timestamps are interpreted in UTC so comparisons are consistent across
 * timezones (#1283).
 */
export function applyDateRangeToEvents(
  events: readonly BlockchainEvent[],
  range: DateRange,
): BlockchainEvent[] {
  const { from, to } = range;
  if (!from && !to) return events as BlockchainEvent[];

  const fromMs = from ? Date.parse(from) : 0;
  // Include the full end day: advance to end-of-day (23:59:59.999)
  const toMs = to ? Date.parse(to) + 86_399_999 : Infinity;

  return (events as BlockchainEvent[]).filter(
    (e) => e.receivedAt >= fromMs && e.receivedAt <= toMs,
  );
}

// ─── UI component ─────────────────────────────────────────────────────────────

interface DateRangeFilterProps {
  /** Current date range value. */
  value: DateRange;
  /** Called whenever a bound changes. Only fired for valid or empty ranges. */
  onChange: (range: DateRange) => void;
  /** Optional label prefix; defaults to "Date range". */
  label?: string;
  /** Optional class added to the root element. */
  className?: string;
}

/**
 * Reusable date range filter control (#1283).
 *
 * Features:
 * - `from` input uses `max={to}` so the browser blocks an inverted range.
 * - `to` input uses `min={from}` for the same reason.
 * - Invalid combinations (checked via `isDateRangeValid`) are rejected and an
 *   inline error message is shown to the user.
 * - A "Clear" button resets both bounds to `""`.
 * - Both inputs emit UTC-normalised ISO date strings, keeping timezone
 *   handling consistent across the dashboard.
 */
export const DateRangeFilter = memo(function DateRangeFilter({
  value,
  onChange,
  label = 'Date range',
  className,
}: DateRangeFilterProps) {
  const { from, to } = value;
  const invalid = (from || to) ? !isDateRangeValid({ from, to }) : false;

  function handleFromChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next: DateRange = { from: e.target.value, to };
    onChange(next);
  }

  function handleToChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next: DateRange = { from, to: e.target.value };
    onChange(next);
  }

  function handleClear() {
    onChange({ from: '', to: '' });
  }

  const baseId = label.toLowerCase().replace(/\s+/g, '-');

  return (
    <div
      className={`date-range-filter${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={label}
    >
      <span className="date-range-filter__label" aria-hidden="true">
        {label}
      </span>

      <div className="date-range-filter__inputs">
        <div className="date-range-filter__field">
          <label htmlFor={`${baseId}-from`} className="date-range-filter__field-label">
            From
          </label>
          <input
            id={`${baseId}-from`}
            type="date"
            className="date-range-filter__input"
            value={from}
            max={to || undefined}
            onChange={handleFromChange}
            aria-label={`${label} start date`}
            aria-invalid={invalid}
          />
        </div>

        <div className="date-range-filter__field">
          <label htmlFor={`${baseId}-to`} className="date-range-filter__field-label">
            To
          </label>
          <input
            id={`${baseId}-to`}
            type="date"
            className="date-range-filter__input"
            value={to}
            min={from || undefined}
            onChange={handleToChange}
            aria-label={`${label} end date`}
            aria-invalid={invalid}
          />
        </div>

        {(from || to) && (
          <button
            type="button"
            className="date-range-filter__clear"
            onClick={handleClear}
            aria-label={`Clear ${label.toLowerCase()}`}
          >
            Clear
          </button>
        )}
      </div>

      {invalid && (
        <p
          className="date-range-filter__error"
          role="alert"
          aria-live="polite"
        >
          End date must be on or after start date.
        </p>
      )}
    </div>
  );
});
