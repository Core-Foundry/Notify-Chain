/**
 * EventFrequencyTrendChart — interactive trend chart for event frequency over
 * configurable time intervals (hourly / daily / weekly).  Issue #1292.
 *
 * Key design decisions:
 *  - Pure presentational base: data aggregation lives in
 *    `utils/eventFrequencyData.ts`.
 *  - Zero-filled buckets ensure a continuous x-axis — no NaN, no spikes.
 *  - Empty datasets (fromMs >= toMs or no events) render an EmptyState, not
 *    an empty SVG.
 *  - Bucket counts sum exactly to `summary.totalCount` for reconcilability.
 *  - Interval selector is a fieldset of radio buttons for keyboard/SR support.
 */

import { memo, useMemo, useState } from 'react';
import { EmptyState } from './EmptyState';
import {
  FREQUENCY_INTERVALS,
  computeEventFrequency,
  formatFrequencyRangeLabel,
  sumFrequencyBuckets,
  type FrequencyBucket,
  type FrequencyInterval,
  type EventFrequencySummary,
} from '../utils/eventFrequencyData';
import type { BlockchainEvent } from '../types/event';

// ---------------------------------------------------------------------------
// Chart layout constants
// ---------------------------------------------------------------------------

const CHART_HEIGHT = 220;
const CHART_PADDING_TOP = 20;
const CHART_PADDING_BOTTOM = 48;
const CHART_PADDING_LEFT = 52;
const CHART_PADDING_RIGHT = 16;
const VIEW_BOX_WIDTH = 800;
const SKELETON_BAR_COUNT = 20;
const MAX_X_TICKS = 8;

const INTERVAL_LABELS: Record<FrequencyInterval, string> = {
  hourly: 'Hourly',
  daily: 'Daily',
  weekly: 'Weekly',
};

const DRAW_WIDTH = VIEW_BOX_WIDTH - CHART_PADDING_LEFT - CHART_PADDING_RIGHT;
const DRAW_HEIGHT = CHART_HEIGHT - CHART_PADDING_TOP - CHART_PADDING_BOTTOM;
const BASE_Y = CHART_PADDING_TOP + DRAW_HEIGHT;

// ---------------------------------------------------------------------------
// Tick helper (exported for unit tests)
// ---------------------------------------------------------------------------

/** Thin bucket indices to at most `maxTicks` evenly-spaced labels. */
export function getFrequencyTickIndices(count: number, maxTicks = MAX_X_TICKS): number[] {
  if (count <= 0) return [];
  if (count <= maxTicks) return Array.from({ length: count }, (_, i) => i);

  const step = Math.ceil(count / maxTicks);
  const indices: number[] = [];
  for (let i = 0; i < count; i += step) indices.push(i);
  if (indices[indices.length - 1] !== count - 1) indices.push(count - 1);
  return indices;
}

// ---------------------------------------------------------------------------
// SVG bar chart
// ---------------------------------------------------------------------------

interface ChartBarsProps {
  summary: EventFrequencySummary;
}

function ChartBars({ summary }: ChartBarsProps) {
  const { buckets } = summary;
  const n = buckets.length;
  const safeMax = summary.maxCount > 0 ? summary.maxCount : 1;

  const slotWidth = n > 0 ? DRAW_WIDTH / n : DRAW_WIDTH;
  const barWidth = Math.max(1, slotWidth * 0.65);
  const barX = (i: number) =>
    CHART_PADDING_LEFT + i * slotWidth + (slotWidth - barWidth) / 2;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    value: Math.round(summary.maxCount * ratio),
    y: CHART_PADDING_TOP + DRAW_HEIGHT - ratio * DRAW_HEIGHT,
  }));

  const tickIndices = getFrequencyTickIndices(n);

  return (
    <svg
      viewBox={`0 0 ${VIEW_BOX_WIDTH} ${CHART_HEIGHT}`}
      className="event-frequency-chart__svg"
      role="img"
      aria-label={`Bar chart of event frequency for ${formatFrequencyRangeLabel(summary.fromMs, summary.toMs)}`}
    >
      {/* Y-axis grid lines + labels */}
      {yTicks.map(({ value, y }) => (
        <g key={y}>
          <line
            x1={CHART_PADDING_LEFT}
            y1={y}
            x2={VIEW_BOX_WIDTH - CHART_PADDING_RIGHT}
            y2={y}
            stroke="rgba(255,255,255,0.07)"
            strokeWidth="1"
          />
          <text
            x={CHART_PADDING_LEFT - 6}
            y={y + 4}
            textAnchor="end"
            fontSize="11"
            fill="#6b7280"
          >
            {value}
          </text>
        </g>
      ))}

      {/* X-axis baseline */}
      <line
        x1={CHART_PADDING_LEFT}
        y1={BASE_Y}
        x2={VIEW_BOX_WIDTH - CHART_PADDING_RIGHT}
        y2={BASE_Y}
        stroke="rgba(255,255,255,0.1)"
        strokeWidth="1"
      />

      {/* Bars */}
      {buckets.map((bucket: FrequencyBucket, i: number) => {
        const h = (bucket.count / safeMax) * DRAW_HEIGHT;
        return (
          <rect
            key={bucket.key}
            x={barX(i)}
            y={BASE_Y - Math.max(0, h)}
            width={barWidth}
            height={Math.max(0, h)}
            rx="2"
            className="event-frequency-chart__bar"
            data-count={bucket.count}
            data-bucket-key={bucket.key}
          >
            <title>
              {`${bucket.displayLabel}: ${bucket.count} event${bucket.count === 1 ? '' : 's'}`}
            </title>
          </rect>
        );
      })}

      {/* X-axis labels */}
      {tickIndices.map((i) => (
        <text
          key={buckets[i].key}
          x={barX(i) + barWidth / 2}
          y={CHART_HEIGHT - 10}
          textAnchor="middle"
          fontSize="10"
          fill="#6b7280"
        >
          {buckets[i].label}
        </text>
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Skeleton loader
// ---------------------------------------------------------------------------

function SkeletonChart() {
  return (
    <svg
      viewBox={`0 0 ${VIEW_BOX_WIDTH} ${CHART_HEIGHT}`}
      className="event-frequency-chart__svg"
      role="img"
      aria-label="Loading event frequency chart"
    >
      {Array.from({ length: SKELETON_BAR_COUNT }).map((_, i) => {
        const h = 20 + ((i * 41 + 7) % 100);
        return (
          <rect
            key={i}
            x={CHART_PADDING_LEFT + (i / SKELETON_BAR_COUNT) * DRAW_WIDTH + 2}
            y={BASE_Y - h}
            width={Math.max(1, (DRAW_WIDTH / SKELETON_BAR_COUNT) * 0.65)}
            height={h}
            rx="3"
            className="event-frequency-chart__skeleton-bar"
          />
        );
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Interval selector
// ---------------------------------------------------------------------------

interface IntervalSelectorProps {
  value: FrequencyInterval;
  onChange: (interval: FrequencyInterval) => void;
}

const IntervalSelector = memo(function IntervalSelector({
  value,
  onChange,
}: IntervalSelectorProps) {
  return (
    <fieldset className="event-frequency-chart__interval-selector">
      <legend className="event-frequency-chart__interval-legend">Interval</legend>
      {FREQUENCY_INTERVALS.map((interval) => (
        <label
          key={interval}
          className={[
            'event-frequency-chart__interval-label',
            value === interval ? 'event-frequency-chart__interval-label--active' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <input
            type="radio"
            name="frequency-interval"
            value={interval}
            checked={value === interval}
            onChange={() => onChange(interval)}
            className="event-frequency-chart__interval-radio"
          />
          {INTERVAL_LABELS[interval]}
        </label>
      ))}
    </fieldset>
  );
});

// ---------------------------------------------------------------------------
// Public component props
// ---------------------------------------------------------------------------

export interface EventFrequencyTrendChartProps {
  /**
   * Pre-fetched events to bucket.  The component does not fetch; pass events
   * from a parent query hook or store.
   */
  events: readonly BlockchainEvent[];
  /**
   * Start of the date range (epoch ms, inclusive).  Defaults to 7 days ago.
   */
  fromMs?: number;
  /**
   * End of the date range (epoch ms, exclusive).  Defaults to `now`.
   */
  toMs?: number;
  /**
   * Currently selected bucketing interval (controlled mode when provided).
   */
  interval?: FrequencyInterval;
  /**
   * Default interval for uncontrolled usage.  Ignored when `interval` is set.
   */
  defaultInterval?: FrequencyInterval;
  /**
   * Called when the user picks a different interval.
   */
  onIntervalChange?: (interval: FrequencyInterval) => void;
  isLoading?: boolean;
  /**
   * Override the "now" boundary.  Pass a fixed value in tests to get
   * deterministic output.
   */
  now?: number;
}

// ---------------------------------------------------------------------------
// Main controlled component
// ---------------------------------------------------------------------------

/**
 * EventFrequencyTrendChart renders a bar chart of event frequency bucketed by
 * the selected time interval.  Pass `interval` + `onIntervalChange` for
 * controlled mode.  For uncontrolled usage see
 * {@link EventFrequencyTrendChartStateful}.
 */
export const EventFrequencyTrendChart = memo(function EventFrequencyTrendChart({
  events,
  fromMs,
  toMs,
  interval,
  defaultInterval = 'daily',
  onIntervalChange,
  isLoading = false,
  now,
}: EventFrequencyTrendChartProps) {
  const nowMs = now ?? Date.now();
  const resolvedToMs = toMs ?? nowMs;
  const resolvedFromMs = fromMs ?? resolvedToMs - 7 * 24 * 60 * 60 * 1000;
  const effectiveInterval = interval ?? defaultInterval;

  const summary = useMemo(
    () => computeEventFrequency(events, effectiveInterval, resolvedFromMs, resolvedToMs),
    [events, effectiveInterval, resolvedFromMs, resolvedToMs],
  );

  const rangeLabel = useMemo(
    () => formatFrequencyRangeLabel(resolvedFromMs, resolvedToMs),
    [resolvedFromMs, resolvedToMs],
  );

  const totalCount = useMemo(() => sumFrequencyBuckets(summary.buckets), [summary.buckets]);

  const isEmpty = !isLoading && summary.buckets.length === 0;

  const handleIntervalChange = useMemo(
    () => (v: FrequencyInterval) => onIntervalChange?.(v),
    [onIntervalChange],
  );

  return (
    <section
      className="event-frequency-chart"
      aria-label={`Event frequency trend for ${rangeLabel}`}
    >
      <div className="event-frequency-chart__header">
        <div className="event-frequency-chart__summary">
          <strong
            className="event-frequency-chart__total"
            data-testid="frequency-total"
          >
            {totalCount.toLocaleString()}
          </strong>
          <span className="event-frequency-chart__summary-text">
            {' '}events from {rangeLabel}
          </span>
        </div>

        <IntervalSelector value={effectiveInterval} onChange={handleIntervalChange} />
      </div>

      <div className="event-frequency-chart__body">
        {isLoading ? (
          <SkeletonChart />
        ) : isEmpty ? (
          <div className="event-frequency-chart__empty">
            <EmptyState
              className="empty-state--inline"
              icon="📉"
              title="No events in range"
              description="No events were recorded in the selected date range."
            />
          </div>
        ) : (
          <ChartBars summary={summary} />
        )}
      </div>

      {!isLoading && !isEmpty && (
        <p className="event-frequency-chart__legend" aria-live="polite">
          {`${INTERVAL_LABELS[effectiveInterval]} buckets · ${summary.buckets.length} periods`}
        </p>
      )}
    </section>
  );
});

// ---------------------------------------------------------------------------
// Uncontrolled stateful variant (convenient for most page-level usage)
// ---------------------------------------------------------------------------

/**
 * Stateful wrapper that keeps interval selection in local state.  Use this
 * when the parent page does not need to observe or drive the interval.
 */
export function EventFrequencyTrendChartStateful({
  defaultInterval = 'daily',
  ...rest
}: Omit<EventFrequencyTrendChartProps, 'interval' | 'onIntervalChange'>) {
  const [interval, setInterval] = useState<FrequencyInterval>(defaultInterval);
  return (
    <EventFrequencyTrendChart
      {...rest}
      interval={interval}
      onIntervalChange={setInterval}
    />
  );
}
