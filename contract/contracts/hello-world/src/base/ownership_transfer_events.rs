/**
 * Ownership Transfer Events
 *
 * Events emitted during ownership transfer operations
 */

use soroban_sdk::{contracttype, Address, BytesN, String};

/// Emitted when an owner initiates a task ownership transfer
///
/// # Fields
/// - task_id: The task being transferred
/// - from: Current owner (who initiated)
/// - to: Proposed new owner (must accept)
/// - expires_at: Unix timestamp when transfer expires if not acted upon
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnershipTransferInitiated {
    pub task_id: BytesN<32>,
    pub from: Address,
    pub to: Address,
    pub expires_at: u64,
}

/// Emitted when a proposed owner accepts an ownership transfer
///
/// # Fields
/// - task_id: The task that was transferred
/// - from: Previous owner
/// - to: New owner (who accepted)
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnershipTransferAccepted {
    pub task_id: BytesN<32>,
    pub from: Address,
    pub to: Address,
}

/// Emitted when a proposed owner rejects an ownership transfer
///
/// # Fields
/// - task_id: The task that was rejected
/// - from: Original owner
/// - to: Proposed owner (who rejected)
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnershipTransferRejected {
    pub task_id: BytesN<32>,
    pub from: Address,
    pub to: Address,
}

/// Emitted when an ownership transfer is cancelled or expires
///
/// # Fields
/// - task_id: The task transfer that was cancelled
/// - from: Original owner
/// - to: Proposed owner
/// - reason: Why transfer was cancelled ("cancelled_by_owner", "expired", etc.)
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnershipTransferCancelled {
    pub task_id: BytesN<32>,
    pub from: Address,
    pub to: Address,
    pub reason: String,
}
