# Task Ownership Transfer System

## Overview

Controlled ownership transfer mechanism for TaskBounty tasks on the Stellar Soroban smart contract, enabling task creators to transfer administration responsibilities to other authorized accounts.

## Problem Solved

Task creators may need to hand off task administration (changing requirements, deadline adjustments, payment handling) to another authorized account after creation.

- ✅ **Only current owner can initiate** - Authorization verified on-chain
- ✅ **Recipient must authorize acceptance** - Two-stage confirmation prevents accidental transfers
- ✅ **Ownership changes reflected in storage** - Persistent contract state updated
- ✅ **Events emitted** - Off-chain systems notified of ownership changes

## Architecture

### Core Components

1. **TaskBounty** - Task with owner field
2. **OwnershipTransfer** - Pending transfer record
3. **OwnershipTransferLogic** - Transfer operation implementation
4. **OwnershipTransferError** - Error codes for transfer failures
5. **Events** - Transfer state change notifications

### Storage Model

```
Task Storage:
  key: "task:{task_id}" → TaskBounty { owner, ... }

Transfer Storage:
  key: "ownership_transfer:{task_id}:{transfer_id}" → OwnershipTransfer { ... }
```

## Transfer Flow

### Happy Path: Successful Transfer

```
1. Owner initiates transfer
   ├─ Verifies owner is caller
   ├─ Verifies task exists and is transferable
   ├─ Verifies recipient is different from owner
   ├─ Creates OwnershipTransfer record (Pending)
   └─ Emits OwnershipTransferInitiated event

2. Recipient receives notification
   └─ Off-chain system processes event

3. Recipient accepts
   ├─ Verifies recipient is caller
   ├─ Verifies transfer is Pending and not expired
   ├─ Updates task.owner to recipient
   ├─ Updates transfer status to Accepted
   └─ Emits OwnershipTransferAccepted event

4. Ownership change complete
   └─ New owner can manage task
```

### Rejection Path

```
1. Owner initiates transfer

2. Recipient rejects
   ├─ Verifies recipient is caller
   ├─ Verifies transfer is Pending
   ├─ Updates transfer status to Rejected
   ├─ Emits OwnershipTransferRejected event
   └─ Task ownership unchanged
```

### Cancellation Path

```
1. Owner initiates transfer

2. Owner changes mind (before acceptance)
   ├─ Verifies original owner is caller
   ├─ Verifies transfer is Pending
   ├─ Updates transfer status to Cancelled
   ├─ Emits OwnershipTransferCancelled event
   └─ Transfer marked terminal
```

### Expiration Path

```
1. Owner initiates transfer (expires after 7 days)

2. Time passes beyond expiration

3. Any party attempts action on expired transfer
   ├─ Checks expiration time
   ├─ Marks transfer as Expired
   └─ Returns TransferExpired error
```

## API Reference

### Initiate Transfer

```rust
pub fn initiate_transfer(
    env: Env,
    caller: Address,           // Must be current task owner
    input: InitiateTransferInput {
        task_id: BytesN<32>,   // Which task to transfer
        new_owner: Address,    // Who will receive it
        reason: String,        // Why (optional)
    }
) -> Result<OwnershipTransfer, Error>
```

**Authorization:** Current task owner only

**Validation:**
- Task must exist
- Task must be in transferable state (Pending, Active)
- Recipient must be different from current owner
- Recipient cannot be contract itself
- Transfer must not already exist in Pending state

**Effects:**
- Creates OwnershipTransfer record with Pending status
- Sets expiration to 7 days from now
- Emits OwnershipTransferInitiated event

**Errors:**
- `NotOwner` - Caller is not task owner
- `TaskNotFound` - Task doesn't exist
- `TaskNotTransferable` - Task is not in transferable state
- `InvalidRecipient` - Recipient equals current owner

---

### Accept Transfer

```rust
pub fn accept_transfer(
    env: Env,
    caller: Address,           // Must be proposed recipient
    task_id: BytesN<32>        // Which transfer to accept
) -> Result<OwnershipTransfer, Error>
```

**Authorization:** Proposed recipient only

**Validation:**
- Transfer must exist
- Transfer must be in Pending status
- Transfer must not be expired
- Caller must be the proposed recipient

**Effects:**
- Updates task.owner to recipient
- Updates transfer.status to Accepted
- Emits OwnershipTransferAccepted event
- Transfer becomes terminal (no further changes possible)

**Errors:**
- `NotRecipient` - Caller is not proposed recipient
- `TransferNotFound` - Transfer doesn't exist
- `TransferAlreadyProcessed` - Transfer already has terminal status
- `TransferExpired` - Transfer has expired

---

### Reject Transfer

```rust
pub fn reject_transfer(
    env: Env,
    caller: Address,           // Must be proposed recipient
    task_id: BytesN<32>        // Which transfer to reject
) -> Result<OwnershipTransfer, Error>
```

**Authorization:** Proposed recipient only

**Validation:**
- Transfer must exist
- Transfer must be in Pending status
- Transfer must not be expired
- Caller must be the proposed recipient

**Effects:**
- Updates transfer.status to Rejected
- Emits OwnershipTransferRejected event
- Task ownership remains unchanged
- Transfer becomes terminal

**Errors:**
- `NotRecipient` - Caller is not proposed recipient
- `TransferNotFound` - Transfer doesn't exist
- `TransferAlreadyProcessed` - Transfer already has terminal status
- `TransferExpired` - Transfer has expired

---

### Cancel Transfer

```rust
pub fn cancel_transfer(
    env: Env,
    caller: Address,           // Must be original owner
    task_id: BytesN<32>        // Which transfer to cancel
) -> Result<OwnershipTransfer, Error>
```

**Authorization:** Original owner only

**Validation:**
- Transfer must exist
- Transfer must be in Pending status
- Caller must be the original owner
- Can only cancel before recipient acceptance

**Effects:**
- Updates transfer.status to Cancelled
- Emits OwnershipTransferCancelled event
- Task ownership remains unchanged
- Transfer becomes terminal

**Errors:**
- `NotOwner` - Caller is not original owner
- `TransferNotFound` - Transfer doesn't exist
- `TransferAlreadyProcessed` - Transfer already has terminal status

---

### Get Transfer

```rust
pub fn get_transfer(
    env: Env,
    task_id: BytesN<32>        // Which task
) -> Result<OwnershipTransfer, Error>
```

**Returns:** Current OwnershipTransfer record for task (if any)

**Errors:**
- `TransferNotFound` - No pending transfer for this task

## Events

### OwnershipTransferInitiated

Emitted when owner initiates a transfer.

```rust
{
    task_id: BytesN<32>,      // Task being transferred
    from: Address,            // Current owner
    to: Address,              // Proposed new owner
    expires_at: u64,          // Unix timestamp (7 days)
}
```

**When:** Owner calls `initiate_transfer()`

---

### OwnershipTransferAccepted

Emitted when recipient accepts a transfer.

```rust
{
    task_id: BytesN<32>,      // Task that was transferred
    from: Address,            // Previous owner
    to: Address,              // New owner (recipient)
}
```

**When:** Recipient calls `accept_transfer()`
**Effect:** Task owner is now `to` address

---

### OwnershipTransferRejected

Emitted when recipient rejects a transfer.

```rust
{
    task_id: BytesN<32>,      // Task in rejected transfer
    from: Address,            // Original owner
    to: Address,              // Who rejected
}
```

**When:** Recipient calls `reject_transfer()`
**Effect:** Task ownership unchanged

---

### OwnershipTransferCancelled

Emitted when transfer is cancelled or expires.

```rust
{
    task_id: BytesN<32>,      // Task in cancelled transfer
    from: Address,            // Original owner
    to: Address,              // Proposed recipient
    reason: String,           // "cancelled_by_owner", "expired", etc.
}
```

**When:** 
- Original owner calls `cancel_transfer()`
- Transfer naturally expires
- Any operation on expired transfer

---

## Configuration

### TransferConfig

```rust
pub struct TransferConfig {
    // How long (in seconds) a transfer request remains valid
    pub transfer_expiration_secs: u64,          // Default: 7 days (604,800 seconds)
    
    // Maximum number of pending transfers per task
    pub max_pending_transfers_per_task: u32,    // Default: 5
    
    // Whether to allow transfer of completed tasks
    pub allow_transfer_completed_tasks: bool,   // Default: false
    
    // Whether to allow transfer of cancelled tasks
    pub allow_transfer_cancelled_tasks: bool,   // Default: false
}
```

## State Transitions

```
Task States:
  Pending ──initiate──→ Pending (can transfer)
    ↓
  Active  ──initiate──→ Active (can transfer)
    ↓
  Completed ──X→ (cannot transfer)
    ↓
  Cancelled ──X→ (cannot transfer)
    ↓
  Archived ──X→ (cannot transfer)

Transfer States:
  Pending ──accept──→ Accepted (terminal)
    ↓     ──reject──→ Rejected (terminal)
    ├─────cancel──→ Cancelled (terminal)
    └──expire──→ Expired (terminal)
```

## Real-World Scenarios

### Scenario 1: Team Reorganization

```
Current state:
  - Alice created task "Build API"
  - Deadline approaching, Alice taking leave

Action:
  1. Alice initiates transfer to Bob
     → Event: OwnershipTransferInitiated
  2. Bob accepts
     → Event: OwnershipTransferAccepted
     → Bob now owns "Build API" task
  3. Bob can now adjust deadline, requirements, etc.
```

### Scenario 2: Accidental Transfer

```
Current state:
  - Alice created task "Review Code"
  - Alice initiates transfer to Bob (typo - wrong person)

Action:
  1. Alice calls cancel_transfer before Bob sees it
     → Event: OwnershipTransferCancelled
  2. Task still owned by Alice
  3. Alice can try again with correct recipient
```

### Scenario 3: Recipient Rejection

```
Current state:
  - Alice created task "Data Analysis"
  - Alice initiates transfer to Bob

Action:
  1. Bob reviews the task requirements
  2. Bob calls reject_transfer (too much work)
     → Event: OwnershipTransferRejected
  3. Task still owned by Alice
  4. Alice can transfer to someone else
```

### Scenario 4: Transfer Expiration

```
Current state:
  - Alice initiated transfer to Bob
  - 8 days pass (beyond 7-day expiration)

Action:
  1. Bob tries to accept
     → Error: TransferExpired
     → Event: OwnershipTransferCancelled (reason: expired)
  2. Task still owned by Alice
  3. Alice must initiate a new transfer if still desired
```

## Security Considerations

### Authorization
- ✅ Only current owner can initiate
- ✅ Only proposed recipient can accept/reject
- ✅ Only original owner can cancel before acceptance
- ✅ All operations verified on-chain

### Validation
- ✅ Recipient cannot be current owner (prevents self-transfer)
- ✅ Recipient cannot be contract address (prevents lock-out)
- ✅ Transfers must not already exist in Pending state
- ✅ Task must be in transferable state

### Expiration
- ✅ Automatic expiration prevents indefinite pending transfers
- ✅ Expired transfers prevent orphaned tasks
- ✅ Configurable expiration time (default 7 days)

### Auditability
- ✅ All events logged with timestamp and participants
- ✅ Transfer records maintain full history
- ✅ Terminal states prevent replay of actions

## Testing

### Unit Tests
- Authorization checks (NotOwner, NotRecipient)
- State validation (transferable, not expired)
- Error cases (invalid recipient, task not found)
- Status transitions

### Integration Tests
- Full transfer acceptance flow
- Rejection and cancellation flows
- Expiration scenarios
- Concurrent transfers
- Event emission and data

### Acceptance Tests
- Multiple task transfers
- Authorization boundaries
- State consistency
- Event ordering

## Performance

- **Storage per transfer:** ~200 bytes (task_id + addresses + timestamps + status)
- **Operation latency:** O(1) - direct key lookup
- **Memory:** Minimal - single record per transfer

## Future Enhancements

- [ ] Conditional transfers (e.g., "accept if deadline extended to X")
- [ ] Transfer with acknowledgment requirements (3+ party consensus)
- [ ] Scheduled transfers (transfer at specific time)
- [ ] Transfer with payment (recipient pays fee)
- [ ] Transfer history/audit trail queries
- [ ] Batch transfers (multiple tasks to same recipient)
- [ ] Transfer templates/presets
- [ ] Integration with task completion workflow

## Compliance

- ✅ Deterministic on-chain verification
- ✅ Atomic state changes (transfer succeeds fully or fails fully)
- ✅ No side effects outside transfer operation
- ✅ Full event transparency
- ✅ Immutable event records
- ✅ Audit trail preservation

## References

- Soroban Contract Development Guide
- Event Emission Best Practices
- Authorization Patterns
- State Management in Smart Contracts
