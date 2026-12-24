# Soroban Event Integration Checklist

Use this checklist whenever a PR adds, removes, renames, or changes a Soroban
contract event. It is also useful for introducing a new contract to
NotifyChain.

## Before changing a contract event

- [ ] I identified whether the change is additive or breaking.
- [ ] I read [Contract Event Topic Naming and Field Ordering Standard](../CONTRACT_EVENT_STANDARD.md).
- [ ] I read [Contract Event Schema Versioning](EVENT_SCHEMA_VERSIONING.md).
- [ ] I identified the contract layout:
  - AutoShare/standard events use `#[contractevent]` topic/data fields.
  - Channel events follow their existing layout and known deviations.
  - TaskBounty deliberately uses two-element symbol topics and positional data;
    it does not use the AutoShare category/priority layout.
- [ ] I checked for third-party/listener dependencies on topic positions,
  event names, field names, or field types.

## Required event properties

For every standard AutoShare event, verify:

- [ ] Topic `0` is a stable, snake_case event-name `Symbol`.
- [ ] Business key topics contain the actor, identifier, or address needed to
  correlate the event.
- [ ] `NotificationCategory` is indexed in the documented category position.
- [ ] `NotificationPriority` is indexed in the final priority position.
- [ ] Data fields use a stable name/type and appear in struct declaration order.
- [ ] Map-format data includes `payload_version` when the event is payload
  versioned.
- [ ] Single-value data still has an explicit and documented type.
- [ ] Required fields are not represented as ambient text or inferred by position.
- [ ] The event is emitted only after the corresponding state transition
  succeeds.
- [ ] Failure paths do not emit success/lifecycle events.
- [ ] An event ID or correlation field is available for consumers that need
  deduplication or lifecycle matching.

For new contracts, document the contract-specific layout before integrating it.
Do not assume that a leading symbol or an AutoShare topic position is universal.

## Compatibility decision

Safe additive changes may keep the current event schema version:

- [ ] A new event name was added.
- [ ] A trailing topic was added, and consumers that interpret last-topic
  positions were reviewed.
- [ ] A trailing data-field/map key was added.
- [ ] Existing topic positions and data field names/types remain unchanged.

Breaking changes must use a `_vN` event name and normally dual-emit:

- [ ] Any topic addition/removal/reordering is versioned.
- [ ] Any data field removal/rename/type change is versioned.
- [ ] The old event name remains emitted during the approved compatibility window.
- [ ] `EVENT_SCHEMA_VERSION` is bumped and the listener supported-version set is
  updated before old emission stops.
- [ ] The version is recorded in `docs/EVENT_SCHEMA_VERSIONING.md` and
  `CHANGELOG.md`.
- [ ] The old and new event names are both represented in fixtures and tests.

Do not change an existing emitted event name only to hide a schema break.

## Contract-side implementation

- [ ] The event struct is in the appropriate contract module.
- [ ] `#[contractevent]` and `#[topic]` attributes match the intended XDR layout.
- [ ] Topic types and data types are exported and named consistently.
- [ ] The event reference lists all topics and data fields.
- [ ] Contract tests assert emitted topic count, topic values, and data values.
- [ ] Tests cover success, invalid input, authorization failure, duplicate
  operations, and terminal-state operations where relevant.
- [ ] The contract's state and event are updated atomically within one
  successful invocation.
- [ ] Storage cleanup or archival behavior does not emit false lifecycle events.

Relevant source:

- [AutoShare events](../contract/contracts/hello-world/src/base/events.rs)
- [Channel events](../contract/contracts/hello-world/src/base/channel.rs)
- [TaskBounty events](../Documents/Task%20Bounty/src/events.rs)
- [Contract event reference](../CONTRACT_EVENT_REFERENCE.md)

## Listener compatibility

Every contract event must survive normalization and decoding or intentionally
fall back to raw inspection.

- [ ] `normalizeSorobanEvent()` can extract `eventId`, `contractAddress`, event
  name, event type, ledger, topics, value, and transaction hash.
- [ ] `getEventName()` can extract topic `0` for this layout.
- [ ] The listener's supported event-schema versions include a newly introduced
  version.
- [ ] `listener/src/utils/event-utils.ts` `SUPPORTED_EVENT_VERSIONS` and
  `listener/src/utils/event-schema-version.ts` `SUPPORTED_EVENT_SCHEMA_VERSIONS`
  are updated when applicable.
- [ ] `payload_version` parsing is validated for positive integer values.
- [ ] Unsupported versions are logged/skipped, not silently mis-decoded.
- [ ] A typed decoder is registered by exact event name when decoded payload
  fields are needed.
- [ ] Decoders never throw; parse failure returns `null` and the registry
  preserves the raw event.
- [ ] Unknown event names remain observable instead of crashing ingestion.
- [ ] Contract address is retained and used as the layout namespace.
- [ ] The listener contract filter accepts the event name if it is not intended
  to be ignored.
- [ ] The event is deduplicated using the listener's event ID/contract address
  model.
- [ ] Reorg, duplicate, malformed, and missing-decoder paths have tests.
- [ ] The listener consumer schema contains the event's expected topics and
  fields.
- [ ] Historical fixtures include v1 and v2 or mixed-version samples.

Run the compatibility check from `listener/`:

```bash
npm run check:event-schema -- --format table
npm run check:event-schema -- --format json
```

Relevant source:

- [Listener event normalization](../listener/src/services/event-normalization.ts)
- [Event utilities](../listener/src/utils/event-utils.ts)
- [Event schema version utility](../listener/src/utils/event-schema-version.ts)
- [Decoder registry](../listener/src/services/event-decoder-registry.ts)
- [Consumer event schema](../listener/src/schema/consumer-event-schema.json)
- [Compatibility checker](../listener/src/schema/compatibility-check.ts)
- [Compatibility tests](../listener/src/__tests__/event-schema-compatibility.test.ts)
- [Historical fixtures](../listener/src/test-fixtures/historical-events.ts)

## Dashboard integration

Unknown events must remain visible and usable as raw contract activity.

- [ ] The API response shape still provides `eventId`, `contractAddress`,
  `eventName`, `ledger`, `type`, `topic`, `value`, `txHash`, and `receivedAt`.
- [ ] `BlockchainEvent` / dashboard types include any new fields the UI uses.
- [ ] `EVENT_TYPE_PRESENTATIONS` contains a presentation for new event names
  where a branded label/icon/category is desired.
- [ ] Unknown event names fall back to `UNKNOWN_EVENT_TYPE_PRESENTATION`.
- [ ] Category filtering maps the event to the correct presentation category.
- [ ] Event-name and contract filters can discover the event.
- [ ] Topic filters work with the actual normalized topic array.
- [ ] Notification lifecycle events update `notificationStatus` correctly.
- [ ] Event-detail views read only fields the listener/API guarantees.
- [ ] Missing fields show a clear fallback instead of a crash or `undefined`
  copy.
- [ ] Unknown payload versions do not break cards, tables, drawers, or charts.
- [ ] Dashboard fixtures cover the new event and an unknown/raw event.
- [ ] Dashboard tests cover new-event display and fallback rendering.
- [ ] External delivery/provider behavior is unchanged unless intentionally in
  scope.

Relevant source:

- [Dashboard event type](../dashboard/src/types/event.ts)
- [Event type presentation mapping](../dashboard/src/utils/eventTypeMapping.ts)
- [Dashboard event API client](../dashboard/src/services/eventsApi.ts)
- [Dashboard event store](../dashboard/src/store/eventStore.ts)
- [Event filtering](../dashboard/src/utils/eventData.ts)

## Documentation and PR checks

- [ ] The event appears in [CONTRACT_EVENT_REFERENCE.md](../CONTRACT_EVENT_REFERENCE.md).
- [ ] Topic and data layouts are consistent with
  [CONTRACT_EVENT_STANDARD.md](../CONTRACT_EVENT_STANDARD.md).
- [ ] Breaking migration steps are documented.
- [ ] [CHANGELOG.md](../CHANGELOG.md) records user-visible or integrator-visible
  event changes.
- [ ] Example fixtures match the Rust struct and actual RPC shape.
- [ ] Off-chain consumers and dashboard releases are scheduled before an old
  contract event is removed.
- [ ] The PR description includes compatibility classification:
  additive, breaking, or contract-specific.

## Verification commands

Run only the relevant suites, but include contract/event changes in each affected
layer:

```bash
# Contracts
cd contract/contracts/hello-world
cargo fmt -- --check
cargo test --workspace --all-features

# Listener
cd listener
npm run typecheck
npm run check:event-schema -- --format table
npm test -- src/__tests__/event-schema-compatibility.test.ts
npm test -- src/services/event-decoder-registry.test.ts
npm test

# Dashboard
cd dashboard
npm run lint
npm run build
npm test

# Documentation
cd ..
npm run check:links
```

Before opening the PR, copy this section into the description and mark each
applicable item:

```text
## Soroban event integration checklist
- [ ] Contract event properties and compatibility checked
- [ ] Listener schema, decoder, fixtures, and fallback checked
- [ ] Dashboard mapping, rendering, filters, and unknown-event fallback checked
- [ ] Contract/listener/dashboard verification commands run
- [ ] Event reference, versioning, changelog, and migration docs updated
```
