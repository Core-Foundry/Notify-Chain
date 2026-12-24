import { useId, useMemo, useState, type FormEvent } from 'react';
import type { BlockchainEvent } from '../types/event';
import { useWatchlistStore, validateContractAddress } from '../store/watchlistStore';
import { formatTimestamp } from '../utils/formatTime';
import { WatchlistToggleButton } from './WatchlistControls';

interface ContractActivity {
  eventCount: number;
  lastEventAt: number | null;
}

function summarizeContracts(events: readonly BlockchainEvent[]): Map<string, ContractActivity> {
  const activity = new Map<string, ContractActivity>();
  for (const event of events) {
    if (!event.contractAddress) continue;
    const current = activity.get(event.contractAddress) ?? { eventCount: 0, lastEventAt: null };
    const receivedAt = Number.isFinite(event.receivedAt) ? event.receivedAt : null;
    activity.set(event.contractAddress, {
      eventCount: current.eventCount + 1,
      lastEventAt:
        receivedAt === null
          ? current.lastEventAt
          : Math.max(current.lastEventAt ?? receivedAt, receivedAt),
    });
  }
  return activity;
}

function describeActivity(stats: ContractActivity | undefined): string {
  if (!stats) return 'No events loaded for this contract';
  const count = `${stats.eventCount.toLocaleString('en-US')} ${
    stats.eventCount === 1 ? 'event' : 'events'
  }`;
  return stats.lastEventAt === null
    ? count
    : `${count} · last ${formatTimestamp(stats.lastEventAt)}`;
}

function contractHref(address: string): string {
  return `#contract-detail?address=${encodeURIComponent(address)}`;
}

/**
 * Contract watchlist management (#1284): add contracts by address or from the
 * contracts seen in loaded events, review activity for each watched contract,
 * and remove entries. Watched contracts are marked across the dashboard.
 */
export function WatchlistPanel({ events }: { events: readonly BlockchainEvent[] }) {
  const id = useId();
  const entries = useWatchlistStore((state) => state.entries);
  const add = useWatchlistStore((state) => state.add);
  const remove = useWatchlistStore((state) => state.remove);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const activity = useMemo(() => summarizeContracts(events), [events]);
  const watched = new Set(entries.map((entry) => entry.address));
  const suggestions = [...activity.keys()].filter((address) => !watched.has(address)).sort();

  const addAddress = (address: string) => {
    const result = add(address);
    if (result === 'added') {
      setMessage(`${address} added to the watchlist.`);
      setError(null);
      return true;
    }
    setError(
      result === 'duplicate'
        ? 'That contract is already on your watchlist.'
        : 'The watchlist is full. Remove a contract before adding another.',
    );
    return false;
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = input.trim();
    // Contracts already seen in events are accepted as reported by the listener.
    const validation = activity.has(trimmed)
      ? ({ valid: true, address: trimmed } as const)
      : validateContractAddress(input);
    if (!validation.valid) {
      setError(validation.error);
      return;
    }
    if (addAddress(validation.address)) setInput('');
  };

  const inputId = `${id}-address`;
  const errorId = `${id}-error`;
  const listId = `${id}-suggestions`;

  return (
    <section className="watchlist" aria-labelledby={`${id}-title`}>
      <header className="watchlist__header">
        <h2 id={`${id}-title`}>Contract Watchlist</h2>
        <span className="watchlist__count">
          {entries.length} {entries.length === 1 ? 'contract' : 'contracts'}
        </span>
      </header>

      <form className="watchlist__form" onSubmit={handleSubmit} noValidate>
        <label htmlFor={inputId}>Contract address</label>
        <div className="watchlist__form-row">
          <input
            id={inputId}
            value={input}
            list={suggestions.length > 0 ? listId : undefined}
            onChange={(event) => {
              setInput(event.target.value);
              setError(null);
            }}
            placeholder="C… (56 characters)"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
          <button type="submit">Add to watchlist</button>
        </div>
        {suggestions.length > 0 && (
          <datalist id={listId}>
            {suggestions.map((address) => (
              <option key={address} value={address} />
            ))}
          </datalist>
        )}
        {error && (
          <p id={errorId} className="watchlist__error" role="alert">
            {error}
          </p>
        )}
      </form>

      <p className="sr-only" aria-live="polite">
        {message}
      </p>

      {entries.length === 0 ? (
        <div className="watchlist__empty">
          <p className="watchlist__empty-title">Your watchlist is empty</p>
          <p>
            Add contracts you monitor often: paste a contract address above, use the{' '}
            <strong>☆ Watch</strong> button on a contract&apos;s detail page, or pick one of the
            contracts seen in recent events below.
          </p>
        </div>
      ) : (
        <ul className="watchlist__list" aria-label="Watchlisted contracts">
          {entries.map((entry) => {
            const stats = activity.get(entry.address);
            return (
              <li key={entry.address} className="watchlist__item" data-watchlisted="true">
                <span className="watchlist__star" aria-hidden="true">
                  ★
                </span>
                <div className="watchlist__item-body">
                  <a className="watchlist__address" href={contractHref(entry.address)}>
                    <code>{entry.address}</code>
                  </a>
                  <span className="watchlist__meta">{describeActivity(stats)}</span>
                </div>
                <button
                  type="button"
                  className="watchlist__remove"
                  aria-label={`Remove ${entry.address} from watchlist`}
                  onClick={() => {
                    remove(entry.address);
                    setMessage(`${entry.address} removed from the watchlist.`);
                  }}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {suggestions.length > 0 && (
        <div className="watchlist__suggestions">
          <h3>Contracts in recent events</h3>
          <ul aria-label="Contracts in recent events">
            {suggestions.slice(0, 8).map((address) => (
              <li key={address}>
                <code title={address}>{address}</code>
                <WatchlistToggleButton address={address} compact />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
