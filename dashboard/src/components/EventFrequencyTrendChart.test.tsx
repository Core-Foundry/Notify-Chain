import { fireEvent, render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { EventFrequencyTrendChart, getFrequencyTickIndices } from './EventFrequencyTrendChart';
import type { BlockchainEvent } from '../types/event';

expect.extend(toHaveNoViolations);

function makeEvent(receivedAt: number, index = 0): BlockchainEvent {
  return { eventId: `evt-${index}`, contractAddress: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4', eventName: 'notification_scheduled', ledger: 1000+index, type: 'contract', topic: ['notification_scheduled'], value: '{}', receivedAt };
}
function makeEvents(times: number[]): BlockchainEvent[] { return times.map((t,i) => makeEvent(t,i)); }

const RANGE_START = Date.UTC(2026, 0, 13, 0, 0, 0);
const RANGE_END   = Date.UTC(2026, 0, 15, 23, 59, 59);
const EVENTS = makeEvents([Date.UTC(2026,0,13,6,0,0), Date.UTC(2026,0,14,10,0,0), Date.UTC(2026,0,14,20,0,0), Date.UTC(2026,0,15,2,0,0)]);

describe('EventFrequencyTrendChart', () => {
  it('shows the total event count in the summary line', () => {
    render(<EventFrequencyTrendChart events={EVENTS} defaultInterval="daily" initialRangeStartMs={RANGE_START} initialRangeEndMs={RANGE_END} />);
    expect(screen.getByTestId('event-frequency-total')).toHaveTextContent('4');
    expect(screen.getByText(/events in the selected range/)).toBeInTheDocument();
  });
  it('renders one bar per bucket with correct counts', () => {
    const { container } = render(<EventFrequencyTrendChart events={EVENTS} defaultInterval="daily" initialRangeStartMs={RANGE_START} initialRangeEndMs={RANGE_END} />);
    const bars = container.querySelectorAll('.event-frequency-chart__bar');
    expect(bars.length).toBeGreaterThan(0);
    expect(Array.from(bars).map(b => Number(b.getAttribute('data-count'))).reduce((a,b) => a+b, 0)).toBe(4);
  });
  it('renders counts that reconcile with event list length', () => {
    const { container } = render(<EventFrequencyTrendChart events={EVENTS} defaultInterval="daily" initialRangeStartMs={RANGE_START} initialRangeEndMs={RANGE_END} />);
    const total = Array.from(container.querySelectorAll('.event-frequency-chart__bar')).map(b => Number(b.getAttribute('data-count'))).reduce((a,b) => a+b, 0);
    expect(Number(screen.getByTestId('event-frequency-total').textContent?.replace(/,/g,''))).toBe(total);
  });
  it('shows the empty state when there are no events in the range', () => {
    render(<EventFrequencyTrendChart events={makeEvents([Date.UTC(2030,0,1)])} defaultInterval="daily" initialRangeStartMs={RANGE_START} initialRangeEndMs={RANGE_END} />);
    expect(screen.getByTestId('event-frequency-total')).toHaveTextContent('0');
  });
  it('renders zero-count buckets without showing the empty state when events exist in range', () => {
    const { container } = render(<EventFrequencyTrendChart events={makeEvents([Date.UTC(2026,0,13,6,0,0)])} defaultInterval="daily" initialRangeStartMs={RANGE_START} initialRangeEndMs={RANGE_END} />);
    expect(screen.queryByText('No data')).not.toBeInTheDocument();
    expect(container.querySelectorAll('.event-frequency-chart__bar').length).toBeGreaterThan(0);
  });
  it('shows a loading skeleton when isLoading is true', () => {
    const { container } = render(<EventFrequencyTrendChart events={EVENTS} isLoading />);
    expect(container.querySelectorAll('.event-frequency-chart__skeleton-bar').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.event-frequency-chart__bar')).toHaveLength(0);
  });
  it('renders interval radio buttons for hourly / daily / weekly', () => {
    render(<EventFrequencyTrendChart events={[]} />);
    expect(screen.getByRole('radio', { name: 'Hourly' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Daily' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Weekly' })).toBeInTheDocument();
  });
  it('defaults to the daily interval', () => {
    render(<EventFrequencyTrendChart events={[]} />);
    expect(screen.getByRole('radio', { name: 'Daily' })).toBeChecked();
  });
  it('re-buckets when the interval is changed', () => {
    const { container } = render(<EventFrequencyTrendChart events={EVENTS} defaultInterval="daily" initialRangeStartMs={RANGE_START} initialRangeEndMs={RANGE_END} />);
    const dailyCount = container.querySelectorAll('.event-frequency-chart__bar').length;
    fireEvent.click(screen.getByRole('radio', { name: 'Hourly' }));
    expect(container.querySelectorAll('.event-frequency-chart__bar').length).toBeGreaterThan(dailyCount);
  });
  it('renders date-range inputs for start and end dates', () => {
    render(<EventFrequencyTrendChart events={[]} />);
    expect(screen.getByLabelText(/range start date/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/range end date/i)).toBeInTheDocument();
  });
  it('has no accessibility violations', async () => {
    const { container } = render(<EventFrequencyTrendChart events={EVENTS} defaultInterval="daily" initialRangeStartMs={RANGE_START} initialRangeEndMs={RANGE_END} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('getFrequencyTickIndices', () => {
  it('returns every index when count is within the tick limit', () => { expect(getFrequencyTickIndices(5)).toEqual([0,1,2,3,4]); });
  it('thins labels but always includes first and last', () => {
    const i = getFrequencyTickIndices(30, 8);
    expect(i.length).toBeLessThanOrEqual(9);
    expect(i[0]).toBe(0);
    expect(i[i.length-1]).toBe(29);
  });
  it('handles zero buckets', () => { expect(getFrequencyTickIndices(0)).toEqual([]); });
  it('handles a single bucket', () => { expect(getFrequencyTickIndices(1)).toEqual([0]); });
});
