import { useId, useMemo, useState } from 'react';
import type { BlockchainEvent } from '../types/event';
import {
  compareEvents,
  formatPayloadForDisplay,
  type DiffEntry,
  type DiffKind,
} from '../utils/eventDiff';
import { buildEventDetailHash } from '../utils/eventUrlState';
import { WatchlistBadge } from './WatchlistControls';

/** Payload rows rendered before the user asks for the rest. */
export const PAYLOAD_ROW_LIMIT = 200;

const KIND_LABELS: Record<DiffKind, string> = {
  unchanged: 'Unchanged',
  changed: 'Changed',
  added: 'Only in B',
  removed: 'Only in A',
};

interface EventPairComparisonProps {
  events: readonly BlockchainEvent[];
  /** Pre-selected event ids (e.g. from a shared link or tests). */
  initialLeftId?: string;
  initialRightId?: string;
}

function optionLabel(event: BlockchainEvent): string {
  const name = event.eventName ?? event.type;
  return `${name} · ledger ${event.ledger} · ${event.eventId}`;
}

function DiffValue({ value }: { value: string | undefined }) {
  if (value === undefined) {
    return <span className="event-pair__absent">(absent)</span>;
  }
  if (value === '') {
    return <span className="event-pair__absent">(empty)</span>;
  }
  return <span className="event-pair__value-text">{value}</span>;
}

function DiffTable({
  caption,
  entries,
  differencesOnly,
  limit,
}: {
  caption: string;
  entries: readonly DiffEntry[];
  differencesOnly: boolean;
  limit?: number;
}) {
  const visible = differencesOnly ? entries.filter((entry) => entry.kind !== 'unchanged') : entries;
  const shown = limit === undefined ? visible : visible.slice(0, limit);

  if (visible.length === 0) {
    return (
      <p className="event-pair__no-diff">
        {differencesOnly ? `No differences in ${caption.toLowerCase()}.` : 'No fields.'}
      </p>
    );
  }

  return (
    <div className="event-pair__table-scroll">
      <table className="event-pair__table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Event A</th>
            <th scope="col">Event B</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((entry) => (
            <tr
              key={entry.path}
              className={`event-pair__row event-pair__row--${entry.kind}`}
              data-kind={entry.kind}
              data-path={entry.path}
            >
              <th scope="row">
                <code>{entry.path}</code>
              </th>
              <td className="event-pair__cell event-pair__cell--left">
                <DiffValue value={entry.left} />
              </td>
              <td className="event-pair__cell event-pair__cell--right">
                <DiffValue value={entry.right} />
              </td>
              <td>
                <span className={`event-pair__kind event-pair__kind--${entry.kind}`}>
                  {KIND_LABELS[entry.kind]}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PayloadPane({
  label,
  event,
  wrap,
}: {
  label: string;
  event: BlockchainEvent;
  wrap: boolean;
}) {
  const text = useMemo(() => formatPayloadForDisplay(event.value), [event.value]);
  return (
    <figure className="event-pair__pane">
      <figcaption>
        <span className="event-pair__pane-label">{label}</span>{' '}
        <a href={`#${buildEventDetailHash(event.eventId)}`}>{event.eventName ?? event.type}</a>{' '}
        <WatchlistBadge address={event.contractAddress} />
      </figcaption>
      <pre
        className={`event-pair__payload${wrap ? ' event-pair__payload--wrap' : ''}`}
        tabIndex={0}
        role="region"
        aria-label={`${label} payload`}
        data-testid={`payload-${label === 'Event A' ? 'a' : 'b'}`}
      >
        {text || '(empty payload)'}
      </pre>
    </figure>
  );
}

/**
 * Side-by-side comparison of two events (#1289). Users pick any two loaded
 * events; metadata and the JSON payload are diffed field by field and
 * differing fields are highlighted (changed / only in A / only in B). Large
 * payloads stay readable: the raw panes scroll independently with optional
 * wrapping, and long field lists are paged behind a "show all" control.
 */
export function EventPairComparison({
  events,
  initialLeftId = '',
  initialRightId = '',
}: EventPairComparisonProps) {
  const id = useId();
  const [leftId, setLeftId] = useState(initialLeftId);
  const [rightId, setRightId] = useState(initialRightId);
  const [differencesOnly, setDifferencesOnly] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [showRawPayloads, setShowRawPayloads] = useState(true);
  const [showAllPayloadRows, setShowAllPayloadRows] = useState(false);

  const byId = useMemo(() => new Map(events.map((event) => [event.eventId, event])), [events]);
  const left = byId.get(leftId);
  const right = byId.get(rightId);

  const comparison = useMemo(
    () => (left && right ? compareEvents(left, right) : null),
    [left, right],
  );

  const options = useMemo(
    () => [...events].sort((a, b) => b.receivedAt - a.receivedAt),
    [events],
  );

  const swap = () => {
    setLeftId(rightId);
    setRightId(leftId);
  };

  const payloadVisibleCount = comparison
    ? (differencesOnly
        ? comparison.payload.filter((entry) => entry.kind !== 'unchanged')
        : comparison.payload
      ).length
    : 0;
  const payloadLimit = showAllPayloadRows ? undefined : PAYLOAD_ROW_LIMIT;

  return (
    <section className="event-pair" aria-labelledby={`${id}-title`}>
      <header className="event-pair__header">
        <h2 id={`${id}-title`}>Compare Two Events</h2>
        <p>Select two events to inspect their metadata and payloads side by side.</p>
      </header>

      <div className="event-pair__pickers">
        <div className="event-pair__picker">
          <label htmlFor={`${id}-left`}>Event A</label>
          <select
            id={`${id}-left`}
            value={leftId}
            onChange={(event) => setLeftId(event.target.value)}
          >
            <option value="">Select an event…</option>
            {options.map((event) => (
              <option key={event.eventId} value={event.eventId}>
                {optionLabel(event)}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="event-pair__swap"
          onClick={swap}
          disabled={!leftId && !rightId}
          aria-label="Swap events A and B"
        >
          ⇄
        </button>
        <div className="event-pair__picker">
          <label htmlFor={`${id}-right`}>Event B</label>
          <select
            id={`${id}-right`}
            value={rightId}
            onChange={(event) => setRightId(event.target.value)}
          >
            <option value="">Select an event…</option>
            {options.map((event) => (
              <option key={event.eventId} value={event.eventId}>
                {optionLabel(event)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!comparison ? (
        <p className="event-pair__prompt">
          {events.length < 2
            ? 'At least two events are needed for a comparison.'
            : 'Choose an event for both A and B to see the comparison.'}
        </p>
      ) : (
        <>
          {leftId === rightId && (
            <p className="event-pair__notice" role="status">
              The same event is selected on both sides, so every field matches.
            </p>
          )}

          <p className="event-pair__summary" aria-live="polite">
            {comparison.summary.changed} changed · {comparison.summary.removed} only in A ·{' '}
            {comparison.summary.added} only in B · {comparison.summary.unchanged} unchanged
          </p>

          <div className="event-pair__controls">
            <label>
              <input
                type="checkbox"
                checked={differencesOnly}
                onChange={(event) => setDifferencesOnly(event.target.checked)}
              />{' '}
              Show differences only
            </label>
            <label>
              <input
                type="checkbox"
                checked={wrap}
                onChange={(event) => setWrap(event.target.checked)}
              />{' '}
              Wrap long lines
            </label>
            <button
              type="button"
              aria-expanded={showRawPayloads}
              onClick={() => setShowRawPayloads((current) => !current)}
            >
              {showRawPayloads ? 'Hide raw payloads' : 'Show raw payloads'}
            </button>
          </div>

          <h3 className="event-pair__section-title">Metadata</h3>
          <DiffTable
            caption="Metadata"
            entries={comparison.metadata}
            differencesOnly={differencesOnly}
          />

          <h3 className="event-pair__section-title">
            Payload fields
            {!(comparison.payloadIsJson.left && comparison.payloadIsJson.right) && (
              <span className="event-pair__note"> (compared as text — not valid JSON)</span>
            )}
          </h3>
          <DiffTable
            caption="Payload fields"
            entries={comparison.payload}
            differencesOnly={differencesOnly}
            limit={payloadLimit}
          />
          {payloadLimit !== undefined && payloadVisibleCount > payloadLimit && (
            <button
              type="button"
              className="event-pair__show-all"
              onClick={() => setShowAllPayloadRows(true)}
            >
              Show all {payloadVisibleCount.toLocaleString('en-US')} payload fields
            </button>
          )}

          {showRawPayloads && left && right && (
            <div className="event-pair__panes">
              <PayloadPane label="Event A" event={left} wrap={wrap} />
              <PayloadPane label="Event B" event={right} wrap={wrap} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
