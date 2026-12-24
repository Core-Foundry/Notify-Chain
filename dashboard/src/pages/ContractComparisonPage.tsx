import { useState, useMemo, useCallback } from 'react';
import { useEventStore } from '../store/eventStore';
import type { BlockchainEvent } from '../types/event';
import { EmptyState } from '../components/EmptyState';
import { CopyButton } from '../components/CopyButton';
import { formatTimestamp } from '../utils/formatTime';
import { useActiveTimeZone } from '../store/timezoneStore';
import {
  computeEventActivity,
  DEFAULT_EVENT_ACTIVITY_RANGE,
  EVENT_ACTIVITY_RANGES,
  type EventActivityRange,
} from '../utils/eventActivityData';
import {
  DateRangeFilter,
  type DateRange,
  isDateRangeValid,
  applyDateRangeToEvents,
} from '../components/DateRangeFilter';

/**
 * Per-contract activity summary for the comparison grid (#1281).
 */
interface ContractSummary {
  address: string;
  totalEvents: number;
  uniqueEventTypes: number;
  firstEventAt: number | null;
  lastEventAt: number | null;
  eventTypeCounts: { name: string; count: number }[];
}

function buildContractSummary(
  address: string,
  events: BlockchainEvent[],
): ContractSummary {
  const contractEvents = events.filter((e) => e.contractAddress === address);

  if (contractEvents.length === 0) {
    return {
      address,
      totalEvents: 0,
      uniqueEventTypes: 0,
      firstEventAt: null,
      lastEventAt: null,
      eventTypeCounts: [],
    };
  }

  const typeCounts = new Map<string, number>();
  for (const event of contractEvents) {
    if (event.eventName) {
      typeCounts.set(event.eventName, (typeCounts.get(event.eventName) ?? 0) + 1);
    }
  }

  const timestamps = contractEvents.map((e) => e.receivedAt);

  return {
    address,
    totalEvents: contractEvents.length,
    uniqueEventTypes: typeCounts.size,
    firstEventAt: Math.min(...timestamps),
    lastEventAt: Math.max(...timestamps),
    eventTypeCounts: Array.from(typeCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
  };
}

function formatAddress(address: string): string {
  if (address.length <= 16) return address;
  return `${address.slice(0, 8)}…${address.slice(-8)}`;
}

// ─── Contract selector ────────────────────────────────────────────────────────

interface ContractSelectorProps {
  allContracts: string[];
  selected: string[];
  onChange: (selected: string[]) => void;
}

function ContractSelector({ allContracts, selected, onChange }: ContractSelectorProps) {
  const toggle = useCallback(
    (address: string) => {
      onChange(
        selected.includes(address)
          ? selected.filter((a) => a !== address)
          : [...selected, address],
      );
    },
    [selected, onChange],
  );

  if (allContracts.length === 0) {
    return (
      <p className="contract-comparison__no-contracts">
        No contracts found. Load events first.
      </p>
    );
  }

  return (
    <fieldset className="contract-comparison__selector">
      <legend className="contract-comparison__selector-legend">
        Select contracts to compare
      </legend>
      <div className="contract-comparison__selector-grid">
        {allContracts.map((address) => {
          const checked = selected.includes(address);
          return (
            <label
              key={address}
              className={`contract-comparison__selector-item${checked ? ' contract-comparison__selector-item--checked' : ''}`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(address)}
                className="contract-comparison__selector-checkbox"
              />
              <span
                className="contract-comparison__selector-address"
                title={address}
              >
                {formatAddress(address)}
              </span>
              <CopyButton value={address} label="contract address" size="sm" />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// ─── Activity bar ─────────────────────────────────────────────────────────────

interface ActivityBarProps {
  count: number;
  max: number;
  label: string;
}

function ActivityBar({ count, max, label }: ActivityBarProps) {
  const pct = max > 0 ? Math.round((count / max) * 100) : 0;
  return (
    <div
      className="contract-comparison__bar-wrap"
      title={`${count.toLocaleString()} events (${pct}%)`}
      aria-label={label}
    >
      <div
        className="contract-comparison__bar"
        style={{ width: `${pct}%` }}
        role="meter"
        aria-valuenow={count}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-label={label}
      />
      <span className="contract-comparison__bar-count">{count.toLocaleString()}</span>
    </div>
  );
}

// ─── Comparison grid ──────────────────────────────────────────────────────────

interface ComparisonGridProps {
  summaries: ContractSummary[];
  activityRange: EventActivityRange;
  filteredEventsByContract: Map<string, BlockchainEvent[]>;
  timeZone: string;
}

function ComparisonGrid({
  summaries,
  activityRange,
  filteredEventsByContract,
  timeZone,
}: ComparisonGridProps) {
  const maxEvents = Math.max(...summaries.map((s) => s.totalEvents), 1);

  // Collect all unique event type names across all contracts
  const allEventTypes = useMemo(() => {
    const names = new Set<string>();
    summaries.forEach((s) => s.eventTypeCounts.forEach(({ name }) => names.add(name)));
    return Array.from(names).sort();
  }, [summaries]);

  return (
    <div className="contract-comparison__grid">
      {/* Header row: one card per contract */}
      <div
        className="contract-comparison__header-row"
        style={{ gridTemplateColumns: `repeat(${summaries.length}, 1fr)` }}
      >
        {summaries.map((summary) => (
          <div key={summary.address} className="contract-comparison__contract-header">
            <p className="contract-comparison__contract-label">Contract</p>
            <code
              className="contract-comparison__contract-address"
              title={summary.address}
            >
              {summary.address}
            </code>
            <CopyButton value={summary.address} label="contract address" size="sm" />
          </div>
        ))}
      </div>

      {/* Stats row */}
      <div className="contract-comparison__section-title">Activity totals</div>
      <div
        className="contract-comparison__stats-row"
        style={{ gridTemplateColumns: `repeat(${summaries.length}, 1fr)` }}
      >
        {summaries.map((summary) => {
          const activity = computeEventActivity(
            filteredEventsByContract.get(summary.address) ?? [],
            activityRange,
          );

          return (
            <div key={summary.address} className="contract-comparison__stat-block">
              <div className="contract-comparison__stat">
                <span className="contract-comparison__stat-label">Total events</span>
                <span className="contract-comparison__stat-value">
                  {summary.totalEvents.toLocaleString()}
                </span>
                <ActivityBar
                  count={summary.totalEvents}
                  max={maxEvents}
                  label={`${summary.totalEvents} total events for ${formatAddress(summary.address)}`}
                />
              </div>

              <div className="contract-comparison__stat">
                <span className="contract-comparison__stat-label">In-window events</span>
                <span className="contract-comparison__stat-value">
                  {activity.totalCount.toLocaleString()}
                </span>
              </div>

              <div className="contract-comparison__stat">
                <span className="contract-comparison__stat-label">Unique event types</span>
                <span className="contract-comparison__stat-value">
                  {summary.uniqueEventTypes.toLocaleString()}
                </span>
              </div>

              <div className="contract-comparison__stat">
                <span className="contract-comparison__stat-label">First event</span>
                <span className="contract-comparison__stat-value contract-comparison__stat-value--sm">
                  {summary.firstEventAt
                    ? formatTimestamp(summary.firstEventAt, timeZone)
                    : '—'}
                </span>
              </div>

              <div className="contract-comparison__stat">
                <span className="contract-comparison__stat-label">Last event</span>
                <span className="contract-comparison__stat-value contract-comparison__stat-value--sm">
                  {summary.lastEventAt
                    ? formatTimestamp(summary.lastEventAt, timeZone)
                    : '—'}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Event type breakdown */}
      {allEventTypes.length > 0 && (
        <>
          <div className="contract-comparison__section-title">Event type breakdown</div>
          <div className="contract-comparison__type-table-wrap">
            <table className="contract-comparison__type-table">
              <thead>
                <tr>
                  <th scope="col">Event type</th>
                  {summaries.map((s) => (
                    <th scope="col" key={s.address} title={s.address}>
                      {formatAddress(s.address)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {allEventTypes.map((name) => {
                  const counts = summaries.map(
                    (s) => s.eventTypeCounts.find((t) => t.name === name)?.count ?? 0,
                  );
                  const allSame = new Set(counts).size === 1;
                  return (
                    <tr
                      key={name}
                      className={allSame ? undefined : 'contract-comparison__type-row--diff'}
                    >
                      <th scope="row">
                        <code>{name}</code>
                      </th>
                      {counts.map((count, i) => (
                        <td key={summaries[i].address}>
                          {count > 0 ? count.toLocaleString() : <span aria-label="none">—</span>}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function ContractComparisonPage() {
  const allEvents = useEventStore((state) => state.events);
  const timeZone = useActiveTimeZone();

  const [selectedContracts, setSelectedContracts] = useState<string[]>([]);
  const [activityRange, setActivityRange] = useState<EventActivityRange>(
    DEFAULT_EVENT_ACTIVITY_RANGE,
  );
  const [dateRange, setDateRange] = useState<DateRange>({ from: '', to: '' });

  const allContracts = useMemo(
    () => Array.from(new Set(allEvents.map((e) => e.contractAddress))).sort(),
    [allEvents],
  );

  // Apply the date range filter to all events before computing summaries
  const periodEvents = useMemo(
    () => applyDateRangeToEvents(allEvents, dateRange),
    [allEvents, dateRange],
  );

  const filteredEventsByContract = useMemo(() => {
    const map = new Map<string, BlockchainEvent[]>();
    for (const address of selectedContracts) {
      map.set(
        address,
        periodEvents.filter((e) => e.contractAddress === address),
      );
    }
    return map;
  }, [periodEvents, selectedContracts]);

  const summaries = useMemo(
    () =>
      selectedContracts.map((address) =>
        buildContractSummary(address, filteredEventsByContract.get(address) ?? []),
      ),
    [selectedContracts, filteredEventsByContract],
  );

  const handleDateRangeChange = useCallback((next: DateRange) => {
    if (isDateRangeValid(next)) setDateRange(next);
    else if (next.from === '' && next.to === '') setDateRange(next);
  }, []);

  return (
    <main className="contract-comparison-page">
      <header className="contract-comparison__header">
        <div>
          <p className="contract-comparison__eyebrow">Multi-Contract Comparison</p>
          <h1>Compare Contract Activity</h1>
          <p className="contract-comparison__lead">
            Select two or more contracts to view their event activity side-by-side.
          </p>
        </div>
      </header>

      <section className="contract-comparison__controls" aria-label="Comparison controls">
        <ContractSelector
          allContracts={allContracts}
          selected={selectedContracts}
          onChange={setSelectedContracts}
        />

        <div className="contract-comparison__period-row">
          {/* Comparison period — activity chart window */}
          <div
            className="contract-comparison__range-group"
            role="group"
            aria-label="Activity time range"
          >
            <span className="contract-comparison__range-label">Activity window</span>
            {EVENT_ACTIVITY_RANGES.map((range) => (
              <button
                key={range}
                type="button"
                className={`contract-comparison__range-btn${range === activityRange ? ' contract-comparison__range-btn--active' : ''}`}
                aria-pressed={range === activityRange}
                onClick={() => setActivityRange(range)}
              >
                {range}
              </button>
            ))}
          </div>

          {/* Date range for the stats period */}
          <DateRangeFilter
            value={dateRange}
            onChange={handleDateRangeChange}
            label="Statistics period"
          />
        </div>
      </section>

      {selectedContracts.length < 2 ? (
        <EmptyState
          icon="📊"
          title="Select at least two contracts"
          message="Check two or more contracts above to compare their event activity."
        />
      ) : (
        <ComparisonGrid
          summaries={summaries}
          activityRange={activityRange}
          filteredEventsByContract={filteredEventsByContract}
          timeZone={timeZone}
        />
      )}
    </main>
  );
}
