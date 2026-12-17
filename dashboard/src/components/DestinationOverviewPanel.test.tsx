/**
 * Tests for DestinationOverviewPanel.  #1291.
 *
 * Coverage goals:
 *   - All supported destination types (webhook, discord, email, telegram).
 *   - Destination labels: explicit displayName and fallback to provider label.
 *   - Contract scopes (ownerId): displayed when present, omitted when absent.
 *   - Status rendering: connected → Active, not_configured, error, disabled.
 *   - Missing / partial / empty destination data: no crashes, correct fallbacks.
 *   - Empty destination list: EmptyState is shown.
 *   - Loading state: skeleton rows, no real content.
 *   - Error state: alert banner + retry button.
 *   - Summary counts for active destinations and error destinations.
 */

import { render, screen, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { DestinationOverviewPanel } from './DestinationOverviewPanel';
import type { NotificationDestination } from '../types/destination';

expect.extend(toHaveNoViolations);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeWebhook(overrides: Partial<NotificationDestination> = {}): NotificationDestination {
  return {
    id: 'dest-webhook-1',
    provider: 'webhook',
    displayName: 'Primary Webhook',
    enabled: true,
    status: 'connected',
    settings: { url: 'https://example.com/hook' },
    secrets: { signingSecret: { isSet: true, last4: 'f00d' } },
    lastError: null,
    ...overrides,
  };
}

function makeDiscord(overrides: Partial<NotificationDestination> = {}): NotificationDestination {
  return {
    id: 'dest-discord-1',
    provider: 'discord',
    displayName: 'Ops Discord',
    enabled: true,
    status: 'connected',
    settings: {},
    secrets: { webhookUrl: { isSet: true } },
    ...overrides,
  };
}

function makeEmail(overrides: Partial<NotificationDestination> = {}): NotificationDestination {
  return {
    id: 'dest-email-1',
    provider: 'email',
    displayName: 'Alert Emails',
    enabled: false,
    status: 'not_configured',
    settings: {},
    secrets: { apiKey: { isSet: false } },
    ...overrides,
  };
}

function makeTelegram(overrides: Partial<NotificationDestination> = {}): NotificationDestination {
  return {
    id: 'dest-telegram-1',
    provider: 'telegram',
    displayName: 'Team Telegram',
    enabled: true,
    status: 'disabled',
    settings: { chatId: '-1001234567890' },
    secrets: { botToken: { isSet: true } },
    ...overrides,
  };
}

function allDestinations(): NotificationDestination[] {
  return [makeWebhook(), makeDiscord(), makeEmail(), makeTelegram()];
}

function row(id: string): HTMLElement {
  return screen.getByTestId(`destination-row-${id}`);
}

// ---------------------------------------------------------------------------
// Supported destination types
// ---------------------------------------------------------------------------

describe('supported destination types', () => {
  it('renders all four provider types', () => {
    render(<DestinationOverviewPanel destinations={allDestinations()} />);

    for (const id of ['dest-webhook-1', 'dest-discord-1', 'dest-email-1', 'dest-telegram-1']) {
      expect(screen.getByTestId(`destination-row-${id}`)).toBeInTheDocument();
    }
  });

  it('shows the provider type label for each destination', () => {
    render(<DestinationOverviewPanel destinations={allDestinations()} />);

    expect(screen.getByTestId('destination-type-dest-webhook-1')).toHaveTextContent('Webhook');
    expect(screen.getByTestId('destination-type-dest-discord-1')).toHaveTextContent('Discord');
    expect(screen.getByTestId('destination-type-dest-email-1')).toHaveTextContent('Email');
    expect(screen.getByTestId('destination-type-dest-telegram-1')).toHaveTextContent('Telegram');
  });

  it('sets data-provider attribute for each row', () => {
    render(<DestinationOverviewPanel destinations={allDestinations()} />);

    expect(row('dest-webhook-1')).toHaveAttribute('data-provider', 'webhook');
    expect(row('dest-discord-1')).toHaveAttribute('data-provider', 'discord');
    expect(row('dest-email-1')).toHaveAttribute('data-provider', 'email');
    expect(row('dest-telegram-1')).toHaveAttribute('data-provider', 'telegram');
  });
});

// ---------------------------------------------------------------------------
// Destination labels
// ---------------------------------------------------------------------------

describe('destination labels', () => {
  it('shows the displayName when it is set', () => {
    render(<DestinationOverviewPanel destinations={[makeWebhook()]} />);
    expect(screen.getByTestId('destination-label-dest-webhook-1')).toHaveTextContent(
      'Primary Webhook',
    );
  });

  it('falls back to the provider label when displayName is empty', () => {
    render(
      <DestinationOverviewPanel
        destinations={[makeWebhook({ displayName: '' })]}
      />,
    );
    expect(screen.getByTestId('destination-label-dest-webhook-1')).toHaveTextContent('Webhook');
  });

  it('falls back to the provider label when displayName is whitespace only', () => {
    render(
      <DestinationOverviewPanel
        destinations={[makeDiscord({ displayName: '   ' })]}
      />,
    );
    expect(screen.getByTestId('destination-label-dest-discord-1')).toHaveTextContent('Discord');
  });

  it('renders each provider label correctly for all supported providers', () => {
    const dests = [
      makeWebhook({ id: 'w', displayName: '' }),
      makeDiscord({ id: 'd', displayName: '' }),
      makeEmail({ id: 'e', displayName: '' }),
      makeTelegram({ id: 't', displayName: '' }),
    ];
    render(<DestinationOverviewPanel destinations={dests} />);

    expect(screen.getByTestId('destination-label-w')).toHaveTextContent('Webhook');
    expect(screen.getByTestId('destination-label-d')).toHaveTextContent('Discord');
    expect(screen.getByTestId('destination-label-e')).toHaveTextContent('Email');
    expect(screen.getByTestId('destination-label-t')).toHaveTextContent('Telegram');
  });
});

// ---------------------------------------------------------------------------
// Contract scopes (ownerId)
// ---------------------------------------------------------------------------

describe('contract scopes', () => {
  it('shows the ownerId as scope when present', () => {
    render(
      <DestinationOverviewPanel
        destinations={[makeWebhook({ ownerId: 'credential:abc123' })]}
      />,
    );
    expect(screen.getByTestId('destination-scope-dest-webhook-1')).toHaveTextContent(
      'credential:abc123',
    );
  });

  it('does not render the scope element when ownerId is absent', () => {
    render(<DestinationOverviewPanel destinations={[makeWebhook({ ownerId: undefined })]} />);
    expect(screen.queryByTestId('destination-scope-dest-webhook-1')).not.toBeInTheDocument();
  });

  it('does not render the scope element when ownerId is an empty string', () => {
    render(<DestinationOverviewPanel destinations={[makeWebhook({ ownerId: '' })]} />);
    expect(screen.queryByTestId('destination-scope-dest-webhook-1')).not.toBeInTheDocument();
  });

  it('does not render the scope element when ownerId is whitespace only', () => {
    render(<DestinationOverviewPanel destinations={[makeWebhook({ ownerId: '   ' })]} />);
    expect(screen.queryByTestId('destination-scope-dest-webhook-1')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Status rendering
// ---------------------------------------------------------------------------

describe('status rendering', () => {
  it('renders "Active" for connected status', () => {
    render(<DestinationOverviewPanel destinations={[makeWebhook({ status: 'connected' })]} />);
    const statusEl = screen.getByTestId('destination-status-dest-webhook-1');
    expect(statusEl).toHaveTextContent('Active');
    expect(statusEl).toHaveClass('destination-overview__status--active');
  });

  it('renders "Not configured" for not_configured status', () => {
    render(
      <DestinationOverviewPanel destinations={[makeEmail({ status: 'not_configured' })]} />,
    );
    const statusEl = screen.getByTestId('destination-status-dest-email-1');
    expect(statusEl).toHaveTextContent('Not configured');
    expect(statusEl).toHaveClass('destination-overview__status--inactive');
  });

  it('renders "Error" for error status', () => {
    render(
      <DestinationOverviewPanel destinations={[makeDiscord({ status: 'error' })]} />,
    );
    const statusEl = screen.getByTestId('destination-status-dest-discord-1');
    expect(statusEl).toHaveTextContent('Error');
    expect(statusEl).toHaveClass('destination-overview__status--error');
  });

  it('renders "Disabled" for disabled status', () => {
    render(
      <DestinationOverviewPanel destinations={[makeTelegram({ status: 'disabled' })]} />,
    );
    const statusEl = screen.getByTestId('destination-status-dest-telegram-1');
    expect(statusEl).toHaveTextContent('Disabled');
    expect(statusEl).toHaveClass('destination-overview__status--disabled');
  });

  it('shows the lastError when present', () => {
    render(
      <DestinationOverviewPanel
        destinations={[
          makeDiscord({ status: 'error', lastError: 'Discord rejected the webhook (HTTP 401).' }),
        ]}
      />,
    );
    const errorEl = screen.getByTestId('destination-error-dest-discord-1');
    expect(errorEl).toHaveTextContent('Discord rejected the webhook (HTTP 401).');
  });

  it('does not render an error element when lastError is null', () => {
    render(<DestinationOverviewPanel destinations={[makeWebhook({ lastError: null })]} />);
    expect(screen.queryByTestId('destination-error-dest-webhook-1')).not.toBeInTheDocument();
  });

  it('does not render an error element when lastError is absent', () => {
    const { lastError: _, ...noError } = makeWebhook();
    render(<DestinationOverviewPanel destinations={[noError as NotificationDestination]} />);
    expect(screen.queryByTestId('destination-error-dest-webhook-1')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Summary counts
// ---------------------------------------------------------------------------

describe('summary counts', () => {
  it('shows the correct total, active, and error counts', () => {
    const dests = [
      makeWebhook({ status: 'connected' }),
      makeDiscord({ status: 'connected' }),
      makeEmail({ status: 'error' }),
      makeTelegram({ status: 'not_configured' }),
    ];
    render(<DestinationOverviewPanel destinations={dests} />);

    expect(screen.getByTestId('summary-total')).toHaveTextContent('4');
    expect(screen.getByTestId('summary-active')).toHaveTextContent('2');
    expect(screen.getByTestId('summary-errors')).toHaveTextContent('1');
  });

  it('omits the errors row when there are no error destinations', () => {
    render(
      <DestinationOverviewPanel
        destinations={[makeWebhook({ status: 'connected' })]}
      />,
    );

    expect(screen.queryByTestId('summary-errors')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Empty destination list
// ---------------------------------------------------------------------------

describe('empty destination list', () => {
  it('shows the EmptyState when destinations is an empty array', () => {
    render(<DestinationOverviewPanel destinations={[]} />);
    expect(screen.getByText('No destinations configured')).toBeInTheDocument();
  });

  it('does not render any destination rows when empty', () => {
    render(<DestinationOverviewPanel destinations={[]} />);
    expect(screen.queryAllByTestId(/^destination-row-/)).toHaveLength(0);
  });

  it('does not show summary counts when empty', () => {
    render(<DestinationOverviewPanel destinations={[]} />);
    expect(screen.queryByTestId('summary-total')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Loading state
// ---------------------------------------------------------------------------

describe('loading state', () => {
  it('renders skeleton rows when isLoading is true', () => {
    const { container } = render(<DestinationOverviewPanel isLoading />);
    expect(
      container.querySelectorAll('.destination-overview__row--skeleton').length,
    ).toBeGreaterThan(0);
  });

  it('does not render destination rows while loading', () => {
    render(
      <DestinationOverviewPanel
        destinations={allDestinations()}
        isLoading
      />,
    );
    expect(screen.queryAllByTestId(/^destination-row-(?!.*skeleton)/)).toHaveLength(0);
  });

  it('does not show the EmptyState while loading', () => {
    render(<DestinationOverviewPanel destinations={[]} isLoading />);
    expect(screen.queryByText('No destinations configured')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Error state
// ---------------------------------------------------------------------------

describe('error state', () => {
  it('shows the error alert with the provided message', () => {
    render(
      <DestinationOverviewPanel error="Failed to load destinations." />,
    );
    const alert = screen.getByTestId('destination-overview-error');
    expect(alert).toHaveTextContent('Failed to load destinations.');
  });

  it('renders the Retry button when onRetry is provided', () => {
    const onRetry = jest.fn();
    render(
      <DestinationOverviewPanel
        error="Network error."
        onRetry={onRetry}
      />,
    );
    const btn = screen.getByRole('button', { name: 'Retry' });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('does not render a Retry button when onRetry is absent', () => {
    render(<DestinationOverviewPanel error="Network error." />);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Missing / partial destination data (no crashes)
// ---------------------------------------------------------------------------

describe('missing / partial destination data', () => {
  it('does not crash when settings is an empty object', () => {
    const dest = makeWebhook({ settings: {} });
    expect(() => render(<DestinationOverviewPanel destinations={[dest]} />)).not.toThrow();
    expect(screen.getByTestId('destination-row-dest-webhook-1')).toBeInTheDocument();
  });

  it('does not crash when secrets is an empty object', () => {
    const dest = makeWebhook({ secrets: {} });
    expect(() => render(<DestinationOverviewPanel destinations={[dest]} />)).not.toThrow();
  });

  it('does not crash when createdAt/updatedAt/lastTestedAt are absent', () => {
    const dest = makeWebhook();
    // Remove optional fields
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (dest as any).createdAt;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (dest as any).updatedAt;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (dest as any).lastTestedAt;
    expect(() => render(<DestinationOverviewPanel destinations={[dest]} />)).not.toThrow();
  });

  it('renders correctly when destinations prop is undefined (loading/uninitialized)', () => {
    // No destinations passed, no isLoading — component should render gracefully
    expect(() =>
      render(<DestinationOverviewPanel destinations={undefined} />),
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Accessibility
// ---------------------------------------------------------------------------

describe('accessibility', () => {
  it('has no violations with a full destination list', async () => {
    const { container } = render(<DestinationOverviewPanel destinations={allDestinations()} />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('has no violations with an empty list', async () => {
    const { container } = render(<DestinationOverviewPanel destinations={[]} />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('has no violations in loading state', async () => {
    const { container } = render(<DestinationOverviewPanel isLoading />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('has no violations in error state', async () => {
    const { container } = render(
      <DestinationOverviewPanel error="Something went wrong." onRetry={jest.fn()} />,
    );
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
