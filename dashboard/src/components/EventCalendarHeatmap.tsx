import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { BlockchainEvent } from '../types/event';
import {
  buildCalendarHeatmap,
  CALENDAR_PERIODS,
  DEFAULT_CALENDAR_PERIOD,
  describeCalendarDay,
  formatCalendarDate,
  MAX_INTENSITY_LEVEL,
  type CalendarDay,
  type CalendarPeriod,
} from '../utils/calendarHeatmap';

const MAX_BREAKDOWN_ROWS = 5;

interface EventCalendarHeatmapProps {
  events: readonly BlockchainEvent[];
  /** Clock override for deterministic rendering in tests. */
  now?: number;
  initialPeriod?: CalendarPeriod;
}

function DaySummary({ day }: { day: CalendarDay | null }) {
  if (!day) {
    return (
      <p className="calendar-heatmap__hint">
        Hover, focus or select a day to see its activity.
      </p>
    );
  }

  return (
    <div className="calendar-heatmap__day-summary" data-date={day.date}>
      <p className="calendar-heatmap__day-title">
        <time dateTime={day.date}>{formatCalendarDate(day)}</time>
        <span className="calendar-heatmap__day-count">
          {day.count === 0
            ? 'No events'
            : `${day.count.toLocaleString('en-US')} ${day.count === 1 ? 'event' : 'events'}`}
        </span>
      </p>
      {day.breakdown.length > 0 && (
        <ul className="calendar-heatmap__breakdown" aria-label="Events by type">
          {day.breakdown.slice(0, MAX_BREAKDOWN_ROWS).map((entry) => (
            <li key={entry.name}>
              <span>{entry.name}</span>
              <span>{entry.count.toLocaleString('en-US')}</span>
            </li>
          ))}
          {day.breakdown.length > MAX_BREAKDOWN_ROWS && (
            <li className="calendar-heatmap__breakdown-more">
              +{day.breakdown.length - MAX_BREAKDOWN_ROWS} more types
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * Calendar-style event frequency heatmap (#1287). Columns are weeks and rows
 * are weekdays; colour intensity follows the day's event volume relative to
 * the busiest day in the selected period. Days are buttons, so the grid is
 * fully keyboard-operable (arrow keys move between days) and every day has a
 * descriptive label for screen readers.
 */
export function EventCalendarHeatmap({
  events,
  now,
  initialPeriod = DEFAULT_CALENDAR_PERIOD,
}: EventCalendarHeatmapProps) {
  const id = useId();
  const [period, setPeriod] = useState<CalendarPeriod>(initialPeriod);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const heatmap = useMemo(() => buildCalendarHeatmap(events, period, now), [events, period, now]);
  const { days } = heatmap;
  const periodLabel = CALENDAR_PERIODS.find((p) => p.id === period)?.label ?? period;

  const byDate = useMemo(() => new Map(days.map((day) => [day.date, day])), [days]);
  const summaryDay =
    (activeDate ? byDate.get(activeDate) : undefined) ??
    (selectedDate ? byDate.get(selectedDate) : undefined) ??
    null;

  // Roving tab stop: the selected day, else the most recent day.
  const selectedIndex = selectedDate ? days.findIndex((day) => day.date === selectedDate) : -1;
  const tabStop = focusIndex ?? (selectedIndex >= 0 ? selectedIndex : days.length - 1);

  const moveFocus = (index: number) => {
    const next = Math.max(0, Math.min(days.length - 1, index));
    setFocusIndex(next);
    setActiveDate(days[next].date);
    buttonRefs.current[next]?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const moves: Record<string, number> = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      ArrowLeft: index - 7,
      ArrowRight: index + 7,
      Home: 0,
      End: days.length - 1,
    };
    if (event.key in moves) {
      event.preventDefault();
      moveFocus(moves[event.key]);
    }
  };

  const changePeriod = (next: CalendarPeriod) => {
    setPeriod(next);
    setFocusIndex(null);
    setActiveDate(null);
  };

  // Leading placeholders align the first day with its weekday row.
  const leadingBlanks = days.length > 0 ? days[0].weekday : 0;

  return (
    <section className="calendar-heatmap" aria-labelledby={`${id}-title`}>
      <header className="calendar-heatmap__header">
        <div>
          <h2 id={`${id}-title`}>Event Activity Calendar</h2>
          <p className="calendar-heatmap__subtitle">
            Daily event volume over the last {periodLabel} (UTC days).
          </p>
        </div>
        <div className="calendar-heatmap__periods" role="group" aria-label="Time period">
          {CALENDAR_PERIODS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`calendar-heatmap__period${
                option.id === period ? ' calendar-heatmap__period--active' : ''
              }`}
              aria-pressed={option.id === period}
              onClick={() => changePeriod(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </header>

      <dl className="calendar-heatmap__stats">
        <div>
          <dt>Total events</dt>
          <dd>{heatmap.totalCount.toLocaleString('en-US')}</dd>
        </div>
        <div>
          <dt>Active days</dt>
          <dd>
            {heatmap.activeDays} of {days.length}
          </dd>
        </div>
        <div>
          <dt>Busiest day</dt>
          <dd>{heatmap.maxCount.toLocaleString('en-US')} events</dd>
        </div>
      </dl>

      {heatmap.totalCount === 0 && (
        <p className="calendar-heatmap__empty">No events were recorded in this period.</p>
      )}

      <div className="calendar-heatmap__scroll">
        <div
          className="calendar-heatmap__grid"
          role="group"
          aria-label={`Daily event counts, last ${periodLabel}`}
          onMouseLeave={() => setActiveDate(null)}
        >
          {Array.from({ length: leadingBlanks }, (_, index) => (
            <span key={`blank-${index}`} className="calendar-heatmap__blank" aria-hidden="true" />
          ))}
          {days.map((day, index) => (
            <button
              key={day.date}
              ref={(node) => {
                buttonRefs.current[index] = node;
              }}
              type="button"
              className={`calendar-heatmap__cell calendar-heatmap__cell--level-${day.level}`}
              data-date={day.date}
              data-level={day.level}
              data-count={day.count}
              aria-label={describeCalendarDay(day)}
              aria-pressed={selectedDate === day.date}
              tabIndex={index === tabStop ? 0 : -1}
              onMouseEnter={() => setActiveDate(day.date)}
              onFocus={() => {
                setFocusIndex(index);
                setActiveDate(day.date);
              }}
              onBlur={() => setActiveDate(null)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              onClick={() => setSelectedDate((current) => (current === day.date ? null : day.date))}
            />
          ))}
        </div>
      </div>

      <div className="calendar-heatmap__legend" aria-hidden="true">
        <span>Less</span>
        {Array.from({ length: MAX_INTENSITY_LEVEL + 1 }, (_, level) => (
          <span
            key={level}
            className={`calendar-heatmap__cell calendar-heatmap__cell--level-${level} calendar-heatmap__legend-cell`}
          />
        ))}
        <span>More</span>
      </div>

      <div className="calendar-heatmap__summary" aria-live="polite" data-testid="calendar-summary">
        <DaySummary day={summaryDay} />
      </div>
    </section>
  );
}
