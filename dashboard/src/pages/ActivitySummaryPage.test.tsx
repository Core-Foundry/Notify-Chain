import { render, screen } from '@testing-library/react';
import { ActivitySummaryPage } from './ActivitySummaryPage';
import { useEventStore } from '../store/eventStore';

jest.mock('../services/eventsApi', () => ({
  fetchEvents: jest.fn().mockRejectedValue(new Error('offline')),
}));
jest.mock('../utils/eventData', () => ({
  generateMockEvents: () => [
    {
      eventId: '1',
      contractAddress: 'C1',
      eventName: 'notification_scheduled',
      ledger: 1,
      type: 'notification_scheduled',
      topic: [],
      value: '{}',
      receivedAt: Date.now(),
    },
    {
      eventId: '2',
      contractAddress: 'C2',
      eventName: 'notification_failed',
      ledger: 2,
      type: 'notification_failed',
      topic: [],
      value: '{}',
      receivedAt: Date.now(),
    },
  ],
}));

describe('ActivitySummaryPage', () => {
  beforeEach(() => {
    useEventStore.setState({ events: [], lastFetchedAt: 0, isLoading: false, error: null } as any);
  });

  it('renders summary totals for selected period', async () => {
    render(<ActivitySummaryPage />);
    expect(await screen.findByText('Activity Summary')).toBeInTheDocument();
    expect(screen.getByText('Total events')).toBeInTheDocument();
    expect(screen.getAllByText('2').length).toBeGreaterThan(0);
    expect(screen.getByText('Export summary')).toBeInTheDocument();
  });
});
