# Historical Event Data Access Guide

This guide explains how to retrieve historical Notify-Chain event data from the listener, what data is available, and the limits you should plan around.

For recovering missing on-chain events from Stellar RPC (beyond the listener's in-memory window), see [../DATA_RECOVERY_EVENT_RECONCILIATION.md](../DATA_RECOVERY_EVENT_RECONCILIATION.md).

## Available Retrieval Options

| Option | Endpoint | Source | Best for |
|---|---|---|---|
| Recent event feed | `GET /api/events?limit=<n>` | Listener in-memory event registry | Polling the latest processed events |
| Ledger-range history | `GET /api/events/history?fromLedger=<n>&toLedger=<n>` | Listener in-memory event registry (filtered by ledger) | Fetching events the listener still has in memory for a known ledger window |
| Live stream (SSE) | `GET /api/events/stream` | Listener in-memory registry + live pushes | Near-real-time consumption with reconnect/cursor support |
| Notification history (delivery/search records) | `GET /api/notifications/history`, `GET /api/notifications/search` | Listener database/history services | Auditing notification processing/delivery records (not raw chain event replay) |

> **Important:** `GET /api/events` and `GET /api/events/history` read from the listener's **in-memory** event registry. They are not a full archival index of all chain history.

## Query Examples

### 1) Fetch recent events

```bash
curl -H "X-API-Key: $API_KEY" \
  "http://localhost:3000/api/events?limit=50"
```

Response shape (example):
```json
{
  "count": 120,
  "events": [
    {
      "eventId": "0000000123-0000000001",
      "contractAddress": "CABC...",
      "eventName": "notification_scheduled",
      "ledger": 123456,
      "type": "contract",
      "topic": ["notification_scheduled"],
      "value": "{...}",
      "txHash": "ab12...cd34",
      "receivedAt": 1766448000000
    }
  ]
}
```

- `count` is the total number of events currently held in the registry.
- `events` returns up to the requested limit (most recent retained events).

### 2) Fetch events by ledger range (historical window)

```bash
curl -H "X-API-Key: $API_KEY" \
  "http://localhost:3000/api/events/history?fromLedger=120000&toLedger=125000"
```

Response shape (example):
```json
{
  "count": 3,
  "startLedger": 120000,
  "endLedger": 125000,
  "events": [/* DisplayEvent records */]
}
```

Rules (enforced by the API):
- `fromLedger` and `toLedger` are **required**.
- Both must be integers, `>= 1`, and `<= 4,294,967,295`.
- `fromLedger` must be `<= toLedger`.
- Range width (`endLedger - fromLedger + 1`) must be `<= 10,000` ledgers (`MAX_LEDGER_RANGE`).

### 3) Stream events (SSE)

```bash
curl -N -H "X-API-Key: $API_KEY" \
  "http://localhost:3000/api/events/stream"
```

The stream emits:
- `ready` — initial snapshot
- `event` — live event
- `heartbeat` — keepalive
- `error` — stream error

Use this when you need near-real-time updates; persist checkpoints on the consumer side if you need replay/resume behavior.

## Ledger References Explained

| Field | Meaning | How to use it |
|---|---|---|
| `ledger` | Stellar/Soroban ledger sequence number where the event was emitted/recorded. | Primary key for time/range queries (`/api/events/history`). |
| `fromLedger` / `toLedger` | Inclusive ledger-sequence bounds for a history query. | Define the window to inspect; keep width <= 10,000. |
| `txHash` | Transaction hash containing the event. | Correlate with Horizon/Stellar explorers or downstream systems. |
| `eventId` | Listener/RPC event identifier. | Dedupe and correlate a specific event record. |
| `receivedAt` | Listener ingestion timestamp (ms since epoch). | Operational/debug timing; not the ledger close time. |
| `txMetadata.ledgerSequence` / `ledgerClosedAt` | Enriched transaction/ledger context (when available). | Prefer for chain-context display; may be missing/partial. |

**Ledger range semantics:** history queries are inclusive. A query with `fromLedger=100` and `toLedger=110` returns events whose `ledger` is between 100 and 110.

## Data Availability and Limitations

- **In-memory only (events endpoints):** the event registry is process-local. Events are lost on restart and are not a durable historical database.
- **Bounded retention:** registry entries are pruned by TTL (default 24 hours) and capped by max size (default 10,000 events). Per-contract retention overrides may apply.
- **Eviction under load:** when capacity is exceeded, oldest events are evicted.
- **Range cap:** `/api/events/history` rejects ranges wider than 10,000 ledgers to protect the service.
- **No guarantee of completeness for old ledgers:** if the listener was down, restarted, or the requested ledger is outside the retained window, the API may return partial or empty results.
- **RPC history is also limited:** for chain-level recovery, Stellar RPC retains history for a limited window (commonly ~7 days, provider-dependent). See [../DATA_RECOVERY_EVENT_RECONCILIATION.md](../DATA_RECOVERY_EVENT_RECONCILIATION.md).
- **Not the same as notification delivery history:** use `/api/notifications/history` or `/api/notifications/search` for delivery/audit-oriented records; use `/api/events*` for ingested contract event records.

## When You Need Deeper History

Use the reconciliation/backfill workflow when the in-memory registry is insufficient:
- Identify missing ledger ranges (monitoring/indexing health, DB/log gaps).
- Re-query RPC for the missing range (within RPC retention).
- Compare by event identity before re-ingesting.
- Use the project's backfill/reconciliation services where appropriate.

See: [../DATA_RECOVERY_EVENT_RECONCILIATION.md](../DATA_RECOVERY_EVENT_RECONCILIATION.md) and [../listener/docs/LEDGER_RANGE_BACKFILL.md](../listener/docs/LEDGER_RANGE_BACKFILL.md).
