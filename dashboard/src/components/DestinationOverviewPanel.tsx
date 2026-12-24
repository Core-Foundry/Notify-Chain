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
}
