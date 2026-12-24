# Contract Metadata Reference

This reference documents the contract-related metadata fields supported by the Notify-Chain listener and dashboard. It covers the monitored-contract configuration fields (source) and the event metadata fields exposed in the listener API / consumed by the dashboard.

Implementation sources:
- Listener config/types: `listener/src/config.ts`, `listener/src/types/index.ts`
- Listener event model: `listener/src/types/display-event.ts`, `listener/src/types/registry-event-input.ts`, `listener/src/types/transaction-metadata.ts`
- Dashboard event model: `dashboard/src/types/event.ts`

## 1. Monitored Contract Configuration Metadata

These fields define which contracts the listener monitors (loaded from `CONTRACT_ADDRESSES`).

| Field | Type | Required | Source | Used by | Notes |
|---|---|---:|---|---|---|
| `address` | `string` | Yes | `CONTRACT_ADDRESSES` env (JSON object form) or plain string entry | Listener ingestion/filtering, event records, dashboard display | Contract address to poll. In string form, the address itself is the value. |
| `events` | `string[]` | No | `CONTRACT_ADDRESSES` env (JSON object form) | Listener ingestion/filtering | Event-name filter for that contract. Omitted/empty means no explicit name filter (all polled events for the contract are processed). |
| `userId` | `string` | No | `CONTRACT_ADDRESSES` env (JSON object form) | Listener notification preference gating | Associates the contract config with a user for per-user preference checks. |
| `retentionPeriodMs` | `number` (ms) | No | `CONTRACT_ADDRESSES` env (JSON object form) | Listener event registry/retention | Per-contract event retention override (milliseconds). |
| `retentionDays` | `number` (days) | No | `CONTRACT_ADDRESSES` env (JSON object form) | Listener event registry/retention | Convenience per-contract retention override; converted to ms (`1 day = 86,400,000 ms`) when used. |

**Example (env):**
```env
CONTRACT_ADDRESSES='[{"address":"C...ABC","events":["notification_scheduled"],"userId":"user-1","retentionDays":7}]'
```

## 2. Event Record Metadata (Listener API / Dashboard)

The listener stores and serves `DisplayEvent` records (in-memory registry) via `GET /api/events` and `GET /api/events/history`. The dashboard consumes the same core fields.

| Field | Type | Required | Source | Listener | Dashboard | Notes |
|---|---|---:|---|---:|---:|---|
| `eventId` | `string` | Yes | Stellar RPC event (`id`) | Yes | Yes | Unique event identifier within the contract feed; used for dedupe/display. |
| `contractAddress` | `string` | Yes | Monitored contract config / RPC event contract | Yes | Yes | Contract that emitted the event. |
| `eventName` | `string \| null` | No (nullable) | Decoded topic[0] or subscriber-provided name | Yes | Yes | `null` when no name can be resolved. |
| `ledger` | `number` | Yes | Stellar RPC event ledger sequence | Yes | Yes | Ledger sequence where the event occurred. |
| `type` | `string` | Yes | Stellar RPC event type | Yes | Yes | Event type as reported by RPC (e.g. contract event type). |
| `topic` | `string[]` | Yes | Decoded `ScVal[]` topic (listener formats to strings) | Yes | Yes | Decoded topic segments; may be empty. |
| `value` | `string` | Yes | Decoded `ScVal` value (listener formats to string) | Yes | Yes | Decoded event value/payload rendered as a string. |
| `txHash` | `string` | No | Stellar RPC event tx hash | Yes | Yes | Omitted when unavailable. |
| `receivedAt` | `number` | Yes | Listener ingestion time (`Date.now()`, ms epoch) | Yes | Yes | When the listener stored the event (not chain close time). |
| `rawPayload` | `RawEventPayload` | No | Listener (preserved decoded snapshot) | Yes | No (not typed) | Original decoded payload preserved unmodified alongside enrichment. |
| `txMetadata` | `TransactionMetadata` | No | Listener transaction enrichment (best effort) | Yes | No (not typed) | Chain/transaction context; may be partial/unavailable. |

### Example (listener event record)
```json
{
  "eventId": "0000000123-0000000001",
  "contractAddress": "CABC...",
  "eventName": "notification_scheduled",
  "ledger": 123456,
  "type": "contract",
  "topic": ["notification_scheduled", "CABC..."],
  "value": "{\"ok\":true}",
  "txHash": "ab12...cd34",
  "receivedAt": 1766448000000
}
```

## 3. Transaction Metadata (`txMetadata`)

`txMetadata` is attached by the listener when available. It is best-effort: missing fields are represented as `null` and explained via `metadataStatus` / `missingFields` / `reason`.

| Field | Type | Required | Source | Notes |
|---|---|---:|---|---|
| `txHash` | `string \| null` | No (nullable) | RPC/event/lookup context | Transaction hash when available. |
| `ledgerSequence` | `number \| null` | No (nullable) | RPC/ledger context | Ledger containing the transaction. |
| `transactionIndex` | `number \| null` | No (nullable) | RPC transaction context | Position of tx within the ledger. |
| `operationIndex` | `number \| null` | No (nullable) | RPC operation context | Position of the emitting operation. |
| `operationType` | `string \| null` | No (nullable) | RPC operation context | e.g. `invoke_host_function`. |
| `sourceAccount` | `string \| null` | No (nullable) | RPC transaction context | Submitting account, when resolvable. |
| `ledgerClosedAt` | `string \| null` | No (nullable) | RPC ledger close time | Ledger close timestamp as reported by RPC. |
| `inSuccessfulContractCall` | `boolean \| null` | No (nullable) | RPC event/tx context | Whether the emitting call succeeded, when reported. |
| `metadataStatus` | `'complete' \| 'partial' \| 'unavailable'` | Yes (when `txMetadata` present) | Listener enrichment result | Completeness of metadata. |
| `missingFields` | `string[]` | Yes (when `txMetadata` present) | Listener enrichment result | Required metadata fields that could not be resolved. |
| `reason` | `string` | No | Listener enrichment result | Present when metadata is not complete. |

## 4. Raw Payload (`rawPayload`)

The raw decoded payload is preserved exactly as ingested (not mutated by metadata enrichment).

| Field | Type | Required | Source | Notes |
|---|---|---:|---|---|
| `eventId` | `string` | Yes | Ingested event | Mirrors event ID. |
| `contractAddress` | `string` | Yes | Ingested event | Mirrors contract address. |
| `eventName` | `string \| null` | No (nullable) | Ingested/decoded event | Mirrors resolved event name. |
| `ledger` | `number` | Yes | Ingested event | Mirrors ledger. |
| `type` | `string` | Yes | Ingested event | Mirrors event type. |
| `topic` | `string[]` | Yes | Decoded topic | Decoded topic snapshot. |
| `value` | `string` | Yes | Decoded value | Decoded value snapshot. |
| `txHash` | `string` | No | Ingested event | Included when available. |

## 5. Dashboard-Derived Notification Metadata

The dashboard derives notification lifecycle metadata from event names (client-side hydration). These fields are dashboard-facing and may not be present in the raw listener feed.

| Field | Type | Required | Source | Notes |
|---|---|---:|---|---|
| `notificationStatus` | `'active' \| 'expired' \| 'revoked'` | No | Dashboard hydration (`eventName` mapping) | Set for lifecycle events such as `notification_scheduled`, `notification_expired`, `notification_revoked`. |
| `relatedNotificationId` | `string` | No | Event relationship (dashboard logic) | Links status-transition events to the originating scheduled notification event when available. |
| `read` | `boolean` | No | Dashboard UI state | Local read/unread marker; defaults to false in UI. |

## Compatibility Notes

- Consumers should tolerate additive fields.
- Nullable/optional fields may be absent or `null` depending on RPC availability and event shape.
- The listener's in-memory event feed is normalized for display (`topic`/`value` are stringified); for contract-level semantic schemas, use [../CONTRACT_EVENT_REFERENCE.md](../CONTRACT_EVENT_REFERENCE.md).
