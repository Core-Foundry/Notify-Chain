# Contract Event Decoding Examples in TypeScript

Issue: #1352

> **Audience**: integrators building off-chain consumers (indexers, listener
> extensions, dashboards, backend services) that read NotifyChain contract
> events and need to turn them into application-level objects.

This guide shows, with runnable TypeScript, how each supported event structure
the AutoShare contract publishes maps to decoded fields. It complements:

- [Smart Contract Event Reference Guide](../CONTRACT_EVENT_REFERENCE.md) — the
  authoritative event list and field types.
- [Stellar Event Decoding Cookbook](../STELLAR_EVENT_DECODING_COOKBOOK.md) —
  the RPC event envelope and raw XDR decoding mechanics.
- [`examples/event-decoding/`](../examples/event-decoding/) — the complete
  runnable package this guide walks through (`npm start`, `npm test`).

All snippets below exist in that package; nothing here is pseudocode.

---

## 1. Inputs: where the raw event comes from

Two supported entry points feed the same decoder.

**Direct from Stellar RPC** (`rpc.Server.getEvents`) — each event carries
ScVal objects directly:

```typescript
import * as StellarSDK from '@stellar/stellar-sdk';

const server = new StellarSDK.rpc.Server(process.env.STELLAR_RPC_URL!);
const page = await server.getEvents({
  startLedger,
  filters: [{ type: 'contract', contractIds: [process.env.CONTRACT_ID!] }],
  limit: 100,
});
for (const event of page.events) {
  const decoded = decodeContractEvent({ topic: event.topic, value: event.value });
  if (!decoded.supported) continue;
  console.log(decoded.eventName, decoded.category, decoded.priority, decoded.fields);
}
```

**From the NotifyChain listener** (`GET /api/events`) — the listener normalizes
and stores events (`listener/src/services/event-normalization.ts`) and exposes
them as `DisplayEvent` records (`listener/src/types/display-event.ts`), exactly
as `examples/ts/02-events-retrieval.ts` consumes them:

```typescript
interface DisplayEvent {
  eventId: string;
  contractAddress: string;
  eventName: string | null;
  ledger: number;
  type: string;
  topic: string[];  // decoded topic ScVals, rendered as strings
  value: string;    // base64 XDR of the payload ScVal
  txHash?: string;
  receivedAt: number;
}
```

To decode a stored event's payload from that representation, rebuild the ScVal
from the base64 value (`xdr.ScVal.fromXDR(value, 'base64')`) and pair it with
the `topic` array before calling the decoder.

---

## 2. Topic layout: how to locate every field

Every `#[contractevent]` struct in
[`base/events.rs`](../contract/contracts/hello-world/src/base/events.rs)
publishes:

1. **topic[0]** — the event name. CamelCase struct names compile to
   snake_case Symbols: `AutoshareCreated` → `autoshare_created`,
   `AuditRecordAppended` → `audit_record_appended`.
2. **topic[1..]** — the fields annotated `#[topic]`, in declaration order
   (creator addresses, `BytesN<32>` identifiers, enum discriminants).
3. **trailing category and priority topics** — `NotificationCategory` and
   `NotificationPriority` are the last topics (category second-to-last,
   priority last), so consumers can filter by notification type without
   decoding the payload. Legacy listeners that ignore trailing topics keep
   working; that is the backward-compatibility rule documented in
   [`docs/EVENT_SCHEMA_VERSIONING.md`](EVENT_SCHEMA_VERSIONING.md).

Two documented layout quirks exist, and the decoder handles both explicitly:

| Event | Topic layout after the name | Payload |
| --- | --- | --- |
| `channel_subscribed` / `channel_unsubscribed` | `channel_id`, `subscriber`, **category** (no priority topic) | `subscriber_count: u32` |
| `nonce_consumed` | `signer`, `operation` (no category, no priority) | map: `nonce: u64` |

Enums travel as their **u32 discriminant** both in topics and payloads:

| Enum | Values |
| --- | --- |
| `NotificationCategory` | 0 `Group`, 1 `Admin`, 2 `Financial`, 3 `Notification`, 4 `System` |
| `NotificationPriority` | 0 `Low`, 1 `Medium`, 2 `High`, 3 `Critical` |
| `AuditAction` | 0 `Created`, 1 `DeliveryAttempt`, 2 `DeliveryFailed`, 3 `Acknowledged`, 4 `Cancelled`, 5 `Expired` |
| `NonceOperation` | 0 `Pause`, 1 `Unpause`, 2 `TransferAdmin`, 3 `RevokeNotification` |

The mirror of these tables in code is
[`examples/event-decoding/src/contract-events.ts`](../examples/event-decoding/src/contract-events.ts).

---

## 3. Payload structures and their decoded fields

The contract publishes one of three payload shapes, chosen by the Rust
attribute on each event struct. Each subsection shows the structure, the
decoded application object, and where the field values come from.

### 3.1 Topics-only events

Structs whose non-`#[topic]` field set is empty publish no payload:
`category_registered`, `contract_paused`, `contract_unpaused`,
`notification_revoked`. The payload ScVal decodes to `undefined`; everything
the event means lives in its topics.

```typescript
// examples/event-decoding/src/synth.ts (builder) + decoded output
const decoded = decodeContractEvent(buildContractPaused());
```

```json
{
  "eventName": "contract_paused",
  "baseEventName": "contract_paused",
  "schemaVersion": 1,
  "supported": true,
  "category": "Admin",
  "priority": "High",
  "fields": {
    "admin": "GDKZXR2MHKPZAJQXOYHKWJNRPEZKMGKGLLXGFMRQVEFWLXOHZN7XQPLA",
    "category": 1,
    "priority": 2
  }
}
```

Field meanings: `admin` is the pausing administrator (topic 2); `category: 1`
and `priority: 2` are the raw trailing discriminants, also resolved to the
labels `Admin` / `High`. `notification_revoked` similarly carries
`notification_id` and `revoked_by` as topics — the `revoked_at` timestamp was
deliberately removed for gas (see
[`EVENT_GAS_OPTIMIZATION.md`](../contract/contracts/hello-world/EVENT_GAS_OPTIMIZATION.md));
use the ledger close time instead.

### 3.2 Single-value payloads (`data_format = "single-value"`)

Exactly one ScVal is published. Its type is determined by the single
non-`#[topic]` field:

| Event | Payload field | Decoded as |
| --- | --- | --- |
| `autoshare_created` / `autoshare_updated` / `group_deactivated` / `group_activated` | `id: BytesN<32>` | `0x`-prefixed hex string |
| `admin_transferred` | `new_admin: Address` | strkey (`G...`) |
| `ownership_transfer_initiated` / `ownership_transferred` | `pending_owner` / `new_owner: Address` | strkey |
| `authorization_failure` | `action: String` | string (e.g. `require_admin`) |
| `network_config_initialized` | `network_id: BytesN<32>` | hex — SHA-256 of the network passphrase |
| `withdrawal` | `amount: i128` | decimal string (stroops) |
| `notification_expired` | `expires_at: u64` | number (seconds) |
| `notification_delivered` | `delivered_at: u64` | number |
| `notification_recalled` | `recalled_at: u64` | number |
| `notification_acknowledged` | `timestamp: u64` | number |
| `notification_extended` | `new_expires_at: u64` | number |
| `subscription_cancelled` | `cancelled_at: u64` | number |
| `scheduled_notification_cancelled` | `notification_id: BytesN<32>` | hex |
| `batch_processing_completed` | `processed_count: u32` | number |
| `records_cleaned_up` | `removed_count: u32` | number |
| `template_registered` / `template_updated` | `template_id: BytesN<32>` | hex |
| `operation_correlated` | `operation: String` | string (e.g. `notification_scheduled`) |
| `channel_created` | `channel_id: BytesN<32>` | hex |
| `channel_subscribed` / `channel_unsubscribed` | `subscriber_count: u32` | number |

Amount decoding stays lossless: `i128` values arrive as `BigInt` and are
returned as decimal strings, because stroop amounts routinely exceed
`Number.MAX_SAFE_INTEGER`:

```typescript
// examples/event-decoding/src/decode.ts
export function decodeWithdrawal(event: RawContractEvent): WithdrawalAppEvent {
  const decoded = expectDecoded(event, 'withdrawal');
  const { token, recipient, amount } = decoded.fields;
  ...
  return { token: token as string, recipient: recipient as string, amount: amount as string, ... };
}
```

Decoded `withdrawal`:

```json
{
  "eventName": "withdrawal",
  "category": "Financial",
  "priority": "High",
  "fields": {
    "token": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    "recipient": "GDKZXR2MHKPZAJQXOYHKWJNRPEZKMGKGLLXGFMRQVEFWLXOHZN7XQPLA",
    "amount": "5000000000"
  }
}
```

### 3.3 Map payloads (default `#[contractevent]` format)

Default-format events publish an `ScMap` keyed by the field-name Symbols. The
decoder resolves each entry's type from the layout registry, and **ignores keys
it does not know** — additive payload keys are how v1 stays backward compatible.

| Event | Payload map keys |
| --- | --- |
| `notification_scheduled` | `notification_id: BytesN<32>`, `payload_version: u32` |
| `task_deadline_extended` | `old_deadline: u64`, `new_deadline: u64` |
| `audit_record_appended` | `seq: u64`, `actor: Address` |
| `channel_preference_updated` | `channel: u32` (0 wallet, 1 email, 2 inApp), `enabled: bool`, `updated_at: u64` |
| `notification_accessed` | `accessed_at: u64` |
| `channel_metadata_updated` | `updated_at: u64` |
| `notification_archived` | `archived_at: u64`, `archive_reason: String` |
| `batch_notifications_created` | `count: u32`, `ids: Vec<BytesN<32>>` |
| `batch_subscribe_completed` | `succeeded: u32`, `failed: u32` |
| `schema_version_set` | `schema_version: u32`, `previous_version: u32` |
| `notification_limits_configured` | `max_payload_size: u32`, `max_expiration_seconds: u64`, `min_expiration_seconds: u64`, `max_batch_size: u32` |
| `reputation_updated` | `new_score: i64`, `successful_count: u32`, `failed_count: u32` |
| `reputation_tier_changed` | `old_tier: u32`, `new_tier: u32`, `reputation_score: i64` |
| `storage_migration_started` | `from_version: u32`, `to_version: u32` |
| `storage_migration_completed` | `from_version: u32`, `to_version: u32`, `migrated_at: u64` |
| `nonce_consumed` | `nonce: u64` |

The notification pipeline's most-consumed event decodes to a typed object:

```typescript
// examples/event-decoding/src/decode.ts
export interface ScheduledNotificationAppEvent {
  creator: string;
  notificationId: string;
  payloadVersion: number;
  category?: NotificationCategoryName;
  priority?: NotificationPriorityName;
}

export function decodeNotificationScheduled(event: RawContractEvent): ScheduledNotificationAppEvent {
  const decoded = expectDecoded(event, 'notification_scheduled');
  const creator = decoded.fields['creator'];           // topic[1]
  const notificationId = decoded.fields['notification_id']; // payload map
  const payloadVersion = decoded.fields['payload_version']; // payload map
  ...
}
```

Decoded `notification_scheduled`:

```json
{
  "eventName": "notification_scheduled",
  "category": "Notification",
  "priority": "High",
  "fields": {
    "creator": "GBVZR3XKFV6KCXOQQKTQJVQPXJRP3KZMZBXHTF4XLVKXMFKZPZXDTUA",
    "notification_id": "0x2222...2222",
    "payload_version": 1
  }
}
```

`payload_version` mirrors `CURRENT_NOTIFICATION_VERSION` from
[`base/types.rs`](../contract/contracts/hello-world/src/base/types.rs): consumers
that do not recognize the version should skip processing and log an
unsupported-version warning (the listener's
`listener/src/utils/event-utils.ts` implements exactly that rule).

The audit event shows a map payload combined with an enum topic:

```json
{
  "eventName": "audit_record_appended",
  "category": "Notification",
  "fields": {
    "notification_id": "0x2222...2222",
    "action": { "discriminant": 2, "action": "DeliveryFailed" },
    "seq": 42,
    "actor": "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGZGPXVTRLEF3P6ENXQMFBW"
  }
}
```

`action.discriminant` is the raw u32 topic; `action.action` is the resolved
`AuditAction` label, which is what audit consumers group on. `seq` is the
monotonically increasing audit sequence number; `actor` records who performed
the stage. The stored audit record keeps its own `timestamp` on-chain — the
event payload omits it for gas, so read the ledger close time for ordering.

The batch event shows a `Vec<BytesN<32>>` payload entry:

```json
{
  "eventName": "batch_notifications_created",
  "fields": {
    "creator": "GBVZR3XKFV6KCXOQQKTQJVQPXJRP3KZMZBXHTF4XLVKXMFKZPZXDTUA",
    "count": 3,
    "ids": ["0x0101...0101", "0x0202...0202", "0x0303...0303"]
  }
}
```

One `notification_scheduled` event is emitted per created notification, then
this single summary event lists every id. Correlate them (or any lifecycle
chain) through `operation_correlated`, whose `correlation_id` topic equals the
entity's 32-byte id verbatim.

---

## 4. Schema-versioned names

Event identity and schema version both live in `topic[0]`: an unsuffixed name
is v1; `<name>_v<N>` is vN. The decoder parses this exactly like the listener's
`event-schema-version.ts` and never throws on a missing name:

```typescript
const VERSIONED_NAME = /^(.+)_v([1-9]\d{0,5})$/;

export function parseEventName(raw: unknown): { baseEventName: string; schemaVersion: number } {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { baseEventName: '', schemaVersion: 1 };
  }
  const match = VERSIONED_NAME.exec(raw);
  if (!match) {
    return { baseEventName: raw, schemaVersion: 1 };
  }
  return { baseEventName: match[1], schemaVersion: Number(match[2]) };
}
```

A `notification_scheduled_v2` event therefore decodes with
`baseEventName: "notification_scheduled"` and `schemaVersion: 2`. Layouts are
looked up by the base name; unsupported versions are skipped, not mis-decoded —
the same guarantee documented in
[`docs/EVENT_SCHEMA_VERSIONING.md`](EVENT_SCHEMA_VERSIONING.md).

---

## 5. Reproducing everything locally

```sh
cd examples/event-decoding
npm install
npm start        # synthesizes + decodes one event per structure and prints them
npm test         # jest assertions for every structure, quirk, and version rule
npm run typecheck
```

The synthesizers in `src/synth.ts` build topics and payloads with the same
ScVal encodings the Soroban runtime emits (`scvSymbol`, `scvAddress`,
`scvBytes`, `scvU32`, `scvU64`, `scvI128`, `scvMap`, `scvVec`), so no network,
RPC endpoint, or deployed contract is needed. To decode live events instead,
feed `rpc.Server.getEvents` output into `decodeContractEvent` as shown in
section 1, or read the listener's stored representation from `/api/events`.

---

## 6. Common mistakes these examples avoid

- **Reading topics by fixed index without the trailing category/priority.**
  Count positions from both ends: name and actor first, category second-to-last,
  priority last.
- **Decoding `i128` amounts as `Number`.** Stroop amounts overflow safe
  integers; decode as `BigInt`/decimal string.
- **Expecting timestamps in revoked/audit events.** `revoked_at` and the audit
  event timestamp were removed for gas; use the ledger close time.
- **Treating topic[0] as arbitrary text.** It is a Symbol carrying the event
  name and, when suffixed, its schema version.
- **Dropping unknown events silently.** Return and log
  `{ supported: false }` so future event names and versions surface in
  monitoring instead of vanishing.
- **Assuming every map payload is exhaustive.** Additive keys may appear;
  ignore keys you do not know rather than failing.
