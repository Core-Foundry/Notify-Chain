import { render, screen, within } from '@testing-library/react';
import { ContractMetadataSummaryCards } from './ContractMetadataSummaryCards';
import type { BlockchainEvent } from '../types/event';

const ADDRESS = 'CABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';

const events: BlockchainEvent[] = [
  { eventId: '1', contractAddress: ADDRESS, eventName: 'notification_scheduled', ledger: 5, type: 'contract', topic: [], value: '', receivedAt: 1_700_000_000_000 },
  { eventId: '2', contractAddress: ADDRESS, eventName: 'notification_expired', ledger: 6, type: 'contract', topic: [], value: '', receivedAt: 1_700_000_100_000 },
];

describe('ContractMetadataSummaryCards', () => {
  it('renders identifier, metadata and activity cards', () => {
    render(
      <ContractMetadataSummaryCards
        address={ADDRESS}
        events={events}
        metadata={{ name: 'Notifier', version: '1.2.0', paused: false }}
        network="testnet"
      />,
    );
    const identifiers = screen.getByRole('article', { name: 'Identifiers' });
    expect(within(identifiers).getByRole('link', { name: /view contract on explorer/i })).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/testnet/contract/${ADDRESS}`,
    );
    const metadata = screen.getByRole('article', { name: /Metadata/ });
    expect(within(metadata).getByText('Notifier')).toBeInTheDocument();
    expect(within(metadata).getByText('Active')).toBeInTheDocument();
    expect(within(metadata).getByText(/3 of 7 available/)).toBeInTheDocument();
    const activity = screen.getByRole('article', { name: 'Activity' });
    expect(within(activity).getByText('Total events').nextSibling).toHaveTextContent('2');
  });

  it('shows explicit placeholders when metadata is absent', () => {
    render(<ContractMetadataSummaryCards address={ADDRESS} events={events} network="testnet" />);
    const metadata = screen.getByRole('article', { name: /Metadata/ });
    expect(within(metadata).getAllByText('Not available')).toHaveLength(7);
    expect(within(metadata).getByText(/0 of 7 available/)).toBeInTheDocument();
  });

  it('handles a contract with no activity and an unknown network', () => {
    render(<ContractMetadataSummaryCards address={ADDRESS} events={[]} network="devnet" />);
    expect(screen.getByText(/no activity recorded/i)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getAllByText('Not available').length).toBeGreaterThan(0);
  });
});
