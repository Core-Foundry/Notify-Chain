import { useId } from 'react';
import {
  buildLatencySparkline,
  formatLatencyMs,
  LATENCY_UNIT,
  summarizeLatency,
  type LatencySample,
} from '../utils/rpcLatency';

const DEFAULT_WIDTH = 240;
const DEFAULT_HEIGHT = 56;

interface RpcLatencyChartProps {
  /** Oldest first. `latencyMs: null` marks a check without a measurement. */
  samples: readonly LatencySample[];
  /** Draws a reference line at this latency (e.g. the degraded threshold). */
  thresholdMs?: number;
  width?: number;
  height?: number;
}

/**
 * RPC request latency readout and historical trend (#1295). All values use
 * milliseconds. When the backend has not exposed any latency measurement the
 * chart is replaced by a clear placeholder instead of an empty or broken plot.
 */
export function RpcLatencyChart({
  samples,
  thresholdMs,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
}: RpcLatencyChartProps) {
  const headingId = useId();
  const summary = summarizeLatency(samples);
  const sparkline = buildLatencySparkline(samples, width, height);
  const hasData = summary.measuredCount > 0;
  const lastPoint = sparkline.points[sparkline.points.length - 1];

  // The sparkline uses a 2px padding on every side; keep the reference line aligned.
  const threshold = thresholdMs ?? Number.NaN;
  const showThreshold =
    hasData && Number.isFinite(threshold) && threshold > 0 && threshold <= sparkline.scaleMaxMs;
  const plotHeight = height - 4;
  const thresholdY = showThreshold
    ? 2 + plotHeight - (threshold / sparkline.scaleMaxMs) * plotHeight
    : 0;

  const chartLabel = hasData
    ? `RPC latency trend over the last ${samples.length} checks: ` +
      `minimum ${formatLatencyMs(summary.minMs)}, maximum ${formatLatencyMs(summary.maxMs)}, ` +
      `latest ${formatLatencyMs(summary.latestMs, 'not measured')}.`
    : '';

  return (
    <section className="rpc-latency" aria-labelledby={headingId} data-has-data={hasData}>
      <div className="rpc-latency__header">
        <h3 id={headingId} className="rpc-latency__title">
          RPC latency
        </h3>
        <span className="rpc-latency__unit">Unit: {LATENCY_UNIT}</span>
      </div>

      {!hasData ? (
        <p className="rpc-latency__empty">
          {samples.length === 0
            ? 'Waiting for the first latency measurement…'
            : 'Latency measurements are not available from the backend.'}
        </p>
      ) : (
        <>
          <p className="rpc-latency__latest">
            <span className="rpc-latency__latest-label">Latest</span>{' '}
            <span className="rpc-latency__latest-value" data-testid="rpc-latency-latest">
              {formatLatencyMs(summary.latestMs, 'Not measured')}
            </span>
          </p>

          <svg
            className="rpc-latency__chart"
            role="img"
            aria-label={chartLabel}
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
          >
            {showThreshold && (
              <line
                className="rpc-latency__threshold"
                x1={0}
                x2={width}
                y1={thresholdY}
                y2={thresholdY}
                data-testid="rpc-latency-threshold"
              />
            )}
            <path className="rpc-latency__line" d={sparkline.path} fill="none" />
            {lastPoint && (
              <circle className="rpc-latency__point" cx={lastPoint.x} cy={lastPoint.y} r={2.5} />
            )}
          </svg>

          <dl className="rpc-latency__stats">
            <div>
              <dt>Average</dt>
              <dd>{formatLatencyMs(summary.averageMs)}</dd>
            </div>
            <div>
              <dt>Min</dt>
              <dd>{formatLatencyMs(summary.minMs)}</dd>
            </div>
            <div>
              <dt>Max</dt>
              <dd>{formatLatencyMs(summary.maxMs)}</dd>
            </div>
          </dl>
        </>
      )}

      {hasData && summary.missingCount > 0 && (
        <p className="rpc-latency__note">
          {summary.missingCount} of {samples.length} checks had no latency measurement (shown as
          gaps).
        </p>
      )}
    </section>
  );
}
