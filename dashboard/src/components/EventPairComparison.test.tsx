import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { EventPairComparison, PAYLOAD_ROW_LIMIT } from './EventPairComparison';
import { useWatchlistStore } from '../store/watchlistStore';
import type { BlockchainEvent } from '../types/event';

expect.extend(toHaveNoViolations);

function event(overrides: Partial<BlockchainEvent>): BlockchainEvent {
  return {
    eventId: 'evt',
    contractAddress: 'CTEST',
    eventName: 'transfer',
    ledger: 100,
    type: 'contract',
    topic: ['transfer'],
    value: '{}',
    receivedAt: Date.UTC(2026, 0, 1),
    ...overrides,
  };
}

const A = event({
  eventId: 'evt-a',
  value: JSON.stringify({ amount: 10, memo: 'hello', to: { address: 'G1' } }),
});
const B = event({
  eventId: 'evt-b',
  ledger: 101,
  receivedAt: Date.UTC(2026, 0, 2),
  value: JSON.stringify({ amount: 12, fee: 1, to: { address: 'G1' } }),
});
const EVENTS = [A, B];

function row(container: HTMLElement, path: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`tr[data-path='${path}']`);
  if (!element) throw new Error(`No row for ${path}`);
  return element;
}

beforeEach(() => {
  localStorage.clear();
  useWatchlistStore.setState({ entries: [] });
});

describe('EventPairComparison', () => {
  it('prompts for a selection until both events are chosen', () => {
    render(<EventPairComparison events={EVENTS} />);
    expect(screen.getByText(/Choose an event for both A and B/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Event A'), { target: { value: 'evt-a' } });
    expect(screen.getByText(/Choose an event for both A and B/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('explains when there are not enough events to compare', () => {
    render(<EventPairComparison events={[A]} />);
    expect(
      screen.getByText('At least two events are needed for a comparison.'),
    ).toBeInTheDocument();
  });

  it('compares two selected events side by side with highlighted differences', () => {
    const { container } = render(<EventPairComparison events={EVENTS} />);
    fireEvent.change(screen.getByLabelText('Event A'), { target: { value: 'evt-a' } });
    fireEvent.change(screen.getByLabelText('Event B'), { target: { value: 'evt-b' } });

    expect(screen.getAllByRole('table')).toHaveLength(2);

    expect(row(container, 'Ledger')).toHaveAttribute('data-kind', 'changed');
    expect(row(container, 'Ledger')).toHaveClass('event-pair__row--changed');
    expect(row(container, 'Contract')).toHaveAttribute('data-kind', 'unchanged');

    const amount = row(container, 'amount');
    expect(amount).toHaveAttribute('data-kind', 'changed');
    expect(amount).toHaveTextContent('10');
    expect(amount).toHaveTextContent('12');
    expect(amount).toHaveTextContent('Changed');

    expect(row(container, 'memo')).toHaveAttribute('data-kind', 'removed');
    expect(row(container, 'memo')).toHaveTextContent('Only in A');
    expect(row(container, 'memo')).toHaveTextContent('(absent)');
    expect(row(container, 'fee')).toHaveAttribute('data-kind', 'added');
    expect(row(container, 'fee')).toHaveTextContent('Only in B');
    expect(row(container, 'to.address')).toHaveAttribute('data-kind', 'unchanged');

    // Event ID, Ledger, Received at, amount changed; memo removed; fee added.
    expect(screen.getByText(/4 changed · 1 only in A · 1 only in B/)).toBeInTheDocument();
  });

  it('renders both raw payloads pretty-printed with detail links', () => {
    render(<EventPairComparison events={EVENTS} initialLeftId="evt-a" initialRightId="evt-b" />);
    const pretty = JSON.stringify(JSON.parse(A.value), null, 2);
    expect(screen.getByTestId('payload-a').textContent).toBe(pretty);
    expect(screen.getByTestId('payload-b').textContent).toContain('"fee": 1');
    const links = screen.getAllByRole('link', { name: 'transfer' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#event-detail?eventId=evt-a',
      '#event-detail?eventId=evt-b',
    ]);
  });

  it('filters to differences only', () => {
    const { container } = render(
      <EventPairComparison events={EVENTS} initialLeftId="evt-a" initialRightId="evt-b" />,
    );
    fireEvent.click(screen.getByLabelText('Show differences only'));
    expect(container.querySelector("tr[data-path='Contract']")).toBeNull();
    expect(container.querySelector("tr[data-path='to.address']")).toBeNull();
    expect(row(container, 'amount')).toBeInTheDocument();
  });

  it('swaps A and B', () => {
    const { container } = render(
      <EventPairComparison events={EVENTS} initialLeftId="evt-a" initialRightId="evt-b" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Swap events A and B' }));
    expect(screen.getByLabelText('Event A')).toHaveValue('evt-b');
    expect(row(container, 'memo')).toHaveAttribute('data-kind', 'added');
    expect(row(container, 'fee')).toHaveAttribute('data-kind', 'removed');
  });

  it('notes when the same event is selected twice', () => {
    render(<EventPairComparison events={EVENTS} initialLeftId="evt-a" initialRightId="evt-a" />);
    expect(screen.getByRole('status')).toHaveTextContent('same event is selected on both sides');
    expect(screen.getByText(/0 changed · 0 only in A · 0 only in B/)).toBeInTheDocument();
  });

  it('compares non-JSON payloads as text', () => {
    const { container } = render(
      <EventPairComparison
        events={[event({ eventId: 'x', value: 'raw' }), event({ eventId: 'y', value: 'other' })]}
        initialLeftId="x"
        initialRightId="y"
      />,
    );
    expect(screen.getByText(/compared as text/)).toBeInTheDocument();
    expect(row(container, '(payload)')).toHaveAttribute('data-kind', 'changed');
  });

  it('keeps large payloads readable: capped rows, scrollable panes, wrap/collapse toggles', () => {
    const total = PAYLOAD_ROW_LIMIT + 50;
    const payload = (offset: number) =>
      JSON.stringify(
        Object.fromEntries(Array.from({ length: total }, (_, i) => [`k${i}`, i + offset])),
      );
    const { container } = render(
      <EventPairComparison
        events={[
          event({ eventId: 'big-a', value: payload(0) }),
          event({ eventId: 'big-b', value: payload(1) }),
        ]}
        initialLeftId="big-a"
        initialRightId="big-b"
      />,
    );

    expect(container.querySelectorAll("tr[data-path^='k']")).toHaveLength(PAYLOAD_ROW_LIMIT);
    fireEvent.click(screen.getByRole('button', { name: `Show all ${total} payload fields` }));
    expect(container.querySelectorAll("tr[data-path^='k']")).toHaveLength(total);
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();

    const pane = screen.getByTestId('payload-a');
    expect(pane).toHaveAttribute('tabindex', '0'); // keyboard-scrollable
    expect(pane).toHaveClass('event-pair__payload--wrap');
    fireEvent.click(screen.getByLabelText('Wrap long lines'));
    expect(pane).not.toHaveClass('event-pair__payload--wrap');

    const toggle = screen.getByRole('button', { name: 'Hide raw payloads' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.queryByTestId('payload-a')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show raw payloads' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('marks watchlisted contracts', () => {
    useWatchlistStore.getState().add('CTEST');
    render(<EventPairComparison events={EVENTS} initialLeftId="evt-a" initialRightId="evt-b" />);
    expect(screen.getAllByText('Watchlisted')).toHaveLength(2);
  });

  it('has no detectable accessibility violations', async () => {
    const { container } = render(
      <EventPairComparison events={EVENTS} initialLeftId="evt-a" initialRightId="evt-b" />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
