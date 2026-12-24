import { memo } from 'react';
import type { DestinationConnectionStatus, DestinationProvider, NotificationDestination } from '../types/destination';
import { PROVIDER_LABELS } from '../utils/destinationValidation';

const STATUS_LABELS: Record<DestinationConnectionStatus, string> = {
  connected: 'Connected', not_configured: 'Not configured', error: 'Error', disabled: 'Disabled',
};
const STATUS_CLASS: Record<DestinationConnectionStatus, string> = {
  connected: 'destination-overview__status--connected',
  not_configured: 'destination-overview__status--not-configured',
  error: 'destination-overview__status--error',
  disabled: 'destination-overview__status--disabled',
};

function WebhookIcon() {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="destination-overview__provider-icon"><path d="M7 10a3 3 0 1 0 6 0 3 3 0 0 0-6 0Z" /><path d="M10 7V3M10 17v-4" /><path d="M7 10H3M17 10h-4" /></svg>;
}
function DiscordIcon() {
  return <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false" className="destination-overview__provider-icon"><path d="M16.1 4.07A14.9 14.9 0 0 0 12.3 3c-.17.3-.36.72-.49 1.04a13.8 13.8 0 0 0-3.62 0C8.06 3.72 7.86 3.3 7.7 3A14.9 14.9 0 0 0 3.9 4.07C1.26 7.86.5 11.55.9 15.18a15.2 15.2 0 0 0 4.57 2.3c.37-.5.7-1.03.98-1.6a9.7 9.7 0 0 1-1.54-.74c.13-.09.25-.19.37-.29a10.9 10.9 0 0 0 9.44 0c.12.1.24.2.37.29-.49.29-1 .54-1.54.74.28.57.6 1.1.98 1.6a15.2 15.2 0 0 0 4.57-2.3c.47-4.19-.8-7.84-3.1-11.11ZM7.07 12.9c-.78 0-1.42-.72-1.42-1.6 0-.88.62-1.6 1.42-1.6.8 0 1.44.72 1.42 1.6 0 .88-.62 1.6-1.42 1.6Zm5.86 0c-.78 0-1.42-.72-1.42-1.6 0-.88.62-1.6 1.42-1.6.8 0 1.44.72 1.42 1.6 0 .88-.62 1.6-1.42 1.6Z" /></svg>;
}
function EmailIcon() {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="destination-overview__provider-icon"><rect x="2" y="4" width="16" height="12" rx="2" /><path d="m2 7 8 5 8-5" /></svg>;
}
function DefaultDestinationIcon() {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="destination-overview__provider-icon"><circle cx="10" cy="10" r="8" /><path d="M10 6v4l3 3" /></svg>;
}
function ProviderIcon({ provider }: { provider: DestinationProvider }) {
  if (provider === 'webhook') return <WebhookIcon />;
  if (provider === 'discord') return <DiscordIcon />;
  if (provider === 'email') return <EmailIcon />;
  return <DefaultDestinationIcon />;
}

function DestinationRow({ destination, showScope = true }: { destination: NotificationDestination; showScope?: boolean }) {
  const label = destination.displayName?.trim() || PROVIDER_LABELS[destination.provider] || 'Destination';
  const statusLabel = STATUS_LABELS[destination.status] ?? 'Unknown';
  const statusClass = STATUS_CLASS[destination.status] ?? 'destination-overview__status--disabled';
  const rawScope: string = destination.settings?.scope ?? '';
  const scopeContracts = rawScope ? rawScope.split(',').map(s => s.trim()).filter(Boolean) : [];

  return (
    <li className="destination-overview__row" data-testid={`destination-row-${destination.id}`} data-provider={destination.provider}>
      <span className="destination-overview__icon"><ProviderIcon provider={destination.provider} /></span>
      <span className="destination-overview__info">
        <span className="destination-overview__label" data-testid={`destination-label-${destination.id}`}>{label}</span>
        <span className="destination-overview__provider-name">{PROVIDER_LABELS[destination.provider] ?? destination.provider}</span>
      </span>
      {showScope && scopeContracts.length > 0 && (
        <ul className="destination-overview__scope-list" aria-label={`Contract scope for ${label}`}>
          {scopeContracts.map(addr => <li key={addr} className="destination-overview__scope-badge" data-testid={`scope-${destination.id}-${addr}`}>{addr}</li>)}
        </ul>
      )}
      <span className={`destination-overview__status ${statusClass}`} data-testid={`destination-status-${destination.id}`} aria-label={`${label} status: ${statusLabel}`}>
        {statusLabel}
      </span>
    </li>
  );
}

function countByStatus(destinations: NotificationDestination[]): Record<DestinationConnectionStatus, number> {
  const c: Record<DestinationConnectionStatus, number> = { connected: 0, not_configured: 0, error: 0, disabled: 0 };
  for (const d of destinations) if (d.status in c) c[d.status]++;
  return c;
}

export interface DestinationOverviewPanelProps {
  destinations: NotificationDestination[];
  isLoading?: boolean;
  error?: string | null;
  title?: string;
  showScope?: boolean;
}

/**
 * Dashboard panel summarising configured notification destinations.
 * Issue #1291.
 */
export const DestinationOverviewPanel = memo(function DestinationOverviewPanel({
  destinations, isLoading = false, error = null, title = 'Notification Destinations', showScope = true,
}: DestinationOverviewPanelProps) {
  const counts = countByStatus(destinations);
  return (
    <section className="destination-overview-panel" aria-labelledby="destination-overview-heading" data-testid="destination-overview-panel">
      <header className="destination-overview-panel__header">
        <h2 id="destination-overview-heading" className="destination-overview-panel__title">{title}</h2>
        {!isLoading && !error && destinations.length > 0 && (
          <p className="destination-overview-panel__summary" aria-live="polite">
            <span className="destination-overview-panel__summary-count" data-testid="destination-count-total">{destinations.length}</span>{' '}
            {destinations.length === 1 ? 'destination' : 'destinations'}
            {counts.connected > 0 && <> &mdash; <span className="destination-overview-panel__connected-count" data-testid="destination-count-connected">{counts.connected}</span> connected</>}
            {counts.error > 0 && <>{', '}<span className="destination-overview-panel__error-count" data-testid="destination-count-error">{counts.error}</span> with errors</>}
          </p>
        )}
      </header>
      {error && <p className="destination-overview-panel__error" role="alert" data-testid="destination-overview-error">{error}</p>}
      {isLoading && (
        <ul className="destination-overview__list destination-overview__list--loading" aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => <li key={i} className="destination-overview__skeleton-row" aria-hidden="true" />)}
        </ul>
      )}
      {!isLoading && !error && destinations.length === 0 && (
        <p className="destination-overview-panel__empty" data-testid="destination-overview-empty">No notification destinations are configured.</p>
      )}
      {!isLoading && destinations.length > 0 && (
        <ul className="destination-overview__list" aria-label="Configured destinations">
          {destinations.map(d => <DestinationRow key={d.id} destination={d} showScope={showScope} />)}
import { useCallback, useEffect, useState } from 'react';
import {
  fetchNotificationDestinations,
  generateMockDestinations,
} from '../services/destinationOverviewApi';
import {
  destinationKindLabel,
  destinationStatusLabel,
  type NotificationDestination,
} from '../types/destination';

export function DestinationOverviewPanel() {
  const [destinations, setDestinations] = useState<NotificationDestination[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [usingMock, setUsingMock] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchNotificationDestinations();
      setDestinations(data.destinations ?? []);
      setUsingMock(false);
    } catch {
      setDestinations(generateMockDestinations().destinations);
      setUsingMock(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="destinations" aria-labelledby="destinations-title">
      <div className="destinations__header">
        <div>
          <h2 id="destinations-title" className="destinations__title">
            Notification Destinations
          </h2>
          <p className="destinations__subtitle">
            Configured delivery targets for monitoring activities
            {usingMock ? ' (sample data)' : ''}
          </p>
        </div>
        <button type="button" className="destinations__refresh" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {loading && !destinations && (
        <p className="destinations__loading" role="status">
          Loading destinations…
        </p>
      )}

      {destinations && destinations.length === 0 && (
        <p className="destinations__empty" role="status">
          No notification destinations are configured yet.
        </p>
      )}

      {destinations && destinations.length > 0 && (
        <ul className="destinations__list" aria-label="Configured destinations">
          {destinations.map((destination) => (
            <li key={destination.id} className="destinations__card">
              <div className="destinations__card-header">
                <span className="destinations__kind">{destinationKindLabel(destination.kind)}</span>
                <span
                  className={`destinations__status destinations__status--${destination.status}`}
                >
                  {destinationStatusLabel(destination.status)}
                </span>
              </div>
              <p className="destinations__label">{destination.label || 'Unlabeled destination'}</p>
              <p className="destinations__scope">
                {destination.contractScopes?.length
                  ? `Scope: ${destination.contractScopes.join(', ')}`
                  : 'No contract scope'}
              </p>
              {destination.detail && <p className="destinations__detail">{destination.detail}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});
}
