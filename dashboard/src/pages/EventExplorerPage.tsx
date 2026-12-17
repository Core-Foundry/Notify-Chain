import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EventFiltersBar } from '../components/EventFiltersBar';
import { NotificationSearchBar } from '../components/NotificationSearchBar';
import { WalletConnectButton } from '../components/WalletConnectButton';
import { EventExplorerTable } from '../components/EventExplorerTable';
import { EventExplorerSkeleton } from '../components/EventExplorerSkeleton';
import { PaginationControls } from '../components/PaginationControls';
import { NotificationDetailsDrawer } from '../components/NotificationDetailsDrawer';
import { IndexingHealthPanel } from '../components/IndexingHealthPanel';
import { NetworkHealthWidget } from '../components/NetworkHealthWidget';
import { resolveNetworkHealthUrl } from '../utils/networkHealth';
import { NotificationHealthPanel } from '../components/NotificationHealthPanel';
import { NotificationSummaryPanel } from '../components/NotificationSummaryPanel';
import { EmptyState } from '../components/EmptyState';
import { EventActivityChart } from '../components/EventActivityChart';
import { DashboardActivityTimeline } from '../components/DashboardActivityTimeline';
import { DashboardViewPreferences } from '../components/DashboardViewPreferences';
import {
  useEventFilters,
  useEventLoadingState,
  useFilteredEvents,
} from '../hooks/useEventSelectors';
import { useEventStore } from '../store/eventStore';
import { fetchEvents, fetchStatus, type ContractStatus } from '../services/eventsApi';
import { resolveIndexingHealthUrl } from '../services/indexingHealthApi';
import { resolveNotificationHealthUrl } from '../services/notificationHealthApi';
import { generateMockEvents } from '../utils/eventData';
import { exportSelectedEvents, type EventExportFormat } from '../utils/eventExport';
import { restoreWalletSession } from '../services/wallet';
import type { BlockchainEvent } from '../types/event';
import { useWalletAccountSync } from '../hooks/useWalletAccountSync';
import { EVENT_ID_PARAM, resolveEventRoute } from '../utils/eventUrlState';
import { EventActivityChart } from '../components/EventActivityChart';
import { parseSelectedEventId } from '../utils/eventUrlState';
import {
  computeEventActivity,
  DEFAULT_EVENT_ACTIVITY_RANGE,
  EVENT_ACTIVITY_RANGES,
  type EventActivityRange,
} from '../utils/eventActivityData';
import {
  DEFAULT_DASHBOARD_PREFERENCES,
  loadDashboardPreferences,
  saveDashboardPreferences,
  type DashboardPreferences,
} from '../utils/dashboardPreferences';

const DEFAULT_EVENT_COUNT = 5000;
const DEFAULT_LIMIT = 12;
const API_URL = import.meta.env.VITE_EVENTS_API_URL ?? 'http://localhost:8787/api/events';
const POLL_INTERVAL_MS = 15_000;
const LISTENER_BASE_URL = API_URL.replace('/api/events', '');
const INDEXING_HEALTH_URL =
  import.meta.env.VITE_INDEXING_HEALTH_URL ?? resolveIndexingHealthUrl(API_URL);
const NETWORK_HEALTH_URL =
  import.meta.env.VITE_NETWORK_HEALTH_URL ?? resolveNetworkHealthUrl(API_URL);
const NOTIFICATION_HEALTH_URL =
  import.meta.env.VITE_NOTIFICATION_HEALTH_URL ?? resolveNotificationHealthUrl(API_URL);

const ACTIVITY_RANGE_LABELS: Record<EventActivityRange, string> = {
  '1h': 'the last hour',
  '6h': 'the last 6 hours',
  '24h': 'the last 24 hours',
  '7d': 'the last 7 days',
};

function parsePageParam(search: string) {
  const params = new URLSearchParams(search);
  const value = Number(params.get('page'));
  return Number.isInteger(value) && value > 0 ? value : 1;
}

function parseLimitParam(search: string) {
  const params = new URLSearchParams(search);
  const value = Number(params.get('limit'));
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_LIMIT;
}

function replaceSelectedEventInUrl(eventId: string | null) {
  const url = new URL(window.location.href);
  if (eventId) {
    url.searchParams.set(EVENT_ID_PARAM, eventId);
  } else {
    url.searchParams.delete(EVENT_ID_PARAM);
  }
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

export function EventExplorerPage() {
  const initialSearch = typeof window !== 'undefined' ? window.location.search : '';
  const [page, setPage] = useState(() => parsePageParam(initialSearch));
  const [limit, setLimit] = useState(() => parseLimitParam(initialSearch));
  const [selectedNotification, setSelectedNotification] = useState<BlockchainEvent | null>(null);
  const [contractStatuses, setContractStatuses] = useState<ContractStatus[]>([]);
  const [activityRange, setActivityRange] = useState<EventActivityRange>(
    DEFAULT_EVENT_ACTIVITY_RANGE,
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [selectedEventIds, setSelectedEventIds] = useState<Set<string>>(new Set());
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const tableRegionRef = useRef<HTMLDivElement | null>(null);

  // Event id from a shared link that does not match any loaded event (#1153).
  const [missingEventId, setMissingEventId] = useState<string | null>(null);
  const [dashboardPreferences, setDashboardPreferences] =
    useState<DashboardPreferences>(loadDashboardPreferences);

  const events = useEventStore((state) => state.events);
  const setEvents = useEventStore((state) => state.setEvents);
  const setLoading = useEventStore((state) => state.setLoading);
  const setError = useEventStore((state) => state.setError);
  const markSyncSuccess = useEventStore((state) => state.markSyncSuccess);
  const markSyncFailure = useEventStore((state) => state.markSyncFailure);
  const setSearch = useEventStore((state) => state.setSearch);
  const setContractFilter = useEventStore((state) => state.setContractFilter);
  const setEventTypeFilter = useEventStore((state) => state.setEventTypeFilter);
  const setStatusFilter = useEventStore((state) => state.setStatusFilter);
  const setDateFrom = useEventStore((state) => state.setDateFrom);
  const setDateTo = useEventStore((state) => state.setDateTo);
  const setSortBy = useEventStore((state) => state.setSortBy);
  // Re-fetch whenever lastFetchedAt is reset to 0 (via invalidateEvents()) so
  // that a successful blockchain status-change transaction is reflected on the
  // next render cycle without requiring a full hard refresh.
  const lastFetchedAt = useEventStore((state) => state.lastFetchedAt);
  const { isLoading, error } = useEventLoadingState();
  const isInitialLoading = isLoading || (lastFetchedAt === 0 && !error);
  const filters = useEventFilters();
  const filteredEvents = useFilteredEvents();

  useEffect(() => {
    restoreWalletSession();
  }, []);

  useEffect(() => {
    // Guard: skip the re-fetch if we already have fresh data from this session.
    // lastFetchedAt === 0 means either first load or an explicit cache
    // invalidation (e.g. after a blockchain transaction mutated notification state).
    if (lastFetchedAt !== 0) {
      return;
    }

    let cancelled = false;

    async function loadEvents() {
      setLoading(true);
      setError(null);

      try {
        const remoteEvents = await fetchEvents(API_URL);
        if (!cancelled) {
          setEvents(remoteEvents);
          setError(null);
          markSyncSuccess();
        }
      } catch (requestError) {
        if (!cancelled) {
          setEvents(generateMockEvents(DEFAULT_EVENT_COUNT));
          const message =
            requestError instanceof Error ? requestError.message : String(requestError);
          setError(`Listener API unavailable (${message}) — showing mock events for demo.`);
          markSyncFailure(message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    async function loadStatus() {
      try {
        const status = await fetchStatus(LISTENER_BASE_URL);
        if (!cancelled) {
          setContractStatuses(status.contracts);
        }
      } catch {
        // Ignore status fetch errors, just don't show status
      }
    }

    loadEvents();
    loadStatus();

    // Poll for status updates so delivered/failed notifications are reflected
    // without requiring a manual page refresh.
    const intervalId = setInterval(async () => {
      setIsRefreshing(true);
      setRefreshError(null);
      try {
        const remoteEvents = await fetchEvents(API_URL);
        if (!cancelled) {
          setEvents(remoteEvents);
          setError(null);
          markSyncSuccess();
        }
      } catch (requestError) {
        if (!cancelled) {
          const message =
            requestError instanceof Error ? requestError.message : String(requestError);
          setRefreshError(`Background refresh failed: ${message}`);
          markSyncFailure(message);
        }
      } finally {
        if (!cancelled) {
          setIsRefreshing(false);
        }
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
      clearInterval(intervalId);
    };
  }, [setEvents, setError, markSyncSuccess, markSyncFailure]);

  // Clear stale events and re-fetch whenever the connected wallet address
  // changes (switch or disconnect). This is the fix for issue #175.
  useWalletAccountSync(() => {
    setEvents([]);
    setError(null);
    setPage(1);

    setLoading(true);
    fetchEvents(API_URL)
      .then((remoteEvents) => {
        setEvents(remoteEvents);
        markSyncSuccess();
      })
      .catch((requestError) => {
        setEvents(generateMockEvents(DEFAULT_EVENT_COUNT));
        const message = requestError instanceof Error ? requestError.message : String(requestError);
        setError(`Listener API unavailable (${message}) — showing mock events for demo.`);
        markSyncFailure(message);
      })
      .finally(() => {
        setLoading(false);
      });
  });

  const pageCount = useMemo(
    () => Math.max(1, Math.ceil(filteredEvents.length / limit)),
    [filteredEvents.length, limit],
  );

  useEffect(() => {
    if (page > pageCount) {
      setPage(pageCount);
    }
  }, [pageCount, page]);

  useEffect(() => {
    setPage(1);
  }, [
    filters.search,
    filters.contractAddress,
    filters.eventType,
    filters.status,
    filters.dateFrom,
    filters.dateTo,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    params.set('page', String(page));
    params.set('limit', String(limit));

    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
  }, [page, limit]);

  useEffect(() => {
    if (lastFetchedAt === 0) {
      return;
    }

    // Direct navigation / refresh on a shared event link (#1153). The event is
    // looked up by id once events have loaded; an unknown or malformed id gets
    // a not-found message instead of silently opening the list.
    const route = resolveEventRoute(window.location.search, events, !isLoading);
    switch (route.kind) {
      case 'none':
        setSelectedNotification(null);
        setMissingEventId(null);
        break;
      case 'found':
        setSelectedNotification(route.event);
        setMissingEventId(null);
        break;
      case 'invalid':
      case 'not-found':
        setSelectedNotification(null);
        setMissingEventId(route.eventId);
        break;
      case 'pending':
        break;
    }
  }, [events, lastFetchedAt, isLoading]);

  useEffect(() => {
    const handlePopState = () => {
      const route = resolveEventRoute(window.location.search, events, true);
      setSelectedNotification(route.kind === 'found' ? route.event : null);
      setMissingEventId(
        route.kind === 'not-found' || route.kind === 'invalid' ? route.eventId : null,
      );
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [events]);

  const currentPageEvents = useMemo(() => {
    const startIndex = (page - 1) * limit;
    return filteredEvents.slice(startIndex, startIndex + limit);
  }, [filteredEvents, page, limit]);

  // Event activity buckets (#982). Computed from the same filtered dataset the
  // table renders so chart values reconcile with the underlying events.
  const eventActivity = useMemo(
    () => computeEventActivity(filteredEvents, activityRange),
    [filteredEvents, activityRange],
  );

  const fromIndex = filteredEvents.length === 0 ? 0 : (page - 1) * limit + 1;
  const toIndex = Math.min(filteredEvents.length, page * limit);

  const handleClearFilters = useCallback(() => {
    setSearch('');
    setContractFilter('');
    setEventTypeFilter('');
    setStatusFilter('all');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  }, [setSearch, setContractFilter, setEventTypeFilter, setStatusFilter, setDateFrom, setDateTo]);

  const handleRetry = useCallback(async () => {
    setIsRefreshing(true);
    setRefreshError(null);

    try {
      const remoteEvents = await fetchEvents(API_URL);
      setEvents(remoteEvents);
      markSyncSuccess();
      setError(null);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : String(requestError);
      setRefreshError(`Manual refresh failed: ${message}`);
      markSyncFailure(message);
    } finally {
      setIsRefreshing(false);
    }
  }, [markSyncFailure, markSyncSuccess, setError, setEvents]);

  const handleSelectEvent = useCallback((event: BlockchainEvent) => {
    setMissingEventId(null);
    setSelectedNotification(event);
    replaceSelectedEventInUrl(event.eventId);
  }, []);

  const handleContractClick = useCallback((contractAddress: string) => {
    window.location.hash = `contract-detail?address=${contractAddress}`;
  }, []);

  const handleToggleSelectEvent = useCallback((eventId: string, selected: boolean) => {
    setSelectedEventIds((prev) => {
      const next = new Set(prev);
      if (selected) next.add(eventId);
      else next.delete(eventId);
      return next;
    });
  }, []);

  const handleToggleSelectAll = useCallback((selected: boolean) => {
    setSelectedEventIds((prev) => {
      const next = new Set(prev);
      for (const e of currentPageEvents) {
        if (selected) next.add(e.eventId);
        else next.delete(e.eventId);
      }
      return next;
    });
  }, [currentPageEvents]);

  const handleExportSelected = useCallback((format: EventExportFormat) => {
    const selected = events.filter((e) => selectedEventIds.has(e.eventId));
    if (selected.length === 0) {
      setExportNotice('Select at least one event to export.');
      return;
    }
    exportSelectedEvents(selected, format);
    setExportNotice(null);
  }, [events, selectedEventIds]);

  const handleClearSelection = useCallback(() => {
    setSelectedEventIds(new Set());
    setExportNotice(null);
  }, []);

  useEffect(() => {
    if (currentPageEvents.length === 0) { setFocusedIndex(-1); return; }
    setFocusedIndex((prev) => (prev >= 0 && prev < currentPageEvents.length ? prev : 0));
  }, [currentPageEvents]);

  useEffect(() => {
    if (focusedIndex < 0) return;
    const row = tableRegionRef.current?.querySelector<HTMLElement>(`[data-event-index="${focusedIndex}"]`);
    row?.focus();
  }, [focusedIndex, currentPageEvents]);

  const handleNextEvent = useCallback(() => {
    setFocusedIndex((i) => {
      const max = currentPageEvents.length - 1;
      if (max < 0) return -1;
      return i >= max ? 0 : i + 1;
    });
  }, [currentPageEvents.length]);

  const handlePrevEvent = useCallback(() => {
    setFocusedIndex((i) => {
      const max = currentPageEvents.length - 1;
      if (max < 0) return -1;
      return i <= 0 ? max : i - 1;
    });
  }, [currentPageEvents.length]);

  const handleOpenFocusedEvent = useCallback(() => {
    const event = currentPageEvents[focusedIndex];
    if (event) handleSelectEvent(event);
  }, [currentPageEvents, focusedIndex, handleSelectEvent]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const inRegion = !!target && !!tableRegionRef.current?.contains(target);
      if (!inRegion && target !== document.body) {
        // allow when no specific control focused except page-level navigation
      }
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') { e.preventDefault(); handleNextEvent(); }
      else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') { e.preventDefault(); handlePrevEvent(); }
      else if (e.key === 'Enter') {
        const active = document.activeElement as HTMLElement | null;
        if (active?.dataset?.eventIndex != null) { e.preventDefault(); handleOpenFocusedEvent(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNextEvent, handlePrevEvent, handleOpenFocusedEvent]);

  const handleDismissMissingEvent = useCallback(() => {
    setMissingEventId(null);
    replaceSelectedEventInUrl(null);
  }, []);

  const handleCloseDrawer = useCallback(() => {
    setSelectedNotification(null);
    replaceSelectedEventInUrl(null);
  }, []);

  return (
    <main className="event-explorer-page">
      <header className="event-explorer__header">
        <div>
          <p className="event-explorer__eyebrow">Event Explorer</p>
          <h1>Smart Contract Event Log</h1>
          <p className="event-explorer__lead">
            Browse Soroban contract events across registered contracts with filters, pagination, and
            copy-to-clipboard contract metadata.
          </p>
        </div>
        <WalletConnectButton />
      </header>

      {contractStatuses.length > 0 && (
        <section className="contract-statuses">
          <h2 className="contract-statuses__title">Contract Status</h2>
          <div className="contract-statuses__list">
            {contractStatuses.map((contract) => (
              <div key={contract.address} className="contract-status-card">
                <div className="contract-status-card__address">{contract.address}</div>
                <div
                  className={`contract-status-card__badge ${contract.paused ? 'contract-status-card__badge--paused' : 'contract-status-card__badge--active'}`}
                >
                  {contract.paused ? 'PAUSED' : 'ACTIVE'}
                </div>
                {contract.error && (
                  <div className="contract-status-card__error">Error: {contract.error}</div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      <NetworkHealthWidget healthUrl={NETWORK_HEALTH_URL} />
      <IndexingHealthPanel healthUrl={INDEXING_HEALTH_URL} />
      <NotificationHealthPanel healthUrl={NOTIFICATION_HEALTH_URL} />
      <NotificationSummaryPanel apiUrl={NOTIFICATION_HEALTH_URL} />

      <EventFiltersBar />
      <NotificationSearchBar />

      <section className="event-activity" aria-labelledby="event-activity-heading">
        <div className="event-activity__header">
          <h2 id="event-activity-heading">Event Activity</h2>
          <div className="event-activity__range" role="group" aria-label="Activity time range">
            {EVENT_ACTIVITY_RANGES.map((range) => (
              <button
                key={range}
                type="button"
                className={`event-activity__range-button${
                  range === activityRange ? ' event-activity__range-button--active' : ''
                }`}
                aria-pressed={range === activityRange}
                onClick={() => setActivityRange(range)}
              >
                {range}
              </button>
            ))}
          </div>
        </div>

        <EventActivityChart
          buckets={eventActivity.buckets}
          isLoading={isInitialLoading}
          rangeLabel={ACTIVITY_RANGE_LABELS[activityRange]}
        />
      </section>

      <DashboardViewPreferences
        preferences={dashboardPreferences}
        onChange={(preferences) => {
          setDashboardPreferences(preferences);
          saveDashboardPreferences(preferences);
        }}
        onReset={() => {
          const defaults = {
            ...DEFAULT_DASHBOARD_PREFERENCES,
            visibleColumns: [...DEFAULT_DASHBOARD_PREFERENCES.visibleColumns],
          };
          setDashboardPreferences(defaults);
          saveDashboardPreferences(defaults);
          setSortBy(defaults.defaultSort);
        }}
      />

      <DashboardActivityTimeline
        events={events}
        isLoading={isInitialLoading}
        error={error}
        onRetry={() => void handleRetry()}
        onSelectEvent={handleSelectEvent}
      />

      {error && (
        <section className="event-explorer__error-banner" role="alert">
          <div>
            <strong>Error:</strong> {error}
          </div>
          <button type="button" className="event-explorer__retry-button" onClick={handleRetry}>
            Retry
          </button>
        </section>
      )}

      {refreshError && filteredEvents.length > 0 && (
        <section
          className="event-explorer__error-banner event-explorer__error-banner--refresh"
          role="alert"
        >
          <div>
            <strong>Refresh Error:</strong> {refreshError} — existing events are still displayed.
          </div>
          <button type="button" className="event-explorer__retry-button" onClick={handleRetry}>
            Retry Refresh
          </button>
        </section>
      )}

      {missingEventId && (
        <section className="event-explorer__not-found" role="alert" aria-live="polite">
          <div>
            <strong>Event not found.</strong> No event with ID{' '}
            <code className="event-explorer__not-found-id">{missingEventId.slice(0, 80)}</code> is
            available. It may have been pruned, belong to another network or contract, or the link
            may be incomplete.
          </div>
          <button
            type="button"
            className="event-explorer__retry-button"
            onClick={handleDismissMissingEvent}
          >
            Back to all events
          </button>
        </section>
      )}

      <div className="event-explorer__status-row">
        <p className="event-explorer__summary">
          Showing {fromIndex.toLocaleString()}–{toIndex.toLocaleString()} of{' '}
          {filteredEvents.length.toLocaleString()} events
        </p>
        {(isInitialLoading || isRefreshing) && (
          <p className="event-explorer__loading-note">
            {isRefreshing && !isInitialLoading ? 'Refreshing events…' : 'Loading events…'}
          </p>
        )}
      </div>

      {currentPageEvents.length > 0 && (
        <section className="event-export-bar" aria-label="Export selected events">
          <div className="event-export-bar__left">
            <label className="event-export-bar__select-all">
              <input
                type="checkbox"
                checked={currentPageEvents.length > 0 && currentPageEvents.every((e) => selectedEventIds.has(e.eventId))}
                onChange={(e) => handleToggleSelectAll(e.target.checked)}
                aria-label="Select all events on page"
              />
              <span>Select page</span>
            </label>
            <span className="event-export-bar__count">{selectedEventIds.size} selected</span>
            {exportNotice && <span className="event-export-bar__notice" role="status">{exportNotice}</span>}
          </div>
          <div className="event-export-bar__actions">
            <button type="button" className="btn-secondary" onClick={() => handleExportSelected('json')} disabled={selectedEventIds.size === 0}>Export JSON</button>
            <button type="button" className="btn-secondary" onClick={() => handleExportSelected('csv')} disabled={selectedEventIds.size === 0}>Export CSV</button>
            <button type="button" className="btn-secondary" onClick={handleClearSelection} disabled={selectedEventIds.size === 0}>Clear</button>
          </div>
        </section>
      )}

      {isInitialLoading && filteredEvents.length === 0 ? (
        <EventExplorerSkeleton rows={Math.min(limit, 8)} />
      ) : currentPageEvents.length > 0 ? (
        <>
          <div ref={tableRegionRef}>
            <p className="event-explorer__keyboard-hint">Tip: use J/K or ↑/↓ to move focus, Enter to open details.</p>
            <div className="event-select-list" aria-label="Select events for export">
              {currentPageEvents.map((event, index) => (
                <label
                  key={`sel-${event.eventId}`}
                  className={`event-select-list__item${focusedIndex === index ? ' event-select-list__item--focused' : ''}`}
                  data-event-index={index}
                  tabIndex={focusedIndex === index ? 0 : -1}
                  onFocus={() => setFocusedIndex(index)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.target === e.currentTarget) {
                      e.preventDefault();
                      handleSelectEvent(event);
                    }
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedEventIds.has(event.eventId)}
                    onChange={(e) => handleToggleSelectEvent(event.eventId, e.target.checked)}
                    aria-label={`Select event ${event.eventName ?? event.type} ${event.eventId}`}
                  />
                  <span className="event-select-list__label">{index + 1}. {event.eventName ?? event.type}</span>
                  <span className="event-select-list__meta">{event.eventId.slice(0, 10)}</span>
                </label>
              ))}
            </div>
            <EventExplorerTable
              events={currentPageEvents}
              onSelectEvent={handleSelectEvent}
              contractStatuses={contractStatuses}
              onContractClick={handleContractClick}
              density={dashboardPreferences.density}
              visibleColumns={dashboardPreferences.visibleColumns}
            />
          </div>
        </>
      ) : (
        <EmptyState
          size="compact"
          icon="🔍"
          title="No events found"
          message="Update the search, event type, or contract filter to uncover matching Soroban contract events."
          action={{ label: 'Clear filters', onClick: handleClearFilters }}
        />
      )}

      <PaginationControls
        page={page}
        pageCount={pageCount}
        limit={limit}
        totalCount={filteredEvents.length}
        onPageChange={setPage}
        onLimitChange={setLimit}
      />

      <NotificationDetailsDrawer
        isOpen={Boolean(selectedNotification)}
        notification={selectedNotification}
        onClose={handleCloseDrawer}
      />
    </main>
  );
}
