# External Integration Architecture Guide

This guide explains how external systems integrate with Notify-Chain. It covers the supported entry points, which component owns each responsibility, end-to-end data flows, and current limitations.

For endpoint-level request/response details, see [../listener/API.md](../listener/API.md), [../listener/API_CONTRACT_EVENT_REFERENCE.md](../listener/API_CONTRACT_EVENT_REFERENCE.md), and [API_AUTHENTICATION_QUICKSTART.md](./API_AUTHENTICATION_QUICKSTART.md).

## Integration Surfaces

| Surface | Direction | Entry point | Primary owner | Use when |
|---|---|---|---|---|
| Events REST API | External app -> Listener | `GET /api/events`, `GET /api/events/history` | `listener/src/api/events-server.ts` + `store/event-registry.ts` | Polling recent or ledger-range event data |
| Events SSE stream | External app -> Listener | `GET /api/events/stream` | `listener/src/api/event-stream.ts` | Near-real-time event consumption without polling |
| Notification/history APIs | External app -> Listener | `/api/notifications/*` (history/search/stats/delivery metrics) | `listener/src/api/events-server.ts` + history/metrics services | Querying delivery/search/operational history |
| Webhook/destination management APIs | External app -> Listener | `/api/webhooks/*`, `/api/destinations/*` | `listener/src/api/*webhook*`, `*destinations*` | Managing outbound destination configuration |
| Outbound webhook delivery | Listener -> External endpoint | Configured webhook/destination URL | `listener/src/services/webhook-delivery-service.ts`, retry/scheduler services | Receiving Notify-Chain notifications in your system |
| Discord delivery | Listener -> Discord | `DISCORD_WEBHOOK_URL` (config) | `listener/src/services/discord-notification.ts` | Sending notifications to a Discord channel |
| On-chain events (source) | Contract -> Listener | Soroban contract events over Stellar RPC | `contract/` emits; `listener/src/services/event-subscriber.ts` ingests | Producing the source events Notify-Chain distributes |

## Component Responsibilities

### Soroban contracts (`contract/`)
- Emit contract events as the source of truth for on-chain activity.
- Define event names/topics/payloads (see [../CONTRACT_EVENT_REFERENCE.md](../CONTRACT_EVENT_REFERENCE.md)).

### Listener (`listener/`)
- **Ingestion:** `services/event-subscriber.ts` polls Stellar RPC (`@stellar/stellar-sdk`) for configured contract addresses.
- **Normalization & in-memory feed:** `store/event-registry.ts` converts `ScVal` topics/values into display-safe strings and stores recent events (bounded by max size and TTL).
- **Persistence/operations:** SQLite-backed services store scheduled notifications, delivery history, templates, idempotency keys, audit/metrics data as configured.
- **HTTP API:** `api/events-server.ts` exposes read/management endpoints for consumers and the dashboard.
- **Delivery:** Discord and webhook delivery services send outbound notifications; retry/scheduler components handle deferred/retry work.
- **Security/validation:** API-key auth (`api/api-key-auth.ts`), CORS validation, request validation/body limits, and SSRF protections for webhook destinations.

### Dashboard (`dashboard/`)
- Consumes listener APIs/SSE (`services/eventsApi.ts`, `services/eventStream.ts`) for operator visibility.
- Not an integration ingress for third-party systems (use listener APIs instead).

## Data Flow Examples

### 1) External consumer polls events (pull)
1. A contract emits an event on Stellar.
2. `EventSubscriber` polls RPC and ingests matching events.
3. `EventRegistry` dedupes by `(contractAddress, eventId)` and stores a `DisplayEvent`.
4. The consumer calls `GET /api/events?limit=50` (or `/api/v1/events` when versioned prefix is used).
5. Listener returns the current in-memory event list (`count` + `events`).

Example:
```bash
curl -H "X-API-Key: $API_KEY" \
  "http://localhost:3000/api/events?limit=20"
```

### 2) External consumer streams events (push over SSE)
1. Steps 1-3 above occur.
2. Consumer opens `GET /api/events/stream`.
3. Listener emits SSE frames: `ready` (snapshot), `event` (live), `heartbeat` (keepalive), `error`.
4. Consumer reconnects using the `Last-Event-ID` / cursor behavior supported by the stream.

Example:
```bash
curl -N -H "X-API-Key: $API_KEY" \
  "http://localhost:3000/api/events/stream"
```

### 3) Listener delivers to an external webhook (outbound)
1. A notification is scheduled/processed by listener services.
2. Delivery service resolves the destination (webhook URL/config) and builds the HTTP request.
3. `webhook-delivery-service` POSTs JSON to the destination; SSRF-unsafe targets are blocked.
4. On failure, retry policy/scheduler records attempts and retries according to configuration.
5. Delivery/history APIs expose outcome for operators/consumers.

## Supported Notification Channels

| Channel | Config / integration point | Notes |
|---|---|---|
| Discord webhook | `DISCORD_WEBHOOK_URL` / Discord config | Built-in outbound provider (`DiscordNotificationService`) |
| HTTP webhook destination | Webhook/destination APIs and configured destination URLs | Generic outbound HTTP POST integration; validated for SSRF safety |
| Dashboard/UI (read model) | `/api/events`, `/api/events/stream` | Consumption channel for humans/operators, not an outbound push provider |

> The codebase also contains notification provider abstractions (e.g. console/provider interfaces) used for internal/testing/extensibility; external production integrations should use the supported HTTP/Discord channels and the documented APIs.

## Authentication, Versioning, and Compatibility

- **Auth:** protected endpoints require `X-API-Key` (see [API_AUTHENTICATION_QUICKSTART.md](./API_AUTHENTICATION_QUICKSTART.md)).
- **CORS:** configure `API_CORS_ORIGIN` for browser-based consumers.
- **Versioning:** the API supports versioned routing/compatibility (`/api/v1/...`) and a version catalog endpoint (`GET /api/version`); see [api-versioning.md](./api-versioning.md).

## Integration Limitations

- **In-memory event feed is bounded:** `/api/events` and `/api/events/history` serve the in-process registry, which is capped by max events and TTL (expired/evicted events are no longer available from that feed).
- **History range is constrained:** `/api/events/history` requires `fromLedger` and `toLedger` and rejects invalid or oversized ranges (`MAX_LEDGER_RANGE` is enforced).
- **Not a full historical index:** for deep historical recovery/reconciliation, use RPC retention/backfill workflows ([../DATA_RECOVERY_EVENT_RECONCILIATION.md](../DATA_RECOVERY_EVENT_RECONCILIATION.md)).
- **Delivery is at-least-once in practice:** consumers should handle duplicate deliveries/events idempotently (dedupe by event/notification identifiers).
- **Outbound webhook targets are restricted:** unsafe/internal destinations may be rejected by SSRF validation.
- **Channel support is limited to implemented providers:** custom channels require extending the listener provider/delivery implementation (see [NOTIFICATION_PROVIDER_EXTENSION_GUIDE.md](./NOTIFICATION_PROVIDER_EXTENSION_GUIDE.md)).
- **Schema/field evolution:** consumers should tolerate additive fields and follow the event/API reference docs when upgrading.

## Related References

- [API_AUTHENTICATION_QUICKSTART.md](./API_AUTHENTICATION_QUICKSTART.md)
- [../listener/API_USAGE_COOKBOOK.md](../listener/API_USAGE_COOKBOOK.md)
- [NOTIFICATION_PROVIDER_EXTENSION_GUIDE.md](./NOTIFICATION_PROVIDER_EXTENSION_GUIDE.md)
- [../DATA_RECOVERY_EVENT_RECONCILIATION.md](../DATA_RECOVERY_EVENT_RECONCILIATION.md)
- [../ARCHITECTURE_OVERVIEW.md](../ARCHITECTURE_OVERVIEW.md)
