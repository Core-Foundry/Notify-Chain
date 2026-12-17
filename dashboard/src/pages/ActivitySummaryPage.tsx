import { useEffect, useMemo, useState } from 'react';
import { useEventStore } from '../store/eventStore';
import { fetchEvents } from '../services/eventsApi';
import { generateMockEvents } from '../utils/eventData';
import { downloadBlob } from '../utils/notificationExport';

const API_URL = import.meta.env.VITE_EVENTS_API_URL ?? 'http://localhost:8787/api/events';

type Period = '24h' | '7d' | '30d' | 'all';

const PERIOD_MS: Record<Exclude<Period, 'all'>, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

function inPeriod(receivedAt: number, period: Period, now: number): boolean {
  if (period === 'all') return true;
  return receivedAt >= now - PERIOD_MS[period];
}

export function ActivitySummaryPage() {
  const events = useEventStore((s) => s.events);
  const setEvents = useEventStore((s) => s.setEvents);
  const setError = useEventStore((s) => s.setError);
  const markSyncSuccess = useEventStore((s) => s.markSyncSuccess);
  const markSyncFailure = useEventStore((s) => s.markSyncFailure);
  const [period, setPeriod] = useState<Period>('24h');
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (events.length > 0) return;
    let cancelled = false;
    setIsLoading(true);
    fetchEvents(API_URL)
      .then((remote) => {
        if (cancelled) return;
        setEvents(remote);
        setError(null);
        markSyncSuccess();
      })
      .catch((e) => {
        if (cancelled) return;
        setEvents(generateMockEvents(500));
        const msg = e instanceof Error ? e.message : String(e);
        setError(`Listener API unavailable (${msg}) — showing mock events for demo.`);
        markSyncFailure(msg);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [events.length, markSyncFailure, markSyncSuccess, setError, setEvents]);

  const now = Date.now();
  const summary = useMemo(() => {
    const scoped = events.filter((e) => inPeriod(e.receivedAt, period, now));
    const byType = new Map<string, number>();
    const byContract = new Map<string, number>();
    for (const e of scoped) {
      const type = e.eventName ?? e.type ?? 'unknown';
      byType.set(type, (byType.get(type) ?? 0) + 1);
      byContract.set(e.contractAddress, (byContract.get(e.contractAddress) ?? 0) + 1);
    }
    const contractRows = Array.from(byContract.entries())
      .map(([contractAddress, count]) => ({ contractAddress, count }))
      .sort((a, b) => b.count - a.count);
    const typeRows = Array.from(byType.entries())
      .map(([eventType, count]) => ({ eventType, count }))
      .sort((a, b) => b.count - a.count);
    return {
      period,
      generatedAt: new Date(now).toISOString(),
      totalEvents: scoped.length,
      uniqueContracts: byContract.size,
      uniqueEventTypes: byType.size,
      contractRows,
      typeRows,
    };
  }, [events, period, now]);

  const handleExport = () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadBlob(
      new Blob([JSON.stringify(summary, null, 2)], { type: 'application/json;charset=utf-8' }),
      `activity_summary_${period}_${stamp}.json`,
    );
  };

  return (
    <main className="activity-summary-page" style={{ padding: 16 }}>
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          alignItems: 'flex-start',
        }}
      >
        <div>
          <p className="event-explorer__eyebrow">Reporting</p>
          <h1>Activity Summary</h1>
          <p className="event-explorer__lead">
            Consolidated monitoring overview for the selected reporting period.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <label>
            <span style={{ marginRight: 8, fontSize: 13 }}>Period</span>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
              aria-label="Reporting period"
            >
              <option value="24h">Last 24 hours</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="all">All time</option>
            </select>
          </label>
          <button type="button" className="btn-secondary" onClick={handleExport}>
            Export summary
          </button>
        </div>
      </header>

      {isLoading && <p>Loading activity…</p>}

      <section
        aria-label="Summary totals"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
          margin: '16px 0',
        }}
      >
        <div className="contract-status-card">
          <div className="contract-status-card__address">Total events</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{summary.totalEvents}</div>
        </div>
        <div className="contract-status-card">
          <div className="contract-status-card__address">Active contracts</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{summary.uniqueContracts}</div>
        </div>
        <div className="contract-status-card">
          <div className="contract-status-card__address">Event types</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{summary.uniqueEventTypes}</div>
        </div>
      </section>

      <section aria-labelledby="contract-activity-heading" style={{ marginTop: 16 }}>
        <h2 id="contract-activity-heading">Contract activity</h2>
        {summary.contractRows.length === 0 ? (
          <p>No activity in the selected period.</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 8 }}>Contract</th>
                <th style={{ textAlign: 'right', padding: 8 }}>Events</th>
              </tr>
            </thead>
            <tbody>
              {summary.contractRows.slice(0, 20).map((row) => (
                <tr key={row.contractAddress}>
                  <td style={{ padding: 8, fontFamily: 'monospace', wordBreak: 'break-all' }}>
                    {row.contractAddress}
                  </td>
                  <td style={{ padding: 8, textAlign: 'right' }}>{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="type-activity-heading" style={{ marginTop: 16 }}>
        <h2 id="type-activity-heading">Event totals by type</h2>
        {summary.typeRows.length === 0 ? (
          <p>No activity in the selected period.</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 8 }}>Event type</th>
                <th style={{ textAlign: 'right', padding: 8 }}>Count</th>
              </tr>
            </thead>
            <tbody>
              {summary.typeRows.map((row) => (
                <tr key={row.eventType}>
                  <td style={{ padding: 8 }}>{row.eventType}</td>
                  <td style={{ padding: 8, textAlign: 'right' }}>{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
