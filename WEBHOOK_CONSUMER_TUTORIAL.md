# Webhook Consumer Integration Tutorial

This tutorial walks you through receiving and processing NotifyChain webhook
deliveries in an external application. By the end you will have a working HTTP
server that verifies the webhook signature, parses every notification event
type, and responds correctly to the Listener Service.

**Prerequisites**

- Node.js ≥ 18 (the sample consumer uses the built-in `crypto` module)
- A running NotifyChain Listener Service pointed at a contract you control
- Your webhook signing secret (set via `WEBHOOK_SECRET` in the Listener's env)

**Related docs**

- [Event Payload Examples](EVENT_PAYLOAD_EXAMPLES.md) — decoded sample payloads for every event
- [Notification Payload Schema](NOTIFICATION_PAYLOAD_SCHEMA.md) — `POST /api/schedule` field reference
- [Stellar Event Decoding Cookbook](STELLAR_EVENT_DECODING_COOKBOOK.md) — raw XDR decoding
- [Backend Architecture](BACKEND_ARCHITECTURE.md) — Listener internals and retry policy

---

## 1. How webhooks work in NotifyChain

```
Stellar Network
      │  Soroban events
      ▼
Listener Service  ──────────────────────────────────▶  Your webhook endpoint
  (polls RPC,                POST /your-endpoint        (HTTP server you build)
   dispatches)               JSON body + signature
```

1. The Listener polls the Stellar RPC for new contract events.
2. When an event matches a configured contract, the Listener POSTs it as JSON
   to every registered HTTP target.
3. Your endpoint verifies the HMAC-SHA256 signature, processes the payload,
   and returns `2xx` within the configured timeout.
4. If your server returns a non-2xx status or times out, the Listener retries
   with exponential backoff: immediately → 5 s → 25 s → 125 s → 625 s, then
   marks the delivery failed.

---

## 2. Incoming payload structure

Every POST your endpoint receives has this shape:

```json
{
  "event":    "notification_scheduled",
  "ledger":   123456,
  "ledgerClosedAt": "2026-07-26T10:00:00Z",
  "contractId": "CAABC...XYZ",
  "txHash":   "abc123...def",
  "id":       "0000000000123456-0000000001",
  "topics":   ["NotificationScheduled", "GBVZR3...UA", 3, 1],
  "data": {
    "notification_id": "f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6",
    "payload_version": 1
  }
}
```

| Field | Type | Description |
|---|---|---|
| `event` | `string` | Snake-case event name (matches topic[0] lowercased) |
| `ledger` | `number` | Ledger sequence number |
| `ledgerClosedAt` | `string` | ISO 8601 close time of that ledger |
| `contractId` | `string` | Stellar strkey of the emitting contract (`C…`) |
| `txHash` | `string` | Transaction hash — multiple events may share it |
| `id` | `string` | Unique event ID; use this to deduplicate, not `txHash` |
| `topics` | `array` | Decoded topic values: `[eventName, ...indexedFields, category, priority]` |
| `data` | `object` or scalar | Decoded event payload (see §3) |

### Topic layout

Every AutoShare contract event follows this convention:

```
topics[0]  = event name   (string symbol, e.g. "NotificationScheduled")
topics[1…n-2] = indexed fields specific to the event
topics[n-1] = category    (integer: 0=Group, 1=Admin, 2=Financial, 3=Notification, 4=System)
topics[n]   = priority    (integer: 0=Low, 1=Medium, 2=High, 3=Critical)
```

> **Exception:** `ChannelSubscribed` and `ChannelUnsubscribed` carry only 3
> topics and have no `priority` entry. Do not apply fixed end-position indexing
> across all events — always read the event-specific layout from
> [EVENT_PAYLOAD_EXAMPLES.md](EVENT_PAYLOAD_EXAMPLES.md).

### Common event payloads

**`NotificationScheduled`**

```json
{
  "topics": ["NotificationScheduled", "GBVZR3...UA", 3, 1],
  "data": {
    "notification_id": "f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6",
    "payload_version": 1
  }
}
```

**`NotificationDelivered`**

```json
{
  "topics": ["NotificationDelivered", "f7e6d5...e6", "GBVZR3...UA", 3, 2],
  "data": 1753920000
}
```

`data` is a plain `u64` Unix timestamp when `data_format = "single-value"` is used.

**`NotificationExpired`**

```json
{
  "topics": ["NotificationExpired", "f7e6d5...e6", 3, 0],
  "data": 1753920000
}
```

**`AuditRecordAppended`**

```json
{
  "topics": ["AuditRecordAppended", "f7e6d5...e6", 1, 3, 2],
  "data": {
    "seq": 7,
    "actor": "GBVZR3...UA"
  }
}
```

`topics[2]` is the `AuditAction` integer: 0=Created, 1=DeliveryAttempt,
2=DeliveryFailed, 3=Acknowledged, 4=Cancelled, 5=Expired.

**`BatchNotificationsCreated`**

```json
{
  "topics": ["BatchNotificationsCreated", "GBVZR3...UA", 3, 1],
  "data": {
    "count": 3,
    "ids": ["id1...", "id2...", "id3..."]
  }
}
```

---

## 3. Signature verification

The Listener signs every POST with HMAC-SHA256. It sets two headers:

| Header | Value |
|---|---|
| `X-Webhook-Signature` | `sha256=<hex-encoded HMAC of raw request body>` |
| `X-Webhook-Key-Id` | Key identifier (use this to look up the right secret when rotating keys) |

**You must verify the signature before processing any payload.** Reject
unsigned or invalid requests with `401 Unauthorized`.

Compute the expected signature over the **raw request body bytes**, not a
re-serialised copy. Using the parsed JSON would break verification because
key order and whitespace may differ.

---

## 4. Sample consumer (Node.js)

The following is a complete, self-contained webhook receiver. Copy it into a
new file, install the one dependency, and run it.

```bash
npm init -y
npm install express
node webhook-consumer.js
```

```js
// webhook-consumer.js
const express = require('express');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;

if (!WEBHOOK_SECRET) {
  console.error('WEBHOOK_SECRET env var is required');
  process.exit(1);
}

// Parse the raw body before JSON — verification needs the original bytes.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// ── Signature verification middleware ───────────────────────────────────────

function verifySignature(req, res, next) {
  const sigHeader = req.headers['x-webhook-signature'];
  if (!sigHeader || !sigHeader.startsWith('sha256=')) {
    return res.status(401).json({ error: 'Missing or malformed signature' });
  }

  const received = sigHeader.slice('sha256='.length);
  const expected = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(req.rawBody)
    .digest('hex');

  // Constant-time comparison to prevent timing attacks.
  if (!crypto.timingSafeEqual(Buffer.from(received, 'hex'), Buffer.from(expected, 'hex'))) {
    return res.status(401).json({ error: 'Invalid signature' });
  }

  next();
}

// ── Event handlers ───────────────────────────────────────────────────────────

function handleNotificationScheduled(payload) {
  const creator = payload.topics[1];
  const category = payload.topics[payload.topics.length - 2];
  const priority = payload.topics[payload.topics.length - 1];
  const { notification_id, payload_version } = payload.data;

  console.log('Notification scheduled', {
    id: notification_id,
    creator,
    category,
    priority,
    payload_version,
    ledger: payload.ledger,
    at: payload.ledgerClosedAt,
  });

  // Add your application logic here — e.g. persist to a database,
  // trigger a UI update, or enqueue downstream processing.
}

function handleNotificationDelivered(payload) {
  const notification_id = payload.topics[1];
  const delivered_by = payload.topics[2];
  const delivered_at = payload.data; // u64 Unix timestamp (single-value format)

  console.log('Notification delivered', { notification_id, delivered_by, delivered_at });
}

function handleNotificationExpired(payload) {
  const notification_id = payload.topics[1];
  const expires_at = payload.data;

  console.log('Notification expired', { notification_id, expires_at });
}

function handleAuditRecordAppended(payload) {
  const notification_id = payload.topics[1];
  const action = payload.topics[2]; // AuditAction integer
  const { seq, actor } = payload.data;

  const ACTION_NAMES = {
    0: 'Created', 1: 'DeliveryAttempt', 2: 'DeliveryFailed',
    3: 'Acknowledged', 4: 'Cancelled', 5: 'Expired',
  };

  console.log('Audit record', {
    notification_id,
    action: ACTION_NAMES[action] ?? action,
    seq,
    actor,
    at: payload.ledgerClosedAt,
  });
}

function handleBatchNotificationsCreated(payload) {
  const creator = payload.topics[1];
  const { count, ids } = payload.data;

  console.log(`Batch of ${count} notifications created by ${creator}`, { ids });
}

// ── Dispatch table ───────────────────────────────────────────────────────────

const handlers = {
  notification_scheduled:        handleNotificationScheduled,
  notification_delivered:        handleNotificationDelivered,
  notification_expired:          handleNotificationExpired,
  audit_record_appended:         handleAuditRecordAppended,
  batch_notifications_created:   handleBatchNotificationsCreated,
};

// ── Webhook endpoint ─────────────────────────────────────────────────────────

app.post('/webhook', verifySignature, (req, res) => {
  // Acknowledge quickly — processing happens synchronously here, but in
  // production consider returning 202 immediately and processing in the
  // background to avoid timeouts causing spurious retries.
  res.status(202).json({ status: 'accepted' });

  const payload = req.body;
  const eventName = payload.event;
  const handler = handlers[eventName];

  if (handler) {
    try {
      handler(payload);
    } catch (err) {
      console.error(`Error handling event "${eventName}":`, err);
    }
  } else {
    // Unknown event — log and ignore rather than crashing.
    console.log(`Unhandled event type: ${eventName}`);
  }
});

app.listen(PORT, () => {
  console.log(`Webhook consumer listening on port ${PORT}`);
});
```

---

## 5. Registering your endpoint with the Listener

Add your endpoint to the Listener's `CONTRACT_ADDRESSES` configuration in
`.env`. Each entry accepts an `events` filter and a `webhookUrl` target.

```env
# .env (Listener Service)
STELLAR_RPC_URL=https://soroban-testnet.stellar.org:443
STELLAR_NETWORK=testnet

CONTRACT_ADDRESSES=[
  {
    "address": "CAABC...XYZ",
    "events": ["*"],
    "webhookUrl": "https://your-app.example.com/webhook"
  }
]

WEBHOOK_SECRET=your-secret-here
```

Use `"events": ["*"]` to receive all event types, or list specific event names
to filter:

```json
"events": ["notification_scheduled", "notification_delivered", "notification_expired"]
```

Restart the Listener after changing `.env` for the new configuration to take
effect.

---

## 6. Expected response behavior

| Scenario | Status code to return | Listener behavior |
|---|---|---|
| Payload processed successfully | `200`, `201`, or `202` | Marks delivery complete, no retry |
| Signature invalid | `401` | Listener logs the rejection; treated as a failure, retried |
| Your server is busy / not ready | `429` or `503` | Retried with backoff |
| Payload malformed or unrecognised | `400` | Treated as failure, retried up to `maxRetries` |
| Any other non-2xx | — | Retried with backoff: 5 s → 25 s → 125 s → 625 s, then marked `FAILED` |
| Timeout (default 30 s) | — | Same as non-2xx |

**Return `2xx` before doing any slow work.** Respond immediately (as the
sample does with `202 Accepted`) and process the event asynchronously. If your
handler takes longer than the Listener's timeout the delivery is retried, which
causes your handler to run again — make event processing idempotent.

---

## 7. Deduplication

The Listener assigns a unique `id` to every event (format:
`<ledger_padded>-<event_index_padded>`). Store processed IDs and skip any
event whose `id` you have already seen. This protects against:

- Retry deliveries after a transient failure
- Edge cases during Stellar ledger reorgs

```js
const processed = new Set(); // Replace with a persistent store in production.

app.post('/webhook', verifySignature, (req, res) => {
  res.status(202).json({ status: 'accepted' });

  const { id, event } = req.body;
  if (processed.has(id)) {
    console.log(`Duplicate event ${id}, skipping`);
    return;
  }
  processed.add(id);

  const handler = handlers[event];
  if (handler) handler(req.body);
});
```

---

## 8. Scheduling a notification from your application

You can also push a notification *into* the Listener from your own service
using `POST /api/schedule`. The Listener stores it and delivers it at
`executeAt`.

```js
const response = await fetch('http://localhost:8787/api/schedule', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    notificationType: 'webhook',
    targetRecipient:  'https://your-app.example.com/webhook',
    executeAt:        new Date(Date.now() + 60_000).toISOString(), // 1 minute from now
    payload: {
      message: 'Notification f7e6... is due for review',
      notification_id: 'f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6',
    },
    // Tie this to the on-chain event ID for deduplication:
    eventId: '0000000000123456-0000000001',
    contractAddress: 'CAABC...XYZ',
    maxRetries: 3,
    priority: 5,
  }),
});

if (!response.ok) {
  const err = await response.json();
  console.error('Schedule failed:', err);
} else {
  const { id } = await response.json();
  console.log('Scheduled, id:', id); // 201 Created
}
```

The Listener returns `201 Created` with the internal notification ID, `400`
for validation errors, `409 Conflict` if the same `eventId` + `notificationType`
already exists, and `413` if `payload` exceeds 64 KB.

---

## 9. Local testing without a live Stellar network

Use `curl` to send a test delivery directly to your consumer while it is
running locally. Compute the HMAC signature with the same secret:

```bash
BODY='{"event":"notification_scheduled","ledger":123456,"ledgerClosedAt":"2026-07-26T10:00:00Z","contractId":"CAABC...XYZ","txHash":"abc123","id":"0000000000123456-0000000001","topics":["NotificationScheduled","GBVZR3XKFV6KCXOQQKTQJVQPXJRP3KZMZBXHTF4XLVKXMFKZPZXDTUA",3,1],"data":{"notification_id":"f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6","payload_version":1}}'

SIG=$(echo -n "$BODY" | openssl dgst -sha256 -hmac "your-secret-here" | awk '{print $2}')

curl -s -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Signature: sha256=$SIG" \
  -d "$BODY"
```

Expected output from the consumer:

```
Notification scheduled {
  id: 'f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6d5c4b3a2f7e6',
  creator: 'GBVZR3XKFV6KCXOQQKTQJVQPXJRP3KZMZBXHTF4XLVKXMFKZPZXDTUA',
  category: 3,
  priority: 1,
  payload_version: 1,
  ledger: 123456,
  at: '2026-07-26T10:00:00Z'
}
```

---

## 10. Integration checklist

- [ ] Webhook endpoint is publicly reachable over HTTPS (use a tunnel like
      `ngrok` for local development)
- [ ] `WEBHOOK_SECRET` matches between your consumer and the Listener `.env`
- [ ] Raw request body is used for signature verification, not re-serialized JSON
- [ ] Signature check uses `crypto.timingSafeEqual` or equivalent
- [ ] Endpoint responds `2xx` before performing slow work
- [ ] Event IDs are stored and checked for deduplication
- [ ] Unknown event types are logged and silently ignored (future events will be new types)
- [ ] `ledgerClosedAt` is used for timestamps, not wall-clock time
- [ ] Category and priority are read from the last two topics, not hard-coded positions (exception: `ChannelSubscribed` / `ChannelUnsubscribed` have no priority topic)
