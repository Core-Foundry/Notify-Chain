# Dashboard User Handbook

This guide explains how to use the Notify-Chain dashboard (`dashboard/`) to monitor contract activity and manage notification workflows.

## What the dashboard is for

The dashboard is the operator-facing UI for:

- viewing recent on-chain events ingested by the listener
- checking listener/system health
- exploring notification activity and delivery-related views
- working with templates and webhook-related operator screens (when enabled)

The dashboard reads data from the listener HTTP API (default: `http://localhost:8787`).

## Prerequisites

1. Start the listener (it exposes the API the dashboard consumes).
2. Configure the dashboard environment.

```bash
cd dashboard
cp .env.example .env
npm install
npm run dev
```

Set `VITE_API_URL` in `dashboard/.env` to your listener base URL (for local dev: `http://localhost:8787`).

## Navigation and major sections

The exact panels available can evolve, but the main operator areas are:

### 1. Events / Explorer
- Shows contract events fetched from `GET /api/events`.
- Use filters/search controls (event type/contract/time where available) to narrow results.
- Open an event row/card to inspect payload details (IDs, ledger/tx metadata, event body).
- Use this view to confirm the listener is ingesting on-chain activity.

### 2. Health / Status
- Surfaces listener health from `GET /health` and related status endpoints.
- Use it to confirm:
  - Stellar RPC connectivity
  - database connectivity
  - event registry is updating
- If the dashboard shows stale/no data, check health first.

### 3. Notification activity
- Shows scheduled/processed notification activity exposed by the listener (history/metrics views).
- Use it to confirm deliveries were attempted and inspect failures/retries.
- For failed deliveries, pair this view with listener logs and the retry/dead-letter endpoints.

### 4. Templates / configuration views
- Template screens map to the listener template APIs.
- Use them to review or manage notification templates used by delivery flows.

## Common workflows

### Verify end-to-end ingestion
1. Open the dashboard and confirm `VITE_API_URL` points at the running listener.
2. Trigger or wait for a contract event on the configured network.
3. Check **Events/Explorer** for the new event.
4. If missing, open **Health/Status** and confirm `GET /health` is `ok`/not `error`.
5. Confirm listener `CONTRACT_ADDRESSES` includes the emitting contract.

### Investigate missing notifications
1. Confirm the event appears in **Events/Explorer**.
2. Check **Health/Status** for RPC/DB/Discord issues.
3. Review notification history/metrics in the dashboard.
4. Inspect listener logs (`LOG_LEVEL=debug` temporarily) for delivery errors.
5. If using Discord, verify webhook configuration (`DISCORD_WEBHOOK_URL` / `DISCORD_WEBHOOK_ID`).

### Check API connectivity manually
```bash
curl http://localhost:8787/health
curl http://localhost:8787/api/events?limit=10
```

## Screenshots / diagrams

Dashboard UI changes frequently; when adding screenshots for reviews or docs, place them under `docs/` (or a docs image folder) and reference them from this file. For architecture context, see:

- [`../SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md)
- [`../ARCHITECTURE_OVERVIEW.md`](../ARCHITECTURE_OVERVIEW.md)

## Troubleshooting

- **Dashboard loads but no events**: verify listener is running, `VITE_API_URL` is correct, and the browser can reach the listener (CORS/origin).
- **CORS errors in browser console**: set `EVENTS_API_CORS_ORIGIN` in `listener/.env` to the dashboard origin (e.g. `http://localhost:5173`).
- **Health shows degraded/error**: check `STELLAR_RPC_URL`, DB path permissions, and Discord webhook settings.

## Related docs

- [Listener Configuration](./LISTENER-CONFIGURATION.md)
- [Notification Flow](./NOTIFICATION-FLOW.md)
- [API Error Reference](./API_ERROR_REFERENCE.md)
- [Dashboard README](../dashboard/README.md)
