import { memo, useMemo, useState } from 'react';
import { computeEventFrequency, DEFAULT_FREQUENCY_INTERVAL, FREQUENCY_INTERVALS, INTERVAL_LABELS, sumFrequencyCounts, type FrequencyInterval } from '../utils/eventFrequencyData';
import type { BlockchainEvent } from '../types/event';
import { EmptyState } from './EmptyState';

const MAX_TICK_LABELS = 8;

export function getFrequencyTickIndices(count: number, maxTicks: number = MAX_TICK_LABELS): number[] {
  if (count <= 0) return [];
  if (count <= maxTicks) return Array.from({ length: count }, (_, i) => i);
  const step = Math.ceil(count / maxTicks);
  const indices: number[] = [];
  for (let i = 0; i < count; i += step) indices.push(i);
  if (indices[indices.length - 1] !== count - 1) indices.push(count - 1);
  return indices;
}

const CHART_HEIGHT = 220;
const PADDING_TOP = 16;
const PADDING_BOTTOM = 44;
const PADDING_LEFT = 52;
const PADDING_RIGHT = 16;
const VIEW_BOX_WIDTH = 800;
const SKELETON_BAR_COUNT = 20;

function toDateInputValue(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
}

function fromDateInputValue(value: string): number | null {
  if (!value) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(ms) ? null : ms;
}

export interface EventFrequencyTrendChartProps {
  events: BlockchainEvent[];
  defaultInterval?: FrequencyInterval;
  initialRangeStartMs?: number;
  initialRangeEndMs?: number;
  isLoading?: boolean;
  chartTitle?: string;
}

export const EventFrequencyTrendChart = memo(function EventFrequencyTrendChart({
  events,
  defaultInterval = DEFAULT_FREQUENCY_INTERVAL,
  initialRangeStartMs,
  initialRangeEndMs,
  isLoading = false,
  chartTitle,
}: EventFrequencyTrendChartProps) {
  const defaultEnd = initialRangeEndMs ?? Date.now();
  const defaultStart = initialRangeStartMs ?? defaultEnd - 30 * 24 * 60 * 60 * 1000;
  const [interval, setInterval] = useState<FrequencyInterval>(defaultInterval);
  const [rangeStartInput, setRangeStartInput] = useState(toDateInputValue(defaultStart));
  const [rangeEndInput, setRangeEndInput] = useState(toDateInputValue(defaultEnd));

  const rangeStartMs = fromDateInputValue(rangeStartInput) ?? defaultStart;
  const rangeEndMs = (fromDateInputValue(rangeEndInput) ?? defaultEnd) + 24 * 60 * 60 * 1000 - 1;

  const summary = useMemo(() => computeEventFrequency(events, rangeStartMs, rangeEndMs, interval), [events, rangeStartMs, rangeEndMs, interval]);
  const { buckets, totalCount, maxCount } = summary;
  const totalDisplay = useMemo(() => sumFrequencyCounts(buckets), [buckets]);
  const tickIndices = useMemo(() => getFrequencyTickIndices(buckets.length), [buckets.length]);

  const drawWidth = VIEW_BOX_WIDTH - PADDING_LEFT - PADDING_RIGHT;
  const drawHeight = CHART_HEIGHT - PADDING_TOP - PADDING_BOTTOM;
  const baseY = PADDING_TOP + drawHeight;
  const safeMax = maxCount > 0 ? maxCount : 1;
  const slotWidth = buckets.length > 0 ? drawWidth / buckets.length : drawWidth;
  const barWidth = Math.max(1, slotWidth * 0.65);
  const barX = (i: number) => PADDING_LEFT + i * slotWidth + (slotWidth - barWidth) / 2;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(r => ({ value: Math.round(maxCount * r), y: PADDING_TOP + drawHeight - r * drawHeight }));
  const svgTitle = chartTitle ?? `Event frequency chart: ${totalDisplay.toLocaleString()} events (${INTERVAL_LABELS[interval].toLowerCase()} buckets)`;

  return (
    <div className="event-frequency-chart" aria-label="Event frequency trend">
      <div className="event-frequency-chart__controls">
        <fieldset className="event-frequency-chart__interval-group">
          <legend className="event-frequency-chart__legend">Interval</legend>
          {FREQUENCY_INTERVALS.map(iv => (
            <label key={iv} className="event-frequency-chart__interval-option">
              <input type="radio" name="event-frequency-interval" value={iv} checked={interval === iv} onChange={() => setInterval(iv)} />
              {INTERVAL_LABELS[iv]}
            </label>
          ))}
        </fieldset>
        <div className="event-frequency-chart__date-range">
          <label className="event-frequency-chart__date-label">
            From
            <input type="date" className="event-frequency-chart__date-input" value={rangeStartInput} max={rangeEndInput} onChange={e => setRangeStartInput(e.target.value)} aria-label="Range start date" />
          </label>
          <label className="event-frequency-chart__date-label">
            To
            <input type="date" className="event-frequency-chart__date-input" value={rangeEndInput} min={rangeStartInput} onChange={e => setRangeEndInput(e.target.value)} aria-label="Range end date" />
          </label>
        </div>
      </div>
      <p className="event-frequency-chart__summary">
        <strong data-testid="event-frequency-total">{totalDisplay.toLocaleString()}</strong>{' '}
        {totalDisplay === 1 ? 'event' : 'events'} in the selected range
      </p>
      {isLoading ? (
        <svg viewBox={`0 0 ${VIEW_BOX_WIDTH} ${CHART_HEIGHT}`} className="event-frequency-chart__svg" role="img" aria-label="Loading event frequency chart">
          {Array.from({ length: SKELETON_BAR_COUNT }).map((_, i) => {
            const h = 20 + ((i * 41 + 7) % 100);
            return <rect key={i} x={PADDING_LEFT + (i / SKELETON_BAR_COUNT) * drawWidth + 2} y={baseY - h} width={Math.max(1, (drawWidth / SKELETON_BAR_COUNT) * 0.65)} height={h} rx="3" className="event-frequency-chart__skeleton-bar" />;
          })}
        </svg>
      ) : buckets.length === 0 ? (
        <div className="event-frequency-chart__empty">
          <EmptyState className="empty-state--inline" icon="📊" title="No data" description="No events were found in the selected date range." />
        </div>
      ) : (
        <svg viewBox={`0 0 ${VIEW_BOX_WIDTH} ${CHART_HEIGHT}`} className="event-frequency-chart__svg" role="img" aria-label={svgTitle}>
          {yTicks.map(({ value, y }) => (
            <g key={y}>
              <line x1={PADDING_LEFT} y1={y} x2={VIEW_BOX_WIDTH - PADDING_RIGHT} y2={y} stroke="rgba(255,255,255,0.07)" strokeWidth="1" />
              <text x={PADDING_LEFT - 6} y={y + 4} textAnchor="end" fontSize="11" fill="#6b7280">{value}</text>
            </g>
          ))}
          <line x1={PADDING_LEFT} y1={baseY} x2={VIEW_BOX_WIDTH - PADDING_RIGHT} y2={baseY} stroke="rgba(255,255,255,0.1)" strokeWidth="1" />
          {buckets.map((bucket, index) => {
            const h = (bucket.count / safeMax) * drawHeight;
            return (
              <rect key={bucket.key} x={barX(index)} y={baseY - Math.max(0, h)} width={barWidth} height={Math.max(0, h)} rx="2" className="event-frequency-chart__bar" data-count={bucket.count} data-bucket-key={bucket.key}>
                <title>{`${bucket.displayLabel}: ${bucket.count} event${bucket.count === 1 ? '' : 's'}`}</title>
              </rect>
            );
          })}
          {tickIndices.map(index => (
            <text key={buckets[index].key} x={barX(index) + barWidth / 2} y={CHART_HEIGHT - 8} textAnchor="middle" fontSize="10" fill="#6b7280">{buckets[index].label}</text>
          ))}
        </svg>
      )}
    </div>
  );
});
