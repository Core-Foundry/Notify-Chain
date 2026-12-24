import { render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { RpcLatencyChart } from './RpcLatencyChart';
import type { LatencySample } from '../utils/rpcLatency';

// Issue #1295: RPC latency visualization.

expect.extend(toHaveNoViolations);

const series = (...values: (number | null)[]): LatencySample[] =>
  values.map((latencyMs, index) => ({ timestampMs: index * 15_000, latencyMs }));

describe('RpcLatencyChart', () => {
  it('renders the latest value, summary and a trend chart for a populated series', () => {
    const { container } = render(<RpcLatencyChart samples={series(120, 80, 100)} />);

    expect(screen.getByRole('heading', { name: 'RPC latency' })).toBeInTheDocument();
    expect(screen.getByTestId('rpc-latency-latest')).toHaveTextContent('100 ms');

    const chart = screen.getByRole('img', { name: /RPC latency trend over the last 3 checks/ });
    expect(chart).toHaveAttribute('aria-label', expect.stringContaining('minimum 80 ms'));
    expect(chart).toHaveAttribute('aria-label', expect.stringContaining('maximum 120 ms'));

    const path = container.querySelector('.rpc-latency__line');
    expect(path?.getAttribute('d')).toMatch(/^M[\d.]+ [\d.]+ L/);
  });

  it('renders every value in the same unit (ms)', () => {
    const { container } = render(<RpcLatencyChart samples={series(0.4, 1500.2, 950)} />);

    const values = Array.from(container.querySelectorAll('.rpc-latency__stats dd')).map(
      (dd) => dd.textContent,
    );
    expect(values).toEqual(['817 ms', '0 ms', '1,500 ms']);
    expect(screen.getByTestId('rpc-latency-latest')).toHaveTextContent('950 ms');
    expect(screen.getByText('Unit: ms')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\d\s?s\b|sec/);
  });

  it('shows a waiting placeholder before any check completes', () => {
    render(<RpcLatencyChart samples={[]} />);

    expect(screen.getByText('Waiting for the first latency measurement…')).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('shows a clear fallback when the backend never exposed latency', () => {
    const { container } = render(<RpcLatencyChart samples={series(null, null)} />);

    expect(
      screen.getByText('Latency measurements are not available from the backend.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
    expect(container.textContent).not.toMatch(/NaN|undefined/);
  });

  it('marks a missing latest measurement and reports gaps in the history', () => {
    const { container } = render(<RpcLatencyChart samples={series(90, null, 110, null)} />);

    expect(screen.getByTestId('rpc-latency-latest')).toHaveTextContent('Not measured');
    expect(
      screen.getByText('2 of 4 checks had no latency measurement (shown as gaps).'),
    ).toBeInTheDocument();
    expect(container.querySelector('.rpc-latency__line')?.getAttribute('d')).not.toMatch(/NaN/);
  });

  it('draws the threshold line only when it falls inside the chart scale', () => {
    const { rerender } = render(<RpcLatencyChart samples={series(500, 3000)} thresholdMs={2000} />);
    expect(screen.getByTestId('rpc-latency-threshold')).toBeInTheDocument();

    rerender(<RpcLatencyChart samples={series(80, 120)} thresholdMs={2000} />);
    expect(screen.queryByTestId('rpc-latency-threshold')).toBeNull();
  });

  it('has no detectable accessibility violations with and without data', async () => {
    const populated = render(<RpcLatencyChart samples={series(90, null, 110)} thresholdMs={100} />);
    expect(await axe(populated.container)).toHaveNoViolations();
    populated.unmount();

    const empty = render(<RpcLatencyChart samples={[]} />);
    expect(await axe(empty.container)).toHaveNoViolations();
  });
});
