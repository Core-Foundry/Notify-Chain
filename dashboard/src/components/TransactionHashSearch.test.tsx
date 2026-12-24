import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { TransactionHashSearch } from './TransactionHashSearch';
import { useWatchlistStore } from '../store/watchlistStore';
import type { BlockchainEvent } from '../types/event';

expect.extend(toHaveNoViolations);

const HASH = 'ab'.repeat(32);
const CONTRACT = `C${'A'.repeat(55)}`;

function event(overrides: Partial<BlockchainEvent>): BlockchainEvent {
  return {
    eventId: 'e',
    contractAddress: CONTRACT,
    eventName: 'transfer',
    ledger: 1,
    type: 'contract',
    topic: [],
    value: '{}',
    receivedAt: Date.UTC(2026, 0, 1),
    ...overrides,
  };
}

const EVENTS: BlockchainEvent[] = [
  event({ eventId: 'evt-2', eventName: 'mint', txHash: HASH, ledger: 12 }),
  event({ eventId: 'evt-1', eventName: 'transfer', txHash: HASH, ledger: 11 }),
  event({ eventId: 'evt-3', txHash: 'cd'.repeat(32) }),
];

function search(value: string) {
  fireEvent.change(screen.getByLabelText('Transaction hash'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
}

beforeEach(() => {
  localStorage.clear();
  useWatchlistStore.setState({ entries: [] });
});

describe('TransactionHashSearch', () => {
  it('shows nothing but the form before a search', () => {
    render(<TransactionHashSearch events={EVENTS} />);
    expect(screen.getByRole('search')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Matching events' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('lists matching events with links to their detail view', () => {
    render(<TransactionHashSearch events={EVENTS} />);
    search(HASH.toUpperCase());

    expect(screen.getByText(/2 events from transaction/)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Matching events' });
    const links = within(list).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(['transfer', 'mint']);
    expect(links[0]).toHaveAttribute('href', '#event-detail?eventId=evt-1');
    expect(links[1]).toHaveAttribute('href', '#event-detail?eventId=evt-2');
    expect(links[0]).toHaveAccessibleName('View details for transfer (event evt-1)');
  });

  it('encodes event ids in detail links', () => {
    render(
      <TransactionHashSearch events={[event({ eventId: 'ledger:1/op 2', txHash: HASH })]} />,
    );
    search(HASH);
    expect(screen.getByRole('link', { name: /View details/ })).toHaveAttribute(
      'href',
      '#event-detail?eventId=ledger%3A1%2Fop%202',
    );
  });

  it('handles zero matches gracefully', () => {
    render(<TransactionHashSearch events={EVENTS} />);
    search('ef'.repeat(32));

    expect(screen.getByText(/No events found for transaction/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'inspect the transaction trace' })).toHaveAttribute(
      'href',
      '#transaction-trace',
    );
    expect(screen.queryByRole('list', { name: 'Matching events' })).not.toBeInTheDocument();
  });

  it('shows validation feedback for invalid hashes and hides stale results', () => {
    render(<TransactionHashSearch events={EVENTS} />);
    search(HASH);
    expect(screen.getByRole('list', { name: 'Matching events' })).toBeInTheDocument();

    search('xyz');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('"x" is not allowed');
    const input = screen.getByLabelText('Transaction hash');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toContain(alert.id);
    expect(screen.queryByRole('list', { name: 'Matching events' })).not.toBeInTheDocument();
  });

  it('reports empty and wrong-length input', () => {
    render(<TransactionHashSearch events={EVENTS} />);
    search('');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a transaction hash');
    search('abc123');
    expect(screen.getByRole('alert')).toHaveTextContent('this one has 6 (too short)');
  });

  it('runs an initial query on mount', () => {
    render(<TransactionHashSearch events={EVENTS} initialQuery={`0x${HASH}`} />);
    expect(screen.getByLabelText('Transaction hash')).toHaveValue(`0x${HASH}`);
    expect(screen.getAllByRole('link', { name: /View details/ })).toHaveLength(2);
  });

  it('flags watchlisted contracts in results', () => {
    useWatchlistStore.getState().add(CONTRACT);
    render(<TransactionHashSearch events={EVENTS} initialQuery={HASH} />);
    expect(screen.getAllByText('Watchlisted')).toHaveLength(2);
  });

  it('has no detectable accessibility violations', async () => {
    const { container } = render(<TransactionHashSearch events={EVENTS} initialQuery={HASH} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
