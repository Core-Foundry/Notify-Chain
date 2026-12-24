import { useId, useMemo, useState, type FormEvent } from 'react';
import type { BlockchainEvent } from '../types/event';
import { buildEventDetailHash } from '../utils/eventUrlState';
import { formatTimestamp } from '../utils/formatTime';
import { findEventsByTxHash, shortenTxHash, validateTxHash } from '../utils/txHashSearch';
import { WatchlistBadge } from './WatchlistControls';

interface TransactionHashSearchProps {
  events: readonly BlockchainEvent[];
  /** Pre-fills and runs a search (e.g. from a shared link). */
  initialQuery?: string;
}

type SearchState =
  | { status: 'idle' }
  | { status: 'invalid'; error: string }
  | { status: 'done'; hash: string };

function initialState(query: string | undefined): SearchState {
  if (!query) return { status: 'idle' };
  const validation = validateTxHash(query);
  return validation.valid
    ? { status: 'done', hash: validation.hash }
    : { status: 'invalid', error: validation.error };
}

/**
 * Dedicated Stellar transaction hash search across loaded event records
 * (#1285). Input is validated with specific, actionable messages; matching
 * events link straight to their event detail view.
 */
export function TransactionHashSearch({ events, initialQuery }: TransactionHashSearchProps) {
  const id = useId();
  const [query, setQuery] = useState(initialQuery ?? '');
  const [state, setState] = useState<SearchState>(() => initialState(initialQuery));

  const results = useMemo(
    () => (state.status === 'done' ? findEventsByTxHash(events, state.hash) : []),
    [events, state],
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validation = validateTxHash(query);
    setState(
      validation.valid
        ? { status: 'done', hash: validation.hash }
        : { status: 'invalid', error: validation.error },
    );
  };

  const inputId = `${id}-hash`;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  return (
    <section className="tx-search" aria-labelledby={`${id}-title`}>
      <header className="tx-search__header">
        <h2 id={`${id}-title`}>Transaction Hash Search</h2>
        <p>Find every event emitted by a Stellar transaction.</p>
      </header>

      <form className="tx-search__form" role="search" onSubmit={handleSubmit} noValidate>
        <label htmlFor={inputId}>Transaction hash</label>
        <div className="tx-search__row">
          <input
            id={inputId}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="64-character hex hash"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={state.status === 'invalid' ? true : undefined}
            aria-describedby={state.status === 'invalid' ? `${errorId} ${hintId}` : hintId}
          />
          <button type="submit">Search</button>
        </div>
        <p id={hintId} className="tx-search__hint">
          64 hexadecimal characters (0–9, a–f). Letter case and a leading “0x” are ignored.
        </p>
        {state.status === 'invalid' && (
          <p id={errorId} className="tx-search__error" role="alert">
            {state.error}
          </p>
        )}
      </form>

      {state.status === 'done' && (
        <div className="tx-search__results" aria-live="polite">
          {results.length === 0 ? (
            <div className="tx-search__empty">
              <p className="tx-search__empty-title">
                No events found for transaction <code>{shortenTxHash(state.hash)}</code>
              </p>
              <p>
                The transaction may not have emitted contract events, may belong to another network,
                or its events have not been indexed yet. You can still{' '}
                <a href="#transaction-trace">inspect the transaction trace</a>.
              </p>
            </div>
          ) : (
            <>
              <p className="tx-search__count">
                {results.length} {results.length === 1 ? 'event' : 'events'} from transaction{' '}
                <code title={state.hash}>{shortenTxHash(state.hash)}</code>
              </p>
              <ol className="tx-search__list" aria-label="Matching events">
                {results.map((event) => {
                  const name = event.eventName ?? event.type;
                  return (
                    <li key={event.eventId} className="tx-search__item">
                      <div className="tx-search__item-main">
                        <a
                          className="tx-search__event-link"
                          href={`#${buildEventDetailHash(event.eventId)}`}
                          aria-label={`View details for ${name} (event ${event.eventId})`}
                        >
                          {name}
                        </a>
                        <span className="tx-search__meta">
                          Ledger {event.ledger.toLocaleString('en-US')} ·{' '}
                          {formatTimestamp(event.receivedAt)}
                        </span>
                      </div>
                      <div className="tx-search__contract">
                        <code title={event.contractAddress}>{event.contractAddress}</code>
                        <WatchlistBadge address={event.contractAddress} />
                      </div>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </div>
      )}
    </section>
  );
}
