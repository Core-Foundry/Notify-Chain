# Soroban Contract Storage Reference

This reference describes the contract state currently implemented by the
`contract/contracts/hello-world/src` AutoShare contract. It complements the
[contract upgrade guide](CONTRACT_UPGRADE_MIGRATION_GUIDE.md), which explains
how state behaves across contract deployments.

Storage key and type definitions must be changed carefully: Soroban serializes
contract storage values and enum discriminants, and existing ledger entries are
not rewritten automatically.

## Storage scopes

| Scope | Use in this contract | Lifetime |
| --- | --- | --- |
| **Instance** | Small, frequently read configuration: admin, pause state, fee, supported tokens, ownership handoff, network ID, delivery sequence, and audit sequence | Instance data has the contract instance's TTL. The contract does not currently call `extend_instance_ttl`; operational tooling must keep the instance alive. |
| **Persistent** | Entity and history state keyed by a contract-specific key | Each persistent ledger entry has its own TTL. Reads do not implicitly keep it alive; entries are extended explicitly where the contract implements lifecycle management. |
| **Temporary** | Short-lived, per-ledger state | No temporary storage is currently used in this contract. Do not assume temporary storage is appropriate for compliance history or durable configuration. |

The contract state scopes are implemented with `env.storage().instance()`,
`env.storage().persistent()`, and (by absence) no `temporary()` calls.

## Instance storage keys

Instance keys are string-valued `&str` constants in
[autoshare_logic.rs](../contract/contracts/hello-world/src/autoshare_logic.rs).
They are small or read on many calls.

| Key | Type | Meaning | Writer / reader |
| --- | --- | --- | --- |
| `Admin` | `Address` | Current contract administrator | `initialize_admin`, ownership transfer; `require_admin` / other privileged calls |
| `IsPaused` | `bool` | Whether mutating operations are paused | `pause` / `unpause`; mutation guards |
| `UsageFee` | `u32` | Per-use fee in the contract's configured units | `set_usage_fee`, initialized to `10` |
| `SuppTkns` | `Vec<Address>` | Supported token allow-list | `add_supported_token` / `remove_supported_token`; top-up validation |
| `PendOwner` | `Address` | Nominated owner during two-step ownership transfer | `initiate_ownership_transfer` / `accept_ownership` |
| `DelivSeq` | `u64` | Monotonically increasing delivery-sequence counter | Idempotent delivery helpers |
| `NetworkId` | `BytesN<32>` | Ledger network ID captured during initialization | `initialize_with_network` / network validation |
| `AuditSeq` | Instance storage value under `DataKey::AuditSeq` | Sequence number for the append-only audit log | `append_audit_record` |

The instance TTL is separate from each notification's application expiration.
Pausing the contract or losing an instance entry is not the same as a
notification expiring.

## Persistent storage keys

The main key enum is `DataKey` in
[autoshare_logic.rs](../contract/contracts/hello-world/src/autoshare_logic.rs).
The named keys below are the durable structures contributors must account for.

| Key | Stored value | Purpose |
| --- | --- | --- |
| `DataKey::AutoShare(BytesN<32>)` | `AutoShareDetails` | Group record, including embedded `members`, usage counters, priority, and active state |
| `DataKey::AllGroups` | `Vec<BytesN<32>>` | Ordered enumeration of group identifiers |
| `DataKey::UserPaymentHistory(Address)` | Payment history value | Payments attributed to a payer |
| `DataKey::GroupPaymentHistory(BytesN<32>)` | Payment history value | Payments attributed to a group |
| `DataKey::ScheduledNotification(BytesN<32>)` | `ScheduledNotification` | Active notification record, bounded by `created_at` and `expires_at` |
| `DataKey::AuditLog` | `Vec<AuditRecord>` | Append-only notification lifecycle audit records |
| `DataKey::NotificationRevokers(BytesN<32>)` | Revoker state | Addresses authorized to revoke a notification |
| `DataKey::NotificationLimits` | `NotificationLimits` | Payload and lifetime limits |
| `DataKey::RegisteredCategories` | Registered category value | Registered notification categories |
| `DataKey::SchemaVersion` | `u32` | On-chain notification schema generation |
| `DataKey::ChannelMetadata(BytesN<32>)` | `ChannelMetadata` | Separate group/channel descriptive metadata |
| `DataKey::ArchivedNotification(BytesN<32>)` | `ArchivedNotification` | Immutable copy after expiration, cancellation, or delivery |
| `DataKey::DeliveryIdempotency(BytesN<32>)` | `IdempotencyRecord` | Outcome for a caller-supplied delivery key |
| `DataKey::NetworkId` | Network identifier | Legacy/declaration entry in `DataKey`; active network locking uses instance `NetworkId` |

Additional persistent key namespaces keep related state separated:

| Namespace | Key | Stored value |
| --- | --- | --- |
| `ChannelDataKey` | `Channel(id)`, `AllChannels`, `Subscription(channel, subscriber)`, `ChannelSubscribers(channel)` | Channel and subscription state, defined in [base/channel.rs](../contract/contracts/hello-world/src/base/channel.rs) |
| Recipient preferences | tuple `(0x5052, Address)` | `RecipientPreferences`, defined in [base/preferences.rs](../contract/contracts/hello-world/src/base/preferences.rs) |
| `TemplateKey` | `Template(id)` | `NotificationTemplate`, defined in [template_registry_logic.rs](../contract/contracts/hello-world/src/template_registry_logic.rs) |
| `ReputationKey` | `Sender(address)` | `SenderReputation`, defined in [reputation_logic.rs](../contract/contracts/hello-world/src/reputation_logic.rs) |
| `NonceKey` | `Next(signer, operation)`, `Consumed(signer, operation, nonce)` | Replay protection state, defined in [base/nonce.rs](../contract/contracts/hello-world/src/base/nonce.rs) |
| `IdempotencyKey` | `Record(caller-key)` | `IdempotencyRecord`, defined in [base/idempotency.rs](../contract/contracts/hello-world/src/base/idempotency.rs) |

The contract intentionally embeds group members in `AutoShareDetails.members`.
Do not add `GroupMembers(id)` as a second copy. The former persistent
`IsPaused` `DataKey` variant was also removed; pause state now lives in instance
storage under `IsPaused`.

## Expiration and cleanup

There are two different lifetimes:

1. **Application expiration** is the notification timestamp
   `ScheduledNotification.expires_at`. Interactions reject notifications once
   the ledger timestamp reaches this value.
2. **Soroban ledger-entry TTL** is storage eviction protection. It is not
   application authorization and is independent of `expires_at`.

Scheduled notifications use these persistent-entry TTL constants:

| Constant | Ledgers | Approximate duration at 5 seconds/ledger |
| --- | ---: | --- |
| `NOTIFICATION_TTL_THRESHOLD` | 17,280 | 1 day |
| `NOTIFICATION_TTL_EXTEND_TO` | 518,400 | 30 days |

A notification write calls `extend_ttl` so a live record's storage TTL is
normally renewed to 30 days. `cleanup_expired_records` is an admin-only
operation that:

- archives a record as `archive_reason = "expired"`;
- removes the active `DataKey::ScheduledNotification(id)` entry;
- leaves live records in place and refreshes their TTL;
- ignores unknown identifiers.

Archival preserves a copy in `DataKey::ArchivedNotification(id)`. Audit
history and other immutable/historical values are not cleaned up by this
operation.

Instance storage and persistent entries both depend on ledger TTL. Deployments
must use Stellar/Soroban tooling or operational automation to extend instance
TTL before eviction in production.

## Reading and updating storage

Reading a persistent value and returning a default is the common pattern:

```rust
let key = DataKey::ScheduledNotification(notification_id.clone());
let notification: Option<ScheduledNotification> =
    env.storage().persistent().get(&key);
```

Updating an existing entity should load, modify, and write the same key:

```rust
let key = DataKey::ScheduledNotification(notification_id.clone());
let mut notification: ScheduledNotification = env
    .storage()
    .persistent()
    .get(&key)
    .ok_or(Error::NotFound)?;

notification.revoked_by = Some(caller.clone());
notification.revoked_at = Some(env.ledger().timestamp());
notification.delivered = false;

env.storage().persistent().set(&key, &notification);
```

Instance configuration is read and written directly:

```rust
let admin: Address = env
    .storage()
    .instance()
    .get(&"Admin")
    .ok_or(Error::NotInitialized)?;

env.storage().instance().set(&"Admin", &new_admin);
```

Actual production code uses the private constants `INSTANCE_ADMIN`,
`INSTANCE_PAUSED`, and others rather than repeating string literals. Prefer
those constants or introduce a new named constant for a new instance key.

## Choosing where new state belongs

Use this decision table when adding contract state:

| State characteristic | Recommended scope/key |
| --- | --- |
| One global value read on almost every call | Instance key (`Address`, `bool`, `u32`, `Vec`, or a small struct) |
| One record per entity or address | Persistent key enum variant with an ID/address parameter |
| User preference for one address | Persistent tuple key or an address-parameterized enum |
| Immutable history or compliance record | Persistent append-only log/archive; never instance or temporary |
| Expiring delivery record | Persistent, because cleanup and archival need ledger-independent persisted state; define application expiry separately from ledger TTL |
| Authorization nonce or replay key | Persistent key enum; never an instance counter alone when per-signer/per-operation tracking is required |
| Ephemeral cache that can disappear without audit impact | Temporary storage may be suitable, but this contract does not use it today; document and test TTL behavior |

Before adding storage:

1. Identify whether the state is global or entity-keyed.
2. Choose the smallest stable key namespace and exact Rust value type.
3. Decide whether it is authoritative history, live state, or derived/cache
   state.
4. Define application expiration and Soroban ledger TTL independently.
5. Add read, write, and cleanup behavior plus focused lifecycle tests.
6. Add public query methods only when contributors/off-chain consumers need
   direct access.

## Storage compatibility

- Never reuse an existing key variant or instance key for a different meaning
  or value type.
- Never reorder or change fields in an existing `#[contracttype]` struct
  without a migration/versioning plan.
- Renaming or reordering enum variants changes its serialized discriminants.
- Add fields carefully: old ledger values may not contain new fields. Deploy
  a fresh contract or provide migration/replay logic before changing deployed
  state.
- Keep old key variants or record fallback reads where compatibility requires
  migration.
- Update storage tests and add a regression test that reads or simulates the
  old shape before deploying the change.
- Updating this contract as in-place code does not automatically migrate
  storage. Contracts are normally redeployed with new contract IDs and state
  is replayed or exported/imported as described in
  [CONTRACT_UPGRADE_MIGRATION_GUIDE.md](CONTRACT_UPGRADE_MIGRATION_GUIDE.md).

The storage optimization history is test-pinned by
[storage_optimization_test.rs](../contract/contracts/hello-world/src/tests/storage_optimization_test.rs)
and lifecycle behavior is covered by
[storage_lifecycle_test.rs](../contract/contracts/hello-world/src/tests/storage_lifecycle_test.rs).
