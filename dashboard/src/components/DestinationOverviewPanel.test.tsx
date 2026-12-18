import { render, screen, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { DestinationOverviewPanel } from './DestinationOverviewPanel';
import type { NotificationDestination } from '../types/destination';

expect.extend(toHaveNoViolations);

function makeDestination(overrides: Partial<NotificationDestination> = {}): NotificationDestination {
  return { id:'dest-1', provider:'webhook', displayName:'Primary webhook', enabled:true, status:'connected', settings:{}, secrets:{}, lastError:null, lastTestedAt:null, ...overrides };
}

function makeDestinations(): NotificationDestination[] {
  return [
    makeDestination({ id:'webhook-1', provider:'webhook', displayName:'Primary webhook', status:'connected', settings:{ scope:'CONTRACT_A, CONTRACT_B' } }),
    makeDestination({ id:'discord-1', provider:'discord', displayName:'Ops Discord', status:'error', settings:{} }),
    makeDestination({ id:'email-1', provider:'email', displayName:'', enabled:false, status:'not_configured', settings:{} }),
  ];
}

describe('DestinationOverviewPanel', () => {
  it('renders a row for each destination', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('destination-row-webhook-1')).toBeInTheDocument();
    expect(screen.getByTestId('destination-row-discord-1')).toBeInTheDocument();
    expect(screen.getByTestId('destination-row-email-1')).toBeInTheDocument();
  });
  it('shows the destination display name as the label', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('destination-label-webhook-1')).toHaveTextContent('Primary webhook');
    expect(screen.getByTestId('destination-label-discord-1')).toHaveTextContent('Ops Discord');
  });
  it('falls back to the provider label when displayName is empty', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('destination-label-email-1')).toHaveTextContent('Email');
  });
  it('shows a correct status indicator for each destination', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('destination-status-webhook-1')).toHaveTextContent('Connected');
    expect(screen.getByTestId('destination-status-discord-1')).toHaveTextContent('Error');
    expect(screen.getByTestId('destination-status-email-1')).toHaveTextContent('Not configured');
  });
  it('applies a CSS modifier class matching the status', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('destination-status-webhook-1')).toHaveClass('destination-overview__status--connected');
    expect(screen.getByTestId('destination-status-discord-1')).toHaveClass('destination-overview__status--error');
  });
  it('renders contract scope badges for destinations that have scope set', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('scope-webhook-1-CONTRACT_A')).toBeInTheDocument();
    expect(screen.getByTestId('scope-webhook-1-CONTRACT_B')).toBeInTheDocument();
  });
  it('renders no scope badges when settings.scope is absent', () => {
    const { container } = render(<DestinationOverviewPanel destinations={[makeDestination({ id:'disc', provider:'discord', settings:{} })]} />);
    expect(container.querySelectorAll('.destination-overview__scope-badge')).toHaveLength(0);
  });
  it('suppresses scope badges when showScope is false', () => {
    const { container } = render(<DestinationOverviewPanel destinations={[makeDestination({ id:'w1', settings:{ scope:'CONTRACT_X' } })]} showScope={false} />);
    expect(container.querySelectorAll('.destination-overview__scope-badge')).toHaveLength(0);
  });
  it('shows the total destination count in the summary line', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('destination-count-total')).toHaveTextContent('3');
  });
  it('shows the number of connected destinations', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('destination-count-connected')).toHaveTextContent('1');
  });
  it('shows the number of destinations with errors', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(screen.getByTestId('destination-count-error')).toHaveTextContent('1');
  });
  it('shows an empty state when the list is empty', () => {
    render(<DestinationOverviewPanel destinations={[]} />);
    expect(screen.getByTestId('destination-overview-empty')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
  it('shows a loading skeleton when isLoading is true', () => {
    const { container } = render(<DestinationOverviewPanel destinations={[]} isLoading />);
    expect(container.querySelectorAll('.destination-overview__skeleton-row').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('destination-overview-empty')).not.toBeInTheDocument();
  });
  it('shows an error banner when error is set', () => {
    render(<DestinationOverviewPanel destinations={[]} error="Failed to load destinations" />);
    expect(screen.getByTestId('destination-overview-error')).toHaveTextContent('Failed to load destinations');
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
  it('renders a custom panel title', () => {
    render(<DestinationOverviewPanel destinations={[]} title="Delivery Channels" />);
    expect(screen.getByRole('heading', { name: 'Delivery Channels' })).toBeInTheDocument();
  });
  it('renders provider type alongside the label', () => {
    render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(within(screen.getByTestId('destination-row-webhook-1')).getByText('Webhook')).toBeInTheDocument();
  });
  it('handles a destination with an unknown/unrecognised status gracefully', () => {
    // @ts-expect-error intentionally invalid status
    render(<DestinationOverviewPanel destinations={[makeDestination({ id:'x', status:'unknown_status', displayName:'Mystery' })]} />);
    expect(screen.getByTestId('destination-status-x')).toBeInTheDocument();
  });
  it('handles a destination with settings.scope being an empty string', () => {
    const { container } = render(<DestinationOverviewPanel destinations={[makeDestination({ id:'d', settings:{ scope:'' } })]} />);
    expect(container.querySelectorAll('.destination-overview__scope-badge')).toHaveLength(0);
  });
  it('has no accessibility violations', async () => {
    const { container } = render(<DestinationOverviewPanel destinations={makeDestinations()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('DestinationOverviewPanel -- provider support', () => {
  it('renders a discord destination correctly', () => {
    render(<DestinationOverviewPanel destinations={[makeDestination({ id:'discord-2', provider:'discord', displayName:'Team Discord', status:'connected' })]} />);
    expect(screen.getByTestId('destination-row-discord-2')).toHaveAttribute('data-provider', 'discord');
  });
  it('renders an email destination correctly', () => {
    render(<DestinationOverviewPanel destinations={[makeDestination({ id:'email-2', provider:'email', displayName:'Alerts email', status:'connected' })]} />);
    expect(screen.getByTestId('destination-row-email-2')).toHaveAttribute('data-provider', 'email');
  });
  it('renders a telegram destination using the default icon', () => {
    render(<DestinationOverviewPanel destinations={[makeDestination({ id:'tg-1', provider:'telegram', displayName:'Ops Telegram', status:'connected' })]} />);
    expect(screen.getByTestId('destination-row-tg-1')).toBeInTheDocument();
  });
});
