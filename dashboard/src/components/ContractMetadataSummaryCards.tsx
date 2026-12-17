import { useMemo } from 'react';
import type { BlockchainEvent } from '../types/event';
import { summarizeContract, type ContractMetadata } from '../utils/contractMetadata';
import { formatTimestamp } from '../utils/formatTime';
import { useActiveTimeZone } from '../store/timezoneStore';
import { CopyButton } from './CopyButton';
import { EXTERNAL_LINK_PROPS } from '../utils/explorerLinks';

export interface ContractMetadataSummaryCardsProps {
  address: string;
  events?: readonly BlockchainEvent[];
  metadata?: ContractMetadata | null;
  /** Overrides the configured network (used by tests). */
  network?: string | null;
}

const UNAVAILABLE = 'Not available';

/**
 * Three summary cards for a contract: identifiers, available metadata and
 * activity. Missing metadata renders as an explicit "Not available" rather
 * than breaking the layout (#1299).
 */
export function ContractMetadataSummaryCards({
  address,
  events = [],
  metadata,
  network,
}: ContractMetadataSummaryCardsProps) {
  const timeZone = useActiveTimeZone();
  const summary = useMemo(
    () => summarizeContract(address, events, metadata, network),
    [address, events, metadata, network],
  );
  const { activity } = summary;

  return (
    <section className="contract-cards" aria-label="Contract summary">
      <article className="contract-cards__card" aria-labelledby="contract-card-identifiers">
        <h2 id="contract-card-identifiers" className="contract-cards__title">
          Identifiers
        </h2>
        <dl className="contract-cards__list">
          <div>
            <dt>Contract ID</dt>
            <dd title={summary.address}>
              <code>{summary.shortAddress}</code>
              <CopyButton value={summary.address} label="contract ID" size="xs" />
            </dd>
          </div>
          <div>
            <dt>Explorer</dt>
            <dd>
              {summary.explorerUrl ? (
                <a href={summary.explorerUrl} {...EXTERNAL_LINK_PROPS}>
                  View contract on explorer
                </a>
              ) : (
                UNAVAILABLE
              )}
            </dd>
          </div>
        </dl>
      </article>

      <article className="contract-cards__card" aria-labelledby="contract-card-metadata">
        <h2 id="contract-card-metadata" className="contract-cards__title">
          Metadata
          <span className="contract-cards__count">
            {summary.availableFieldCount} of {summary.fields.length} available
          </span>
        </h2>
        <dl className="contract-cards__list">
          {summary.fields.map((field) => (
            <div key={field.key} data-field={field.key}>
              <dt>{field.label}</dt>
              <dd
                className={field.value === null ? 'contract-cards__missing' : undefined}
                title={field.value ?? undefined}
              >
                {field.value ?? UNAVAILABLE}
              </dd>
            </div>
          ))}
        </dl>
      </article>

      <article className="contract-cards__card" aria-labelledby="contract-card-activity">
        <h2 id="contract-card-activity" className="contract-cards__title">
          Activity
        </h2>
        {activity.totalEvents === 0 ? (
          <p className="contract-cards__missing">No activity recorded for this contract yet.</p>
        ) : (
          <dl className="contract-cards__list">
            <div>
              <dt>Total events</dt>
              <dd>{activity.totalEvents.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Event types</dt>
              <dd>{activity.uniqueEventTypes.toLocaleString()}</dd>
            </div>
            <div>
              <dt>First event</dt>
              <dd>
                {activity.firstEventAt !== null ? formatTimestamp(activity.firstEventAt, timeZone) : UNAVAILABLE}
              </dd>
            </div>
            <div>
              <dt>Last event</dt>
              <dd>
                {activity.lastEventAt !== null ? formatTimestamp(activity.lastEventAt, timeZone) : UNAVAILABLE}
                {activity.lastEventName ? ` (${activity.lastEventName})` : ''}
              </dd>
            </div>
            {activity.topEventTypes.length > 0 && (
              <div>
                <dt>Top events</dt>
                <dd>{activity.topEventTypes.map((t) => `${t.name} ×${t.count}`).join(', ')}</dd>
              </div>
            )}
          </dl>
        )}
      </article>
    </section>
  );
}
