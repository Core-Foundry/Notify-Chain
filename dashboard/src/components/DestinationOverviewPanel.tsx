/**
 * DestinationOverviewPanel — read-only dashboard overview of configured
 * notification destinations.  Issue #1291.
 *
 * Shows each destination's provider type, label, contract scope (ownerId),
 * and connection status.  Handles:
 *   - Empty destination lists with an EmptyState.
 *   - Missing optional fields (label, scope) with safe fallbacks.
 *   - All four DestinationConnectionStatus values: connected, not_configured,
 *     error, disabled.
 *   - Loading state with a skeleton.
 *   - Fetch errors with an inline alert and retry button.
 *
 * This panel is intentionally presentational (read-only).  For full CRUD see
 * NotificationDestinationsPage.
 */

import { memo } from 'react';
import { EmptyState } from './EmptyState';
import { PROVIDER_LABELS } from '../utils/destinationValidation';
import type {
  DestinationConnectionStatus,
  DestinationProvider,
  NotificationDestination,
} from '../types/destination';

// ---------------------------------------------------------------------------
// Status presentation
// ---------------------------------------------------------------------------

const STATUS_LABELS: Record<DestinationConnectionStatus, string> = {
  connected: 'Active',
  not_configured: 'Not configured',
  error: 'Error',
  disabled: 'Disabled',
};

const STATUS_CLASS: Record<DestinationConnectionStatus, string> = {
  connected: 'destination-overview__status--active',
  not_configured: 'destination-overview__status--inactive',
  error: 'destination-overview__status--error',
  disabled: 'destination-overview__status--disabled',
};

// ---------------------------------------------------------------------------
// Provider icon (emoji; keep accessible with aria-hidden)
// ---------------------------------------------------------------------------

const PROVIDER_ICON: Record<DestinationProvider, string> = {
  webhook: '🔗',
  discord: '💬',
  email: '✉️',
  telegram: '✈️',
};

// ---------------------------------------------------------------------------
// Destination row
// ---------------------------------------------------------------------------

interface DestinationRowProps {
  destination: NotificationDestination;
}

const DestinationRow = memo(function DestinationRow({ destination }: DestinationRowProps) {
  const label = destination.displayName?.trim() || PROVIDER_LABELS[destination.provider];
  const scope = destination.ownerId?.trim() || null;
  const icon = PROVIDER_ICON[destination.provider] ?? '📡';
  const statusLabel = STATUS_LABELS[destination.status];
  const statusClass = STATUS_CLASS[destination.status];

  return (
    <li
      className="destination-overview__row"
      data-provider={destination.provider}
      data-testid={`destination-row-${destination.id}`}
    >
      <span
        className="destination-overview__provider-icon"
        aria-hidden="true"
        data-testid={`provider-icon-${destination.id}`}
      >
        {icon}
      </span>

      <div className="destination-overview__info">
        <span
          className="destination-overview__label"
          data-testid={`destination-label-${destination.id}`}
        >
          {label}
        </span>

        <span
          className="destination-overview__type"
          data-testid={`destination-type-${destination.id}`}
        >
          {PROVIDER_LABELS[destination.provider]}
        </span>

        {scope && (
          <span
            className="destination-overview__scope"
            data-testid={`destination-scope-${destination.id}`}
          >
            {scope}
          </span>
        )}

        {destination.lastError && (
          <span
            className="destination-overview__last-error"
            role="alert"
            data-testid={`destination-error-${destination.id}`}
          >
            {destination.lastError}
          </span>
        )}
      </div>

      <span
        className={`destination-overview__status ${statusClass}`}
        data-testid={`destination-status-${destination.id}`}
      >
        {statusLabel}
      </span>
    </li>
  );
});

// ---------------------------------------------------------------------------
// Skeleton rows
// ---------------------------------------------------------------------------

function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <li
          key={i}
          className="destination-overview__row destination-overview__row--skeleton"
          aria-hidden="true"
        >
          <span className="destination-overview__skeleton-icon" />
          <div className="destination-overview__info">
            <span className="destination-overview__skeleton-label" />
            <span className="destination-overview__skeleton-type" />
          </div>
          <span className="destination-overview__skeleton-status" />
        </li>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Summary counts
// ---------------------------------------------------------------------------

function StatusSummary({ destinations }: { destinations: NotificationDestination[] }) {
  const active = destinations.filter((d) => d.status === 'connected').length;
  const withErrors = destinations.filter((d) => d.status === 'error').length;
  const total = destinations.length;

  return (
    <dl
      className="destination-overview__summary"
      aria-label="Destination status summary"
    >
      <div className="destination-overview__summary-item">
        <dt className="destination-overview__summary-label">Total</dt>
        <dd
          className="destination-overview__summary-value"
          data-testid="summary-total"
        >
          {total}
        </dd>
      </div>
      <div className="destination-overview__summary-item">
        <dt className="destination-overview__summary-label">Active</dt>
        <dd
          className="destination-overview__summary-value destination-overview__summary-value--active"
          data-testid="summary-active"
        >
          {active}
        </dd>
      </div>
      {withErrors > 0 && (
        <div className="destination-overview__summary-item">
          <dt className="destination-overview__summary-label">Errors</dt>
          <dd
            className="destination-overview__summary-value destination-overview__summary-value--error"
            data-testid="summary-errors"
          >
            {withErrors}
          </dd>
        </div>
      )}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Public panel props
// ---------------------------------------------------------------------------

export interface DestinationOverviewPanelProps {
  /**
   * Destinations to display.  Pass an empty array to show the empty state.
   * Pass undefined or omit together with `isLoading` to show skeletons.
   */
  destinations?: NotificationDestination[];
  isLoading?: boolean;
  /**
   * Error message from the fetch attempt.  When present, an alert banner and
   * a retry button are rendered instead of the destination list.
   */
  error?: string | null;
  /** Called when the user clicks "Retry" after a fetch error. */
  onRetry?: () => void;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/**
 * DestinationOverviewPanel is a read-only summary of all configured
 * notification destinations.  It is suitable for embedding in a dashboard
 * overview section and does not expose edit controls.
 */
export const DestinationOverviewPanel = memo(function DestinationOverviewPanel({
  destinations,
  isLoading = false,
  error = null,
  onRetry,
}: DestinationOverviewPanelProps) {
  const hasDestinations = Array.isArray(destinations) && destinations.length > 0;
  const isEmpty = Array.isArray(destinations) && destinations.length === 0 && !isLoading;

  return (
    <section
      className="destination-overview"
      aria-labelledby="destination-overview-heading"
    >
      <div className="destination-overview__header">
        <h2
          id="destination-overview-heading"
          className="destination-overview__title"
        >
          Notification Destinations
        </h2>
        <p className="destination-overview__subtitle">
          Configured delivery channels for this account.
        </p>
      </div>

      {/* Error state */}
      {error && (
        <div
          className="destination-overview__error"
          role="alert"
          data-testid="destination-overview-error"
        >
          <p>{error}</p>
          {onRetry && (
            <button
              type="button"
              className="destination-overview__retry"
              onClick={onRetry}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Summary counts (only when data is ready) */}
      {hasDestinations && !isLoading && (
        <StatusSummary destinations={destinations} />
      )}

      {/* Destination list / skeleton / empty state */}
      <ul
        className="destination-overview__list"
        aria-label="Destination list"
        aria-busy={isLoading}
      >
        {isLoading ? (
          <SkeletonRows />
        ) : isEmpty ? (
          <li className="destination-overview__empty-wrapper">
            <EmptyState
              className="empty-state--inline"
              icon="📭"
              title="No destinations configured"
              description="Add a notification destination to start delivering events."
            />
          </li>
        ) : (
          hasDestinations &&
          destinations.map((d) => (
            <DestinationRow key={d.id} destination={d} />
          ))
        )}
      </ul>
    </section>
  );
});
