# Contract Event Decoding Examples (TypeScript)

Runnable TypeScript examples showing how NotifyChain Soroban contract events
map to application-level objects (issue #1352). They cover every payload
structure the contract publishes today:

| Structure | Representative event | Where |
| --- | --- | --- |
| topics only (no payload) | `contract_paused` | `src/synth.ts` / `buildContractPaused` |
| single-value `BytesN<32>` | `autoshare_created` | `buildAutoshareCreated` |
| single-value `Address` | `admin_transferred` | `buildAdminTransferred` |
| single-value `i128` (stroops) | `withdrawal` | `buildWithdrawal` |
| single-value `u64` timestamp | `notification_delivered` | `buildNotificationDelivered` |
| map payload (`BytesN<32>` + `u32`) | `notification_scheduled` | `buildNotificationScheduled` |
| map payload (`u64` + `String`) | `notification_archived` | `buildNotificationArchived` |
| map payload + enum topic | `audit_record_appended` | `buildAuditRecordAppended` |
| map payload with `Vec<BytesN<32>>` | `batch_notifications_created` | `buildBatchNotificationsCreated` |
| map payload with `bool` | `channel_preference_updated` | `buildChannelPreferenceUpdated` |
| category topic, no priority | `channel_subscribed` | `buildChannelSubscribed` |
| no category/priority topics | `nonce_consumed` | `buildNonceConsumed` |

## Layout

- `src/contract-events.ts` — TypeScript mirror of `base/events.rs` (and the
  channel/nonce event modules): enum discriminants plus a layout registry
  describing the topics and payload of every v1 event.
- `src/decode.ts` — turns raw RPC `topic`/`value` ScVals into decoded
  application objects; typed accessors for the events integrations consume
  most often (`decodeNotificationScheduled`, `decodeWithdrawal`,
  `decodeAuditRecordAppended`, `decodeBatchNotificationsCreated`).
- `src/synth.ts` — builds synthetic events with the exact ScVal encodings
  Soroban produces, so decoding is demonstrated offline and reproducibly.
- `src/index.ts` — structure tour: synthesizes one event per row above, decodes
  it, prints the application object.
- `__tests__/event-decoding.test.ts` — pins the decoded fields for every
  structure, the `_v<N>` schema-name handling, the two layout quirks, and
  additive map-key tolerance.

## Running

```sh
cd examples/event-decoding
npm install
npm start        # prints the decoded object for every structure
npm test         # jest assertions over every decoded structure
npm run typecheck
```

No listener, RPC endpoint, or contract deployment is required — everything is
synthesized locally.

## Where the shapes come from

- Contract definitions: `contract/contracts/hello-world/src/base/events.rs`,
  `.../src/base/channel.rs`, `.../src/base/nonce.rs`.
- RPC envelope and XDR decoding background:
  [`STELLAR_EVENT_DECODING_COOKBOOK.md`](../../STELLAR_EVENT_DECODING_COOKBOOK.md).
- Field-by-field guide with decoded examples:
  [`docs/CONTRACT_EVENT_DECODING_TYPESCRIPT.md`](../../docs/CONTRACT_EVENT_DECODING_TYPESCRIPT.md).
- Listener-side counterparts these examples stay aligned with:
  `listener/src/utils/event-utils.ts`,
  `listener/src/utils/event-schema-version.ts`,
  `listener/src/services/event-normalization.ts`.

## Consuming real events instead of synthesized ones

Swap the builders for the RPC client shown in the guide above:

```typescript
const server = new StellarSDK.rpc.Server(process.env.STELLAR_RPC_URL!);
const page = await server.getEvents({
  startLedger,
  filters: [{ type: 'contract', contractIds: [process.env.CONTRACT_ID!] }],
  limit: 100,
});
for (const event of page.events) {
  const decoded = decodeContractEvent({ topic: event.topic, value: event.value });
  if (!decoded.supported) continue; // log-and-skip unknown names/versions
  console.log(decoded.eventName, decoded.fields);
}
```

Alternatively consume the listener's normalized REST representation
(`/api/events`) exactly as `examples/ts/02-events-retrieval.ts` does, and apply
these decoders to the raw topic/value payloads it exposes.
