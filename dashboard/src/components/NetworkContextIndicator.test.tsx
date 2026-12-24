import { act, render, screen } from '@testing-library/react';
import { NetworkContextIndicator } from './NetworkContextIndicator';
import { announceNetworkChange } from '../utils/networkContext';

describe('NetworkContextIndicator', () => {
  it('shows Testnet with its explorer link', () => {
    render(<NetworkContextIndicator network="testnet" />);
    expect(screen.getByRole('status')).toHaveTextContent('Testnet');
    const link = screen.getByRole('link', { name: /open testnet explorer/i });
    expect(link).toHaveAttribute('href', 'https://stellar.expert/explorer/testnet');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows Mainnet with the public explorer', () => {
    render(<NetworkContextIndicator network="mainnet" />);
    expect(screen.getByRole('link', { name: /open mainnet explorer/i })).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/public',
    );
  });

  it('labels an unrecognised network explicitly and offers no explorer link', () => {
    render(<NetworkContextIndicator network="devnet-42" />);
    expect(screen.getByRole('status')).toHaveTextContent('Unknown network');
    expect(screen.getByRole('status')).toHaveTextContent('devnet-42');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('updates when the active network changes', () => {
    render(<NetworkContextIndicator network="testnet" />);
    act(() => announceNetworkChange('mainnet'));
    expect(screen.getByRole('status')).toHaveTextContent('Mainnet');
    act(() => announceNetworkChange(null));
    expect(screen.getByRole('status')).toHaveTextContent('Unknown network');
  });
});
