import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { DashboardActivityTimeline } from './DashboardActivityTimeline';
import type { BlockchainEvent } from '../types/event';

const EVENTS: BlockchainEvent[] = [
  {
    eventId: 'evt-later',
    contractAddress: 'GCONTRACT',
    eventName: 'NotificationFailed',
    ledger: 12,
    type: 'notification',
    topic: [],
    value: '{}',
    txHash: 'tx-later',
    receivedAt: 2_000,
  },
  {
    eventId: 'evt-earlier',
    contractAddress: 'GCONTRACT',
    eventName: 'NotificationScheduled',
    ledger: 11,
    type: 'notification',
    topic: [],
    value: '{}',
    txHash: 'tx-earlier',
    receivedAt: 1_000,
    notificationStatus: 'active',
  },
];

describe('DashboardActivityTimeline', () => {
  const props = {
    events: EVENTS,
    isLoading: false,
    error: null,
    onRetry: jest.fn(),
    onSelectEvent: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders events in chronological order with accurate statuses and event links', () => {
    render(<DashboardActivityTimeline {...props} />);

    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'NotificationScheduled',
      'NotificationFailed',
    ]);
    expect(links[0]).toHaveAttribute('href', expect.stringContaining('eventId=evt-earlier'));
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();

    fireEvent.click(links[0]);
    expect(props.onSelectEvent).toHaveBeenCalledWith(EVENTS[1]);
  });

  it('shows a loading skeleton and a useful empty state', () => {
    const { rerender } = render(<DashboardActivityTimeline {...props} events={[]} isLoading />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');

    rerender(<DashboardActivityTimeline {...props} events={[]} />);
    expect(screen.getByText('No activity yet')).toBeInTheDocument();
  });

  it('offers retry actions when activity data is unavailable', () => {
    render(<DashboardActivityTimeline {...props} events={[]} error="service unavailable" />);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry timeline' }));
    expect(props.onRetry).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Activity data is unavailable/)).toBeInTheDocument();
  });
});

// Issue #1296: grouping the event feed by ledger sequence.
expect.extend(toHaveNoViolations);

describe('DashboardActivityTimeline ledger grouping', () => {
  const SAME_LEDGER: BlockchainEvent = {
    ...EVENTS[0],
    eventId: 'evt-same-ledger',
    eventName: 'NotificationDelivered',
    txHash: 'tx-same',
    receivedAt: 3_000,
  };
  const FEED = [...EVENTS, SAME_LEDGER];
  const props = {
    events: FEED,
    isLoading: false,
    error: null,
    onRetry: jest.fn(),
    onSelectEvent: jest.fn(),
  };

  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
  });

  afterAll(() => localStorage.clear());

  it('starts in the flat view with a toggle for grouping', () => {
    render(<DashboardActivityTimeline {...props} />);

    const toggle = screen.getByRole('group', { name: 'Activity feed view' });
    expect(within(toggle).getByRole('button', { name: 'Flat list' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('list', { name: 'Dashboard activity' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /grouped by ledger/ })).toBeNull();
  });

  it('groups events by ledger sequence and shows each group count', () => {
    render(<DashboardActivityTimeline {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Group by ledger' }));

    const headers = screen.getAllByRole('button', { expanded: true });
    expect(headers.map((header) => header.textContent)).toEqual([
      'Ledger 111 event',
      'Ledger 122 events',
    ]);

    const ledger12 = screen.getByRole('list', { name: 'Ledger 12: 2 events' });
    const groupedLinks = within(ledger12).getAllByRole('link');
    expect(groupedLinks.map((link) => link.textContent)).toEqual([
      'NotificationFailed',
      'NotificationDelivered',
    ]);
    expect(screen.getByRole('list', { name: 'Ledger 11: 1 event' })).toBeInTheDocument();
  });

  it('keeps individual event records inspectable inside groups', () => {
    render(<DashboardActivityTimeline {...props} initialView="ledger" />);

    const ledger12 = screen.getByRole('list', { name: 'Ledger 12: 2 events' });
    const link = within(ledger12).getByRole('link', { name: 'NotificationDelivered' });
    expect(link).toHaveAttribute('href', expect.stringContaining('eventId=evt-same-ledger'));
    expect(within(ledger12).getByText(/Transaction tx-same/)).toBeInTheDocument();

    fireEvent.click(link);
    expect(props.onSelectEvent).toHaveBeenCalledWith(SAME_LEDGER);
  });

  it('collapses and expands a ledger group', () => {
    render(<DashboardActivityTimeline {...props} initialView="ledger" />);

    const header = screen.getByRole('button', { name: 'Ledger 12, 2 events' });
    const list = screen.getByRole('list', { name: 'Ledger 12: 2 events' });
    expect(header).toHaveAttribute('aria-controls', list.id);

    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(list).not.toBeVisible();

    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(list).toBeVisible();
  });

  it('switches back to the flat view and remembers the last choice', () => {
    const { unmount } = render(<DashboardActivityTimeline {...props} />);

    fireEvent.click(screen.getByRole('button', { name: 'Group by ledger' }));
    expect(screen.getByRole('button', { name: 'Group by ledger' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    unmount();

    const { unmount: unmountGrouped } = render(<DashboardActivityTimeline {...props} />);
    expect(screen.getByRole('list', { name: /grouped by ledger/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Flat list' }));
    expect(screen.queryByRole('list', { name: /grouped by ledger/ })).toBeNull();
    const flatList = screen.getByRole('list', { name: 'Dashboard activity' });
    expect(within(flatList).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'NotificationScheduled',
      'NotificationFailed',
      'NotificationDelivered',
    ]);
    unmountGrouped();
  });

  it('hides the view toggle when there is nothing to group', () => {
    render(<DashboardActivityTimeline {...props} events={[]} />);
    expect(screen.queryByRole('group', { name: 'Activity feed view' })).toBeNull();
  });

  it('has no detectable accessibility violations in the grouped view', async () => {
    const { container } = render(<DashboardActivityTimeline {...props} initialView="ledger" />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
