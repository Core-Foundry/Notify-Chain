import { memo, useCallback, type KeyboardEvent, type ReactNode } from 'react';
import type { BlockchainEvent } from '../types/event';
import type { ContractStatus } from '../services/eventsApi';
import { formatTimestamp, toUtcIsoString } from '../utils/formatTime';
import { useActiveTimeZone } from '../store/timezoneStore';
import { getEventKindClass, getEventKindLabel, isKnownEventType } from '../utils/eventTypeMapping';
import {
  EVENT_COLUMN_IDS,
  getColumnLabel,
  hasColumnValue,
  type EventColumnId,
} from '../utils/eventTableColumns';
import { CopyButton } from './CopyButton';
import { WatchlistBadge } from './WatchlistControls';
import type { DashboardColumnId } from '../utils/dashboardPreferences';

function shortenAddress(address: string) {
  if (address.length <= 14) {
    return address;
  }

  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export interface EventExplorerCardProps {
  event: BlockchainEvent;
  onCopyContract?: (contractAddress: string) => void;
  isCopied?: boolean;
  onSelect?: (event: BlockchainEvent) => void;
  contractStatuses?: ContractStatus[];
  onContractClick?: (contractAddress: string) => void;
  /** Opens the dedicated detail route for this event (#1279). */
  onOpenDetail?: (event: BlockchainEvent) => void;
  /**
   * Columns to render, in display order (#1160, #1293). Defaults to every
   * column in the canonical order.
   */
  visibleColumns?: readonly EventColumnId[];
}

/** Placeholder for a value the event does not have. */
function Unavailable({ what }: { what: string }) {
  return (
    <span className="event-explorer__unavailable" aria-label={`${what} not available`}>
      —
    </span>
  );
}

export const EventExplorerCard = memo(function EventExplorerCard({
  event,
  onCopyContract,
  isCopied = false,
  onSelect,
  contractStatuses = [],
  onContractClick,
  onOpenDetail,
  visibleColumns = EVENT_COLUMN_IDS,
}: EventExplorerCardProps) {
  const timeZone = useActiveTimeZone();
  const contractStatus = contractStatuses.find(
    (status) => status.address === event.contractAddress,
  );
  const isPaused = contractStatus?.paused ?? false;
  const label = event.eventName ?? event.type;
  const badgeClass = getEventKindClass(event.type);
  const kindLabel = getEventKindLabel(event.type);
  const isUnknown = !isKnownEventType(event.type);

  const handleKeyDown = useCallback(
    (keyboardEvent: KeyboardEvent<HTMLElement>) => {
      if (!onSelect) {
        return;
      }
      if (keyboardEvent.key === 'Enter' || keyboardEvent.key === ' ') {
        keyboardEvent.preventDefault();
        onSelect(event);
      }
    },
    [onSelect, event],
  );

  const renderCellContent = (id: EventColumnId): ReactNode => {
    switch (id) {
      case 'contract':
        return (
          <div className="event-explorer__contract-block">
            <button
              type="button"
              className="event-explorer__contract-link"
              onClick={(e) => {
                e.stopPropagation();
                onContractClick?.(event.contractAddress);
              }}
              title={event.contractAddress}
            >
              {shortenAddress(event.contractAddress)}
            </button>
            <div className="event-explorer__contract-actions">
              <button
                type="button"
                className="event-explorer__copy-button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCopyContract?.(event.contractAddress);
                }}
                aria-label={`Copy contract address ${event.contractAddress}`}
              >
                {isCopied ? 'Copied' : 'Copy'}
              </button>
              {isPaused && (
                <span className="event-explorer__badge event-explorer__badge--paused">Paused</span>
              )}
              <WatchlistBadge address={event.contractAddress} />
            </div>
          </div>
        );

      case 'event':
        return (
          <>
            <p className="event-explorer__event-name">{label}</p>
            {onOpenDetail && (
              <button
                type="button"
                className="event-explorer__detail-button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDetail(event);
                }}
                aria-label={`Open detail page for ${label}`}
              >
                Details
              </button>
            )}
          </>
        );

      case 'kind':
        return (
          <span
            className={`event-explorer__badge ${badgeClass}`}
            title={isUnknown ? `Unrecognized event kind: ${event.type}` : undefined}
          >
            {kindLabel}
          </span>
        );

      case 'received': {
        if (!hasColumnValue(event, 'received')) {
          return (
            <span className="event-explorer__unavailable" aria-label="Received time not available">
              Unknown time
            </span>
          );
        }
        const utc = toUtcIsoString(event.receivedAt);
        return (
          <time dateTime={utc} title={utc ? `UTC: ${utc}` : undefined}>
            {formatTimestamp(event.receivedAt, timeZone)}
          </time>
        );
      }

      case 'ledger':
        return (
          <div className="event-explorer__id-cell">
            <span>{Number.isFinite(event.ledger) ? event.ledger.toLocaleString() : '—'}</span>
            <CopyButton value={event.eventId} label="event ID" size="xs" />
          </div>
        );

      case 'transaction':
        return event.txHash ? (
          <div className="event-explorer__id-cell">
            <span title={event.txHash}>{shortenAddress(event.txHash)}</span>
            <CopyButton value={event.txHash} label="tx hash" size="xs" />
          </div>
        ) : (
          <Unavailable what="Transaction hash" />
        );
    }
  };

  return (
    <article
      className={`event-explorer__row${onSelect ? ' event-card--clickable' : ''}`}
      role={onSelect ? 'button' : 'row'}
      tabIndex={onSelect ? 0 : undefined}
      data-event-id={event.eventId}
      data-event-type-known={isUnknown ? 'false' : 'true'}
      onClick={onSelect ? () => onSelect(event) : undefined}
      onKeyDown={onSelect ? handleKeyDown : undefined}
      aria-label={onSelect ? `View details for ${label} notification` : undefined}
    >
      {visibleColumns.map((id) => (
        <div
          key={id}
          className="event-explorer__cell"
          data-label={getColumnLabel(id)}
          data-column={id}
          role="cell"
        >
          {renderCellContent(id)}
        </div>
      ))}
    </article>
  );
});
