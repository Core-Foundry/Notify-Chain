import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { WatchlistPanel } from './WatchlistPanel';
import { WatchlistBadge, WatchlistToggleButton } from './WatchlistControls';
import { loadWatchlist, useWatchlistStore } from '../store/watchlistStore';
import type { BlockchainEvent } from '../types/event';

expect.extend(toHaveNoViolations);

const CONTRACT_A = `C${'A'.repeat(55)}`;
const CONTRACT_B = `C${'B'.repeat(55)}`;

function makeEvent(overrides: Partial<BlockchainEvent> = {}): BlockchainEvent {
  return {
    eventId: 'evt-1',
    contractAddress: CONTRACT_A,
    eventName: 'notification_scheduled',
    ledger: 100,
    type: 'contract',
    topic: [],
    value: '{}',
    receivedAt: Date.UTC(2026, 0, 1),
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  useWatchlistStore.setState({ entries: [] });
});

function addViaForm(value: string) {
  fireEvent.change(screen.getByLabelText('Contract address'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }));
}

describe('WatchlistPanel', () => {
  it('shows empty-state guidance when no contracts are watchlisted', () => {
    render(<WatchlistPanel events={[]} />);
    expect(screen.getByText('Your watchlist is empty')).toBeInTheDocument();
    expect(screen.getByText(/paste a contract address above/)).toBeInTheDocument();
    expect(screen.getByText('0 contracts')).toBeInTheDocument();
  });

  it('adds a contract by address and persists it', () => {
    render(<WatchlistPanel events={[]} />);
    addViaForm(CONTRACT_A);

    const list = screen.getByRole('list', { name: 'Watchlisted contracts' });
    expect(within(list).getByText(CONTRACT_A)).toBeInTheDocument();
    expect(screen.queryByText('Your watchlist is empty')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Contract address')).toHaveValue('');
    expect(loadWatchlist().map((entry) => entry.address)).toEqual([CONTRACT_A]);
  });

  it('shows validation feedback for invalid input', () => {
    render(<WatchlistPanel events={[]} />);
    addViaForm('CABC');

    expect(screen.getByRole('alert')).toHaveTextContent(/56 characters long/);
    expect(screen.getByLabelText('Contract address')).toHaveAttribute('aria-invalid', 'true');
    expect(useWatchlistStore.getState().entries).toEqual([]);
  });

  it('reports duplicates', () => {
    useWatchlistStore.getState().add(CONTRACT_A);
    render(<WatchlistPanel events={[]} />);
    addViaForm(CONTRACT_A);
    expect(screen.getByRole('alert')).toHaveTextContent('already on your watchlist');
  });

  it('accepts contracts seen in events even when they are not StrKeys', () => {
    render(<WatchlistPanel events={[makeEvent({ contractAddress: 'CDEMO123' })]} />);
    addViaForm('CDEMO123');
    expect(useWatchlistStore.getState().entries.map((entry) => entry.address)).toEqual([
      'CDEMO123',
    ]);
  });

  it('removes a contract and returns to the empty state', () => {
    useWatchlistStore.getState().add(CONTRACT_A);
    render(<WatchlistPanel events={[]} />);

    fireEvent.click(screen.getByRole('button', { name: `Remove ${CONTRACT_A} from watchlist` }));

    expect(screen.getByText('Your watchlist is empty')).toBeInTheDocument();
    expect(loadWatchlist()).toEqual([]);
  });

  it('summarizes activity for watched contracts and suggests unwatched ones', () => {
    useWatchlistStore.getState().add(CONTRACT_A);
    render(
      <WatchlistPanel
        events={[
          makeEvent({ eventId: '1' }),
          makeEvent({ eventId: '2' }),
          makeEvent({ eventId: '3', contractAddress: CONTRACT_B }),
        ]}
      />,
    );

    const item = screen.getByRole('list', { name: 'Watchlisted contracts' });
    expect(within(item).getByText(/^2 events/)).toBeInTheDocument();

    const suggestions = screen.getByRole('list', { name: 'Contracts in recent events' });
    expect(within(suggestions).getByText(CONTRACT_B)).toBeInTheDocument();
    expect(within(suggestions).queryByText(CONTRACT_A)).not.toBeInTheDocument();

    fireEvent.click(
      within(suggestions).getByRole('button', { name: /Add CBBBBB…BBBB to watchlist/ }),
    );
    expect(useWatchlistStore.getState().entries.map((entry) => entry.address)).toEqual([
      CONTRACT_A,
      CONTRACT_B,
    ]);
  });

  it('has no detectable accessibility violations', async () => {
    useWatchlistStore.getState().add(CONTRACT_A);
    const { container } = render(<WatchlistPanel events={[makeEvent()]} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('WatchlistBadge / WatchlistToggleButton', () => {
  it('marks only watchlisted contracts and updates live', () => {
    render(
      <>
        <div data-testid="a">
          <WatchlistBadge address={CONTRACT_A} />
        </div>
        <WatchlistToggleButton address={CONTRACT_A} />
      </>,
    );

    expect(screen.getByTestId('a')).toBeEmptyDOMElement();
    const toggle = screen.getByRole('button', { name: /Add CAAAAA…AAAA to watchlist/ });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggle);

    expect(screen.getByTestId('a')).toHaveTextContent('Watchlisted');
    const remove = screen.getByRole('button', { name: /Remove CAAAAA…AAAA from watchlist/ });
    expect(remove).toHaveAttribute('aria-pressed', 'true');

    act(() => useWatchlistStore.getState().remove(CONTRACT_A));
    expect(screen.getByTestId('a')).toBeEmptyDOMElement();
  });

  it('compact toggle renders an icon-only button with an accessible name', () => {
    render(<WatchlistToggleButton address={CONTRACT_B} compact />);
    const button = screen.getByRole('button', { name: /Add CBBBBB…BBBB to watchlist/ });
    expect(button).not.toHaveTextContent('Watch');
  });
});
