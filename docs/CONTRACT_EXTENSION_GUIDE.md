# Contract Extension Development Guide

This guide explains how to add a new Soroban contract (or extend an existing one) in Notify-Chain and integrate its events with the off-chain listener.

## Repository contract layout

Current on-chain code lives primarily in:

- `contract/contracts/hello-world/` — main AutoShare-style Soroban contract
- `Documents/Task Bounty/` — example TaskBounty contract

The main contract uses a modular structure:

- `src/lib.rs` — contract entrypoint (`#[contractimpl]`) and public methods
- `src/*_logic.rs` — domain logic (autoshare, channel, preferences, reputation, template registry)
- `src/base/` — shared types, errors, events, validation
- `src/interfaces/` — interface/trait definitions
- `src/tests/` — contract tests

## Recommended process for adding a new contract

### 1. Choose the contract location

- Add a new crate under `contract/contracts/<your-contract>/` for a new Soroban contract in the workspace.
- Update `contract/Cargo.toml` workspace members only if needed (the workspace already includes `contracts/*`).
- For a standalone example/reference contract, follow the `Documents/Task Bounty/` pattern.

### 2. Define the contract structure

Create the standard Soroban layout:

```text
contract/contracts/<your-contract>/
  Cargo.toml
  src/
    lib.rs
    base/
      errors.rs
      events.rs
      types.rs
    interfaces/
      <name>.rs
    <domain>_logic.rs
  tests/ (or src/tests/)
```

Recommended conventions (match existing code):

- Keep `lib.rs` thin: validate/auth/dispatch, then delegate to logic modules.
- Put shared data types in `base/types.rs`.
- Put contract errors in `base/errors.rs` and return typed errors from logic.
- Put event structs in `base/events.rs`.

### 3. Define and emit events (event integration requirements)

Notify-Chain relies on events for off-chain indexing/notifications. Every important state change should emit a typed event.

#### Event requirements

- Use `#[contractevent]` structs in `base/events.rs`.
- Include topics for fields consumers will filter on (e.g. actor, contract/entity id).
- Include `category` and `priority` topics (see existing events) for downstream routing/filtering.
- Keep event names stable once published; treat renames/topic changes as breaking.
- Emit events only after successful state mutation (avoid emitting on failed paths).

#### Example event

```rust
use soroban_sdk::{contractevent, Address, BytesN};
use crate::base::events::{NotificationCategory, NotificationPriority};

#[contractevent(data_format = "single-value")]
#[derive(Clone)]
pub struct ThingCreated {
    #[topic]
    pub creator: Address,
    #[topic]
    pub category: NotificationCategory,
    #[topic]
    pub priority: NotificationPriority,
    pub id: BytesN<32>,
}
```

#### Emit from logic

```rust
ThingCreated {
    creator: creator.clone(),
    category: NotificationCategory::Group,
    priority: NotificationPriority::Medium,
    id: id.clone(),
}
.publish(&env);
```

### 4. Identify required implementation interfaces

At minimum, a new Notify-Chain-compatible contract should provide:

- **Initialization/admin interface** (if privileged actions exist): initialize admin, auth checks, pause/unpause where relevant.
- **Core domain methods**: create/update/delete or equivalent state transitions.
- **Read methods** for dashboard/indexer verification (`get_*`, list/query methods).
- **Event definitions** for each externally meaningful state transition.
- **Error surface** (`base/errors.rs`) with stable, descriptive variants.
- **Versioning hook** (e.g. `version()` or metadata) when the project expects upgrade/runtime inspection.

For listener integration, the contract must expose events that can be identified by topic/name as configured in `CONTRACT_ADDRESSES`.

### 5. Integrate with the off-chain listener

1. Deploy/invoke the contract on the target network.
2. Add the contract address to listener config (`listener/.env`):

```env
CONTRACT_ADDRESSES=[{"address":"C...YOUR_CONTRACT_ID...","events":["*"]}]
```

3. Start/restart the listener. It polls RPC and ingests matching events.
4. Confirm ingestion:

```bash
curl http://localhost:8787/health
curl http://localhost:8787/api/events?limit=10
```

5. If using the dashboard, point `VITE_API_URL` to the listener and verify the event appears.

#### Event naming/filtering notes

- The listener configuration supports event filters per contract. Use `["*"]` during development.
- Narrow to specific event names in production to reduce noise.
- Keep a stable mapping document when adding new events (see `CONTRACT_EVENT_REFERENCE.md`).

### 6. Tests and verification

- Add unit tests for state transitions and emitted events in `src/tests/`.
- Run contract tests from `contract/`:

```bash
cargo test
```

- For workspace/CI parity, also run:

```bash
cargo test --workspace --all-features
```

(Only when toolchain/dependencies are available in your environment.)

## Practical extension example (add a "Project Alert" contract)

This example shows the minimal path to add a new contract that emits an alert event consumed by the listener.

1. **Create crate**: `contract/contracts/project-alert/` with `lib.rs`, `base/events.rs`, `base/errors.rs`.
2. **Add event**:

```rust
#[contractevent]
#[derive(Clone)]
pub struct AlertRaised {
    #[topic]
    pub actor: Address,
    #[topic]
    pub category: NotificationCategory,
    #[topic]
    pub priority: NotificationPriority,
    pub project_id: BytesN<32>,
    pub message: String,
}
```

3. **Add method** in `lib.rs`:

```rust
pub fn raise_alert(env: Env, actor: Address, project_id: BytesN<32>, message: String) {
    actor.require_auth();
    // persist state...
    AlertRaised {
        actor,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::High,
        project_id,
        message,
    }.publish(&env);
}
```

4. **Add tests** asserting state + event publication.
5. **Deploy contract** and configure listener:

```env
CONTRACT_ADDRESSES=[{"address":"C...PROJECT_ALERT_CONTRACT...","events":["AlertRaised"]}]
```

6. **Verify**: call `raise_alert`, then confirm it appears in `GET /api/events` and the dashboard.

## Checklist

- [ ] Contract crate/module structure created
- [ ] Typed errors added
- [ ] Event structs defined with topics + category/priority
- [ ] Events emitted after successful state changes
- [ ] Public interface methods documented
- [ ] Tests cover success/failure and event emission
- [ ] Listener `CONTRACT_ADDRESSES` updated
- [ ] Event visible via listener API/dashboard

## Related docs

- [Contract Event Reference](../CONTRACT_EVENT_REFERENCE.md)
- [Contract Upgrade Guide](../CONTRACT_UPGRADE_GUIDE.md)
- [Architecture Overview](../ARCHITECTURE_OVERVIEW.md)
- [Listener Configuration](./LISTENER-CONFIGURATION.md)
