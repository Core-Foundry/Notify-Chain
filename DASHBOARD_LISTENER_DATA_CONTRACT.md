# Dashboard-to-Listener Data Contract

This document is the reference for how the dashboard frontend consumes data from the listener API. It maps each dashboard service and type dependency to the listener endpoint that supplies it, documents the response envelope and payload shapes, explains field meanings and optionality, and provides JSON examples that match the current implementations.

- **Listener response envelope & handlers:** `listener/src/utils/response.ts`, `listener/src/api/events-server.ts`
- **Dashboard consumers:** `dashboard/src/services/eventsApi.ts`, `dashboard/src/services/activityApi.ts`, `dashboard/src/services/notificationSummaryApi.ts`, `dashboard/src/services/webhookApi.ts`, `dashboard/src/types/event.ts`

> **Contract rule:** the dashboard must treat every listener response as wrapped in the standard envelope (see [Response Envelope](#response-envelope)). Unwrapping is the responsibility of the service layer, not of components.

---

## Table of Contents

1. [Response Envelope](#response-envelope)
2. [Endpoint Overview](#endpoint-overview)
3. [Events API](#events-api)
4. [Activity Feed API](#activity-feed-api)
5. [Notification Summary & Schedule Stats API](#notification-summary--schedule-stats-api)
6. [Webhook Deliveries API](#webhook-deliveries-api)
7. [Event Stream (SSE)](#event-stream-sse)
8. [Dashboard Type Mapping](#dashboard-type-mapping)
9. [Field Reference & Optionality](#field-reference--optionality)
10. [Change Checklist](#change-checklist)

---

## Response Envelope

All JSON endpoints in `listener/src/api/events-server.ts` respond using the helpers in `listener/src/utils/response.ts`. There are two envelope shapes: a success envelope and an error envelope.

### Success envelope

```json
{
  "success": true,
  "data": { },
  "timestamp": "2025-01-15T12:34:56.789Z"
}
```

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `success` | `boolean` | yes | Always `true` for a successful response. Dashboard services use this as the primary guard before reading `data`. |
| `data` | `object \| array` | yes | The endpoint-specific payload. Shape varies per endpoint (documented below). |
| `timestamp` | `string` (ISO 8601) | yes | Server time when the response was generated. Useful for client-side staleness checks and debugging. |

### Error envelope

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid query parameter: limit must be between 1 and 100",
    "details": { "field": "limit" }
  },
  "timestamp": "2025-01-15T12:34:56.789Z"
}
```

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `success` | `boolean` | yes | Always `false` for an error response. |
| `error.code` | `string` | yes | Machine-readable error code (e.g. `VALIDATION_ERROR`, `NOT_FOUND`, `INTERNAL_ERROR`). |
| `error.message` | `string` | yes | Human-readable description suitable for logging or a toast. |
| `error.details` | `object` | no | Optional structured context (e.g. the offending field). |
| `timestamp` | `string` (ISO 8601) | yes | Server time when the error was generated. |

**Dashboard handling:** services in `dashboard/src/services/*` should check `success` and throw a typed error carrying `error.code` and `error.message` when it is `false`. Components should never see the raw envelope.

---

## Endpoint Overview

| Dashboard service | Listener endpoint | Method | Envelope `data` shape |
| --- | --- | --- | --- |
| `eventsApi.ts` | `/api/events` | `GET` | `{ events: Event[], pagination: Pagination }` |
| `eventsApi.ts` | `/api/events/:id` | `GET` | `Event` |
| `activityApi.ts` | `/api/activity` | `GET` | `{ activities: Activity[], pagination: Pagination }` |
| `notificationSummaryApi.ts` | `/api/notifications/summary` | `GET` | `NotificationSummary` |
| `notificationSummaryApi.ts` | `/api/notifications/schedule-stats` | `GET` | `ScheduleStats` |
| `webhookApi.ts` | `/api/webhooks/deliveries` | `GET` | `{ deliveries: WebhookDelivery[], pagination: Pagination }` |
| `eventsApi.ts` (stream) | `/api/events/stream` | `GET` (SSE) | `EventStreamMessage` (one per `data:` frame) |

> Paths are relative to the listener base URL configured in the dashboard environment. Query parameters are documented per endpoint below.

---

## Events API

**Consumer:** `dashboard/src/services/eventsApi.ts`
**Types:** `dashboard/src/types/event.ts` (`Event`, `EventListResponse`, `Pagination`)

### `GET /api/events`

Lists events with optional filtering and pagination.

**Query parameters**

| Parameter | Type | Required | Meaning |
| --- | --- | --- | --- |
| `limit` | `number` | no | Page size. Default `20`, max `100`. |
| `offset` | `number` | no | Number of records to skip. Default `0`. |
| `status` | `string` | no | Filter by event status (e.g. `pending`, `processed`, `failed`). |
| `type` | `string` | no | Filter by event type. |
| `from` | `string` (ISO 8601) | no | Inclusive lower bound on `createdAt`. |
| `to` | `string` (ISO 8601) | no | Inclusive upper bound on `createdAt`. |

**Response `data`**

```json
{
  "events": [
    {
      "id": "evt_01HQ8Z3K4M5N6P7Q8R9S0T1U2V",
      "type": "contract.invoked",
      "status": "processed",
      "contractId": "CABC123...XYZ",
      "functionName": "transfer",
      "ledger": 51234567,
      "txHash": "0x9f2c...a1b2",
      "payload": { "amount": "1000", "to": "G..." },
      "createdAt": "2025-01-15T12:30:00.000Z",
      "processedAt": "2025-01-15T12:30:02.145Z",
      "error": null
    }
  ],
  "pagination": {
    "total": 128,
    "limit": 20,
    "offset": 0,
    "hasMore": true
  }
}
```

**Field meanings**

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `events[].id` | `string` | yes | Stable unique identifier for the event. Used as React key and for detail lookups. |
| `events[].type` | `string` | yes | Event type discriminator. Drives icon/label selection in the dashboard. |
| `events[].status` | `string` | yes | Processing state: `pending`, `processed`, or `failed`. Drives status badge color. |
| `events[].contractId` | `string` | no | Contract that emitted the event, when applicable. |
| `events[].functionName` | `string` | no | Contract function invoked, when applicable. |
| `events[].ledger` | `number` | no | Stellar ledger sequence number associated with the event. |
| `events[].txHash` | `string` | no | Transaction hash, when the event originated from a transaction. |
| `events[].payload` | `object` | no | Raw event payload as received from the source. Shape is event-type dependent; the dashboard must not assume keys. |
| `events[].createdAt` | `string` (ISO 8601) | yes | When the listener ingested the event. |
| `events[].processedAt` | `string` (ISO 8601) | no | When processing completed. Absent/null while `status` is `pending`. |
| `events[].error` | `string \| null` | no | Failure reason when `status` is `failed`; otherwise `null` or absent. |
| `pagination.total` | `number` | yes | Total matching records across all pages. |
| `pagination.limit` | `number` | yes | Effective page size applied by the server. |
| `pagination.offset` | `number` | yes | Effective offset applied by the server. |
| `pagination.hasMore` | `boolean` | yes | Whether another page exists. Used to enable "Load more". |

### `GET /api/events/:id`

Returns a single event.

**Response `data`** — a single `Event` object with the same field meanings as `events[]` above.

```json
{
  "id": "evt_01HQ8Z3K4M5N6P7Q8R9S0T1U2V",
  "type": "contract.invoked",
  "status": "failed",
  "contractId": "CABC123...XYZ",
  "functionName": "transfer",
  "ledger": 51234567,
  "txHash": "0x9f2c...a1b2",
  "payload": { "amount": "1000", "to": "G..." },
  "createdAt": "2025-01-15T12:30:00.000Z",
  "processedAt": "2025-01-15T12:30:02.145Z",
  "error": "Insufficient balance"
}
```

If the event does not exist, the listener returns the error envelope with `error.code = "NOT_FOUND"`.

---

## Activity Feed API

**Consumer:** `dashboard/src/services/activityApi.ts`
**Types:** `Activity`, `ActivityListResponse`, `Pagination` (in `dashboard/src/types/event.ts`)

### `GET /api/activity`

Returns the chronological activity feed shown on the dashboard home.

**Query parameters**

| Parameter | Type | Required | Meaning |
| --- | --- | --- | --- |
| `limit` | `number` | no | Page size. Default `20`, max `100`. |
| `offset` | `number` | no | Records to skip. Default `0`. |
| `category` | `string` | no | Filter by activity category (e.g. `event`, `webhook`, `system`). |

**Response `data`**

```json
{
  "activities": [
    {
      "id": "act_01HQ8Z9A1B2C3D4E5F6G7H8J9K",
      "category": "event",
      "action": "event.processed",
      "description": "Processed contract.invoked event",
      "actor": "listener",
      "resourceId": "evt_01HQ8Z3K4M5N6P7Q8R9S0T1U2V",
      "resourceType": "event",
      "metadata": { "durationMs": 2145 },
      "createdAt": "2025-01-15T12:30:02.145Z"
    }
  ],
  "pagination": {
    "total": 42,
    "limit": 20,
    "offset": 0,
    "hasMore": true
  }
}
```

**Field meanings**

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `activities[].id` | `string` | yes | Unique activity identifier. |
| `activities[].category` | `string` | yes | Grouping used by feed filters (`event`, `webhook`, `system`). |
| `activities[].action` | `string` | yes | Machine-readable action name; drives icon selection. |
| `activities[].description` | `string` | yes | Human-readable summary rendered in the feed row. |
| `activities[].actor` | `string` | no | Who/what performed the action (e.g. `listener`, `system`). |
| `activities[].resourceId` | `string` | no | Identifier of the related resource, used to deep-link to details. |
| `activities[].resourceType` | `string` | no | Type of the related resource (`event`, `webhook`, etc.). |
| `activities[].metadata` | `object` | no | Free-form extra context. Shape is action-dependent; render defensively. |
| `activities[].createdAt` | `string` (ISO 8601) | yes | When the activity occurred. Feed is sorted descending by this field. |
| `pagination.*` | — | yes | Same semantics as the Events API pagination object. |

---

## Notification Summary & Schedule Stats API

**Consumer:** `dashboard/src/services/notificationSummaryApi.ts`
**Types:** `NotificationSummary`, `ScheduleStats` (in `dashboard/src/types/event.ts`)

### `GET /api/notifications/summary`

Aggregated counts for the notification status cards on the dashboard.

**Response `data`**

```json
{
  "total": 310,
  "sent": 298,
  "failed": 7,
  "pending": 5,
  "lastSentAt": "2025-01-15T12:29:58.000Z",
  "byChannel": {
    "email": { "sent": 150, "failed": 3, "pending": 2 },
    "webhook": { "sent": 148, "failed": 4, "pending": 3 }
  }
}
```

**Field meanings**

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `total` | `number` | yes | Total notifications considered in the summary window. |
| `sent` | `number` | yes | Successfully delivered notifications. |
| `failed` | `number` | yes | Notifications that exhausted retries. |
| `pending` | `number` | yes | Notifications queued or awaiting retry. |
| `lastSentAt` | `string` (ISO 8601) | no | Timestamp of the most recent successful send. Absent when `sent` is `0`. |
| `byChannel` | `Record<string, ChannelCounts>` | no | Per-channel breakdown. Keys are channel names; values use the same `sent`/`failed`/`pending` fields. Render only channels present. |

### `GET /api/notifications/schedule-stats`

Statistics for scheduled notifications, used by the schedule widget.

**Response `data`**

```json
{
  "scheduled": 12,
  "dueSoon": 3,
  "overdue": 1,
  "completed": 240,
  "nextRunAt": "2025-01-15T13:00:00.000Z"
}
```

**Field meanings**

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `scheduled` | `number` | yes | Notifications scheduled for a future time. |
| `dueSoon` | `number` | yes | Scheduled notifications due within the listener's "soon" window. |
| `overdue` | `number` | yes | Scheduled notifications past their due time that have not run. |
| `completed` | `number` | yes | Scheduled notifications that have already executed. |
| `nextRunAt` | `string` (ISO 8601) | no | Earliest upcoming scheduled run. Absent when `scheduled` is `0`. |

---

## Webhook Deliveries API

**Consumer:** `dashboard/src/services/webhookApi.ts`
**Types:** `WebhookDelivery`, `WebhookDeliveryListResponse`, `Pagination` (in `dashboard/src/types/event.ts`)

### `GET /api/webhooks/deliveries`

Lists webhook delivery attempts for the deliveries table.

**Query parameters**

| Parameter | Type | Required | Meaning |
| --- | --- | --- | --- |
| `limit` | `number` | no | Page size. Default `20`, max `100`. |
| `offset` | `number` | no | Records to skip. Default `0`. |
| `status` | `string` | no | Filter by delivery status (`pending`, `success`, `failed`). |
| `webhookId` | `string` | no | Restrict to a single webhook subscription. |

**Response `data`**

```json
{
  "deliveries": [
    {
      "id": "whd_01HQ8ZB2C3D4E5F6G7H8J9K0L",
      "webhookId": "wh_01HQ8ZA1B2C3D4E5F6G7H8J9K",
      "eventId": "evt_01HQ8Z3K4M5N6P7Q8R9S0T1U2V",
      "url": "https://example.com/hooks/stellar",
      "status": "failed",
      "attempt": 3,
      "maxAttempts": 5,
      "statusCode": 500,
      "responseBody": "Internal Server Error",
      "error": "HTTP 500",
      "durationMs": 412,
      "createdAt": "2025-01-15T12:30:05.000Z",
      "deliveredAt": null,
      "nextRetryAt": "2025-01-15T12:35:05.000Z"
    }
  ],
  "pagination": {
    "total": 57,
    "limit": 20,
    "offset": 0,
    "hasMore": true
  }
}
```

**Field meanings**

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `deliveries[].id` | `string` | yes | Unique delivery attempt identifier. |
| `deliveries[].webhookId` | `string` | yes | Subscription the delivery belongs to. |
| `deliveries[].eventId` | `string` | yes | Event that triggered the delivery. Links to the Events API. |
| `deliveries[].url` | `string` | yes | Target URL the delivery was sent to. |
| `deliveries[].status` | `string` | yes | `pending`, `success`, or `failed`. Drives status badge. |
| `deliveries[].attempt` | `number` | yes | 1-based attempt number for this delivery. |
| `deliveries[].maxAttempts` | `number` | yes | Maximum attempts configured for the webhook. |
| `deliveries[].statusCode` | `number \| null` | no | HTTP status returned by the target, if any. `null` when no response was received. |
| `deliveries[].responseBody` | `string \| null` | no | Truncated response body from the target, if any. |
| `deliveries[].error` | `string \| null` | no | Transport or HTTP error summary when `status` is `failed`. |
| `deliveries[].durationMs` | `number` | no | Round-trip duration in milliseconds. Absent when no response was received. |
| `deliveries[].createdAt` | `string` (ISO 8601) | yes | When the delivery attempt was created. |
| `deliveries[].deliveredAt` | `string \| null` | no | When the delivery succeeded. `null` until success. |
| `deliveries[].nextRetryAt` | `string \| null` | no | Scheduled next retry time for failed/pending deliveries. `null` when no retry is planned. |
| `pagination.*` | — | yes | Same semantics as the Events API pagination object. |

---

## Event Stream (SSE)

**Consumer:** `dashboard/src/services/eventsApi.ts` (stream subscription)
**Endpoint:** `GET /api/events/stream`
**Content-Type:** `text/event-stream`

The stream is **not** wrapped in the JSON envelope. Each SSE `data:` frame carries a single JSON message.

```
event: event
data: {"type":"event.created","event":{...},"timestamp":"2025-01-15T12:30:00.000Z"}

event: heartbeat
data: {"type":"heartbeat","timestamp":"2025-01-15T12:30:15.000Z"}
```

**Message shapes**

| `type` | Payload | Meaning |
| --- | --- | --- |
| `event.created` | `{ type, event: Event, timestamp }` | A new event was ingested. `event` matches the Events API `Event` shape. Dashboard prepends it to the list. |
| `event.updated` | `{ type, event: Event, timestamp }` | An existing event changed status (e.g. `pending` → `processed`). Dashboard replaces the matching entry by `event.id`. |
| `heartbeat` | `{ type, timestamp }` | Keep-alive frame. Dashboard ignores it for state but may use it to detect a stale connection. |

**Dashboard handling:** the stream client must reconnect with backoff on error, and must de-duplicate by `event.id` because a reconnect may replay recent messages.

---

## Dashboard Type Mapping

This table maps each dashboard type/service dependency to the listener response fields that populate it.

| Dashboard type / service | Listener source | Fields consumed |
| --- | --- | --- |
| `Event` (`types/event.ts`) | `GET /api/events` → `data.events[]`, `GET /api/events/:id` → `data`, SSE `event.created`/`event.updated` → `event` | `id`, `type`, `status`, `contractId`, `functionName`, `ledger`, `txHash`, `payload`, `createdAt`, `processedAt`, `error` |
| `EventListResponse` | `GET /api/events` → `data` | `events`, `pagination` |
| `Pagination` | `data.pagination` on list endpoints | `total`, `limit`, `offset`, `hasMore` |
| `Activity` | `GET /api/activity` → `data.activities[]` | `id`, `category`, `action`, `description`, `actor`, `resourceId`, `resourceType`, `metadata`, `createdAt` |
| `ActivityListResponse` | `GET /api/activity` → `data` | `activities`, `pagination` |
| `NotificationSummary` | `GET /api/notifications/summary` → `data` | `total`, `sent`, `failed`, `pending`, `lastSentAt`, `byChannel` |
| `ScheduleStats` | `GET /api/notifications/schedule-stats` → `data` | `scheduled`, `dueSoon`, `overdue`, `completed`, `nextRunAt` |
| `WebhookDelivery` | `GET /api/webhooks/deliveries` → `data.deliveries[]` | `id`, `webhookId`, `eventId`, `url`, `status`, `attempt`, `maxAttempts`, `statusCode`, `responseBody`, `error`, `durationMs`, `createdAt`, `deliveredAt`, `nextRetryAt` |
| `WebhookDeliveryListResponse` | `GET /api/webhooks/deliveries` → `data` | `deliveries`, `pagination` |
| `eventsApi.ts` (stream) | `GET /api/events/stream` | SSE message `type`, `event`, `timestamp` |

**Service responsibilities**

- `eventsApi.ts` — unwraps the envelope for `GET /api/events` and `GET /api/events/:id`, and manages the SSE subscription. Exposes `Event` and `EventListResponse` to components.
- `activityApi.ts` — unwraps `GET /api/activity` into `ActivityListResponse`.
- `notificationSummaryApi.ts` — unwraps `GET /api/notifications/summary` and `GET /api/notifications/schedule-stats` into `NotificationSummary` and `ScheduleStats`.
- `webhookApi.ts` — unwraps `GET /api/webhooks/deliveries` into `WebhookDeliveryListResponse`.

---

## Field Reference & Optionality

### Optionality conventions

- **Required** fields are always present in a successful response.
- **Optional** fields may be absent or `null`. Dashboard code must guard before rendering (e.g. `event.processedAt ?? '—'`).
- **Nullable** fields are present but may be `null`; treat `null` and `undefined` identically in the UI.
- **Free-form** objects (`payload`, `metadata`, `byChannel`) have no guaranteed keys; render defensively and never assume a shape.

### Timestamps

All timestamps are ISO 8601 strings in UTC (e.g. `2025-01-15T12:30:00.000Z`). The dashboard formats them for display; it must not assume a particular timezone from the server.

### Status enumerations

| Domain | Allowed values |
| --- | --- |
| Event `status` | `pending`, `processed`, `failed` |
| Webhook delivery `status` | `pending`, `success`, `failed` |
| Activity `category` | `event`, `webhook`, `system` |

If the listener introduces a new value, the dashboard should fall back to a neutral badge rather than crashing.

### Pagination

Every list endpoint returns the same `pagination` object:

```json
{ "total": 128, "limit": 20, "offset": 0, "hasMore": true }
```

`hasMore` is authoritative for enabling "Load more"; do not recompute it from `total`/`offset`/`limit`.

---

## Change Checklist

When you change a listener response shape or a dashboard consumer:

1. Update the relevant endpoint section above (fields, optionality, example).
2. Update the [Dashboard Type Mapping](#dashboard-type-mapping) if a type gains or loses a field.
3. Update the corresponding type in `dashboard/src/types/event.ts` and the service in `dashboard/src/services/*`.
4. Keep the JSON examples consistent with the current implementation — examples are part of the contract.
5. If a field becomes optional or nullable, confirm the dashboard guards against it before merging.

---

*Referenced from `DEVELOPMENT.md`. Keep this document in sync with `listener/src/utils/response.ts`, `listener/src/api/events-server.ts`, and the dashboard services listed above.*