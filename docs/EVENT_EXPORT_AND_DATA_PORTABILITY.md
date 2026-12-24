# Event Export and Data Portability

How to move NotifyChain event and notification data into reporting, archival or analytics systems.

## 1. Supported export formats

| Surface | Formats | Data | Notes |
|---------|---------|------|-------|
| Admin REST API `GET /api/admin/export` | `json`, `csv` | `notifications`, `events`, `all` | Paginated (`limit` ≤ 10,000, `offset`) |
| CLI ([`listener/src/scripts/export-data.ts`](../listener/src/scripts/export-data.ts)) | `json`, `csv` | same as API | For offline/batch runs |
| Dashboard Notification Search → **Export** | `json`, `csv` | notifications matching current filters | See [NOTIFICATION_EXPORT_FORMAT.md](NOTIFICATION_EXPORT_FORMAT.md) |
| Listener events API `GET /api/events` | JSON | events | Suited to incremental extraction |

PDF appears in the Export History page UI only as sample/mock data; it is **not** a supported format.

## 2. Examples

```bash
# All events as JSON for one contract and date range
curl -H "X-API-Key: $ADMIN_KEY" -H "Accept: application/json" \
  "http://localhost:8787/api/admin/export?type=events&format=json&contractAddress=C...&fromDate=2026-08-01T00:00:00Z&toDate=2026-09-01T00:00:00Z" \
  -o events.json

# Failed notifications as CSV
curl -H "X-API-Key: $ADMIN_KEY" -H "Accept: text/csv" \
  "http://localhost:8787/api/admin/export?type=notifications&format=csv&status=FAILED" -o failed.csv

# Page through a large set (10,000 rows per page)
for off in 0 10000 20000; do
  curl -s -H "X-API-Key: $ADMIN_KEY" \
    "http://localhost:8787/api/admin/export?type=events&format=json&limit=10000&offset=$off" -o events-$off.json
done
```

Load into analytics tools:
```bash
jq -r '.events[] | [.event_id,.contract_address,.ledger_number,.tx_hash,.event_type,.processed_at,.status] | @csv' events.json > events.csv
sqlite3 analytics.db ".mode csv" ".import events.csv events_staging"
```

Full CLI flags, the JSON envelope and CSV columns: [DATA_EXPORT_UTILITY.md](DATA_EXPORT_UTILITY.md).

## 3. Field meanings (events)

| Field | Meaning |
|-------|---------|
| `event_id` | Unique Soroban RPC event identifier |
| `contract_address` | Emitting contract (`C…`) |
| `fingerprint` | `contract_address:event_id`; dedupe key |
| `ledger_number` | Ledger sequence containing the event |
| `tx_hash` | Transaction hash on Stellar (look up in Horizon/explorer) |
| `event_type` | Event category (e.g. `contract`) |
| `processed_at` | When the listener ingested it (ISO 8601 UTC) — not chain time |
| `status` | `PROCESSED`, `SKIPPED`, `ERROR` |
| `notification_sent` | `1`/`0`: whether a notification was dispatched |
| `is_reorg_duplicate`, `reorg_detection_count`, `last_redetected_at` | Reorg re-detection bookkeeping |
| `error_reason` | Ingestion failure details, else `null` |

Notification fields (`notification_type`, `target_recipient`, `status`, `retry_count`, `priority`, `payload`, `metadata`, `last_error`, …) are defined in DATA_EXPORT_UTILITY.md §3.

## 4. Recommended extraction approach

1. **Backfill:** export by `fromDate`/`toDate` windows, paginating with `limit`/`offset`.
2. **Incremental:** repeat with `fromDate` = the previous run's maximum `processed_at`; upsert on `fingerprint` (or `event_id` + `contract_address`) so overlap and reorg duplicates are harmless.
3. **Archival:** store the JSON envelope unmodified (`metadata.exportedAt`, `version`, `filtersApplied` document provenance) and checksum the file.
4. **Reconciliation:** compare counts against `metadata.totalEvents`; use `tx_hash` to verify against the chain ([DATA_RECOVERY_EVENT_RECONCILIATION.md](../DATA_RECOVERY_EVENT_RECONCILIATION.md)).

## 5. Limitations

- **Redaction by default:** webhook URLs, API keys and similar payload values appear as `[REDACTED]`. `includeSensitive=true` unmasks them — use only for offline, secured handling.
- **Page cap:** 10,000 records per request; no streaming or cursor, so offset paging over data that is still changing can skip or repeat rows. Use date windows plus dedupe.
- **Not a ledger copy:** data is what the listener indexed. Events outside its retention/ingestion window, or skipped/errored, are incomplete; the chain is the source of truth.
- **Timestamps:** UTC ISO 8601, ingestion-time based; `payload`/`metadata` are JSON (embedded object in the admin export; a JSON-encoded string in the dashboard export and CSV cells), so downstream parsers must handle both.
- **CSV is flat:** nested payloads are serialised into a single cell; prefer JSON for lossless transfer.
- **Dashboard export** covers notifications only (not events), and only rows matching the applied filters.
- **Admin access** is required; the endpoint is not meant for end-user self-service.
- **No import:** exports are for outbound portability; there is no round-trip restore format. For restore use [DATABASE_BACKUP_RESTORE.md](DATABASE_BACKUP_RESTORE.md).
