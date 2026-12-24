import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { DestinationOverviewPanel } from './DestinationOverviewPanel';

const mockFetchNotificationDestinations = jest.fn();
const mockGenerateMockDestinations = jest.fn();

jest.mock('../services/destinationOverviewApi', () => ({
  fetchNotificationDestinations: (...args: unknown[]) => mockFetchNotificationDestinations(...args),
  generateMockDestinations: (...args: unknown[]) => mockGenerateMockDestinations(...args),
}));

const SAMPLE = {
  destinations: [
    {
      id: 'discord-ops',
      kind: 'discord' as const,
      label: 'Ops Alerts',
      contractScopes: ['notify-chain'],
      status: 'active' as const,
    },
    {
      id: 'webhook-ledger',
      kind: 'webhook' as const,
      label: 'Ledger Webhook',
      contractScopes: ['notify-chain', 'treasury'],
      status: 'inactive' as const,
      detail: 'https://hooks.example.com/notify',
    },
    {
      id: 'console-dev',
      kind: 'console' as const,
      label: null,
      contractScopes: [],
      status: 'unconfigured' as const,
    },
  ],
};

describe('DestinationOverviewPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGenerateMockDestinations.mockReturnValue(SAMPLE);
  });

  it('displays the configured destinations with labels, scopes and status', async () => {
    mockFetchNotificationDestinations.mockResolvedValue(SAMPLE);

    render(<DestinationOverviewPanel />);

    expect(await screen.findByText('Ops Alerts')).toBeInTheDocument();
    expect(screen.getByText('Notification Destinations')).toBeInTheDocument();
    expect(screen.getByText('Discord')).toBeInTheDocument();
    expect(screen.getByText('Webhook')).toBeInTheDocument();
    expect(screen.getByText('Scope: notify-chain, treasury')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    expect(screen.getByText('Not Configured')).toBeInTheDocument();
  });

  it('handles missing label and scope information gracefully', async () => {
    mockFetchNotificationDestinations.mockResolvedValue(SAMPLE);

    render(<DestinationOverviewPanel />);

    expect(await screen.findByText('Unlabeled destination')).toBeInTheDocument();
    expect(screen.getByText('No contract scope')).toBeInTheDocument();
  });

  it('falls back to sample data when the API fails', async () => {
    mockFetchNotificationDestinations.mockRejectedValue(new Error('offline'));

    render(<DestinationOverviewPanel />);

    expect(await screen.findByText(/sample data/i)).toBeInTheDocument();
    expect(mockGenerateMockDestinations).toHaveBeenCalled();
  });

  it('shows an empty state when no destinations are configured', async () => {
    mockFetchNotificationDestinations.mockResolvedValue({ destinations: [] });

    render(<DestinationOverviewPanel />);

    expect(
      await screen.findByText('No notification destinations are configured yet.'),
    ).toBeInTheDocument();
  });

  it('refreshes destinations on demand', async () => {
    mockFetchNotificationDestinations.mockResolvedValue(SAMPLE);

    render(<DestinationOverviewPanel />);

    await screen.findByText('Ops Alerts');
    expect(mockFetchNotificationDestinations).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /refresh/i }));

    await waitFor(() => {
      expect(mockFetchNotificationDestinations).toHaveBeenCalledTimes(2);
    });
  });
});
