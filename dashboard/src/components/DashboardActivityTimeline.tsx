import { useCallback, useId, useMemo, useState } from 'react';
import type { BlockchainEvent } from '../types/event';
import { formatTimestamp } from '../utils/formatTime';
import {
  formatEventCount,
  formatLedgerLabel,
  groupEventsByLedger,
  loadEventFeedView,
  persistEventFeedView,
  type EventFeedView,
} from '../utils/ledgerGrouping';
import { EmptyState } from './EmptyState';

const MAX_TIMELINE_EVENTS = 50;

type ActivityStatus = 'successful' | 'pending' | 'failed';

function getActivityStatus(event: BlockchainEvent): ActivityStatus {
  const eventName = (event.eventName ?? event.type).toLowerCase();
  if (eventName.includes('fail')) return 'failed';
  if (
    event.notificationStatus === 'active' ||
    eventName.includes('scheduled') ||
    eventName.includes('processing') ||
    eventName.includes('retry') ||
    eventName.includes('pending')
  ) {
    return 'pending';
  }
  return 'successful';
}

function statusLabel(status: ActivityStatus): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'failed':
      return 'Failed';
    case 'successful':
      return 'Successful';
  }
}

function eventHref(event: BlockchainEvent): string {
  const url = new URL(window.location.href);
  url.searchParams.set('eventId', event.eventId);
  url.hash = 'explorer';
  return `${url.pathname}${url.search}${url.hash}`;
}

interface DashboardActivityTimelineProps {
  events: BlockchainEvent[];
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectEvent: (event: BlockchainEvent) => void;
  /** Initial feed view; defaults to the user's saved choice (#1296). */
  initialView?: EventFeedView;
}

const VIEW_OPTIONS: { id: EventFeedView; label: string }[] = [
  { id: 'flat', label: 'Flat list' },
  { id: 'ledger', label: 'Group by ledger' },
];

function ActivityItem({
  event,
  onSelectEvent,
}: {
  event: BlockchainEvent;
  onSelectEvent: (event: BlockchainEvent) => void;
}) {
  const status = getActivityStatus(event);
  const date = new Date(event.receivedAt);
  const eventName = event.eventName ?? event.type;

  return (
    <li className="dashboard-activity__item" data-event-id={event.eventId}>
      <span
        className={`dashboard-activity__status dashboard-activity__status--${status}`}
        role="img"
        aria-label={statusLabel(status)}
      />
      <div className="dashboard-activity__content">
        <div className="dashboard-activity__meta">
          <span>Event detected</span>
          <span className={`dashboard-activity__badge dashboard-activity__badge--${status}`}>
            {statusLabel(status)}
          </span>
          <time dateTime={Number.isNaN(date.getTime()) ? undefined : date.toISOString()}>
            {formatTimestamp(event.receivedAt)}
          </time>
        </div>
        <a
          className="dashboard-activity__event-link"
          href={eventHref(event)}
          onClick={(clickEvent) => {
            if (clickEvent.button === 0 && !clickEvent.metaKey && !clickEvent.ctrlKey) {
              clickEvent.preventDefault();
              onSelectEvent(event);
            }
          }}
        >
          {eventName}
        </a>
        <p className="dashboard-activity__details">
          {Number.isFinite(event.ledger) ? `Ledger ${event.ledger.toLocaleString()}` : 'Ledger —'}
          {event.txHash && <span> · Transaction {event.txHash}</span>}
          {event.notificationStatus && <span> · Notification {event.notificationStatus}</span>}
        </p>
      </div>
    </li>
  );
}

export function DashboardActivityTimeline({
  events,
  isLoading,
  error,
  onRetry,
  onSelectEvent,
  initialView,
}: DashboardActivityTimelineProps) {
  const idPrefix = useId();
  const [view, setView] = useState<EventFeedView>(() => initialView ?? loadEventFeedView());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());

  const chronological = useMemo(
    () => [...events].sort((a, b) => a.receivedAt - b.receivedAt).slice(-MAX_TIMELINE_EVENTS),
    [events],
  );
  const ledgerGroups = useMemo(
    () => (view === 'ledger' ? groupEventsByLedger(chronological) : []),
    [chronological, view],
  );

  const handleViewChange = useCallback((next: EventFeedView) => {
    setView(next);
    persistEventFeedView(next);
  }, []);

  const toggleGroup = useCallback((key: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  return (
    <section className="dashboard-activity" aria-labelledby="dashboard-activity-title">
      <header className="dashboard-activity__header">
        <div>
          <h2 id="dashboard-activity-title">Dashboard Activity Timeline</h2>
          <p>Event detection and notification lifecycle milestones, in chronological order.</p>
        </div>
        <div className="dashboard-activity__actions">
          {chronological.length > 0 && (
            <div
              className="dashboard-activity__view-toggle"
              role="group"
              aria-label="Activity feed view"
            >
              {VIEW_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`dashboard-activity__view-button${
                    view === option.id ? ' dashboard-activity__view-button--active' : ''
                  }`}
                  aria-pressed={view === option.id}
                  onClick={() => handleViewChange(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
          {error && (
            <button type="button" className="event-explorer__retry-button" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      </header>

      {error && (
        <p className="dashboard-activity__error" role="alert">
          Activity data is unavailable: {error}
        </p>
      )}

      {isLoading && chronological.length === 0 ? (
        <div className="dashboard-activity__skeleton" role="status" aria-busy="true">
          <span />
          <span />
          <span />
          <span />
        </div>
      ) : chronological.length === 0 ? (
        <EmptyState
          size="compact"
          icon="🕒"
          title={error ? 'Timeline unavailable' : 'No activity yet'}
          message={
            error
              ? 'The timeline could not be loaded. Retry to request the latest activity.'
              : 'Detected events and notification milestones will appear here.'
          }
          action={error ? { label: 'Retry timeline', onClick: onRetry } : undefined}
        />
      ) : view === 'ledger' ? (
        <ol className="dashboard-activity__groups" aria-label="Dashboard activity grouped by ledger">
          {ledgerGroups.map((group) => {
            const isCollapsed = collapsed.has(group.key);
            const listId = `${idPrefix}-${group.key}`;
            const ledgerLabel = formatLedgerLabel(group.ledger);
            const countLabel = formatEventCount(group.events.length);
            return (
              <li
                key={group.key}
                className="dashboard-activity__group"
                data-ledger={group.ledger ?? 'unknown'}
              >
                <button
                  type="button"
                  className="dashboard-activity__group-header"
                  aria-label={`${ledgerLabel}, ${countLabel}`}
                  aria-expanded={!isCollapsed}
                  aria-controls={listId}
                  onClick={() => toggleGroup(group.key)}
                >
                  <span className="dashboard-activity__group-ledger">{ledgerLabel}</span>
                  <span className="dashboard-activity__group-count">{countLabel}</span>
                </button>
                <ol
                  id={listId}
                  className="dashboard-activity__list dashboard-activity__list--grouped"
                  aria-label={`${ledgerLabel}: ${countLabel}`}
                  hidden={isCollapsed}
                >
                  {group.events.map((event) => (
                    <ActivityItem key={event.eventId} event={event} onSelectEvent={onSelectEvent} />
                  ))}
                </ol>
              </li>
            );
          })}
        </ol>
      ) : (
        <ol className="dashboard-activity__list" aria-label="Dashboard activity">
          {chronological.map((event) => (
            <ActivityItem key={event.eventId} event={event} onSelectEvent={onSelectEvent} />
          ))}
        </ol>
      )}
    </section>
  );
}
