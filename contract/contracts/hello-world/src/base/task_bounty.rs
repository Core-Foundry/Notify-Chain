/**
 * Task Bounty Types and Data Structures
 *
 * Defines the core types for task creation, management, and ownership transfer.
 * Implements field ordering for storage optimization (issue #371).
 */

use soroban_sdk::{contracttype, Address, BytesN, String, Vec};

/// Task bounty status enumeration
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TaskStatus {
    /// Task has been created but not yet activated
    Pending = 0,
    /// Task is active and accepting work
    Active = 1,
    /// Task has been completed
    Completed = 2,
    /// Task has been cancelled
    Cancelled = 3,
    /// Task has been archived
    Archived = 4,
}

/// Task bounty priority level
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TaskPriority {
    /// Low priority task
    Low = 0,
    /// Medium priority task
    Medium = 1,
    /// High priority task
    High = 2,
    /// Critical priority task
    Critical = 3,
}

/// Ownership transfer status
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OwnershipTransferStatus {
    /// Transfer has been initiated, awaiting recipient acceptance
    Pending = 0,
    /// Transfer has been accepted by recipient
    Accepted = 1,
    /// Transfer has been rejected by recipient
    Rejected = 2,
    /// Transfer has been cancelled by original owner
    Cancelled = 3,
    /// Transfer has expired without action
    Expired = 4,
}

/// A task bounty with optional ownership transfer capability
///
/// # Field ordering (storage optimization — issue #371)
///
/// Fixed-width fields grouped before variable-length heap fields:
///
/// 1. Identity       — `id` (BytesN<32>, fixed 32 bytes)
/// 2. Ownership      — `owner` (Address)
/// 3. Priority       — `priority` (enum, small discriminant)
/// 4. Status         — `status` (enum, small discriminant)
/// 5. Counters       — `bounty_amount` (u128), `created_ledger` (u32)
/// 6. Timestamps     — `created_at`, `deadline` (u64 each)
/// 7. Flags          — `is_active` (bool)
/// 8. Variable-len   — `title`, `description`, `acceptance_criteria`
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TaskBounty {
    /// Unique task identifier
    pub id: BytesN<32>,
    /// Current owner/administrator of the task
    pub owner: Address,
    /// Priority level for task completion
    pub priority: TaskPriority,
    /// Current status of the task
    pub status: TaskStatus,
    /// Bounty amount in stroops (1 XLM = 10,000,000 stroops)
    pub bounty_amount: u128,
    /// Ledger sequence number when task was created
    pub created_ledger: u32,
    /// Unix timestamp when task was created
    pub created_at: u64,
    /// Unix timestamp for task deadline
    pub deadline: u64,
    /// Whether the task is currently active
    pub is_active: bool,
    /// Human-readable title of the task
    pub title: String,
    /// Detailed description of the task
    pub description: String,
    /// Specific acceptance criteria for task completion
    pub acceptance_criteria: String,
}

/// Pending ownership transfer request
///
/// Represents an in-flight ownership transfer that requires recipient acceptance.
/// Transfers automatically expire after a configured duration.
///
/// # Field ordering (storage optimization — issue #371)
///
/// 1. Identity       — `task_id` (BytesN<32>)
/// 2. Accounts       — `from` (Address), `to` (Address)
/// 3. Status         — `status` (enum)
/// 4. Counters       — `initiated_ledger` (u32)
/// 5. Timestamps     — `initiated_at`, `expires_at` (u64 each)
/// 6. Metadata       — `reason` (String)
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnershipTransfer {
    /// Task being transferred
    pub task_id: BytesN<32>,
    /// Current owner initiating the transfer
    pub from: Address,
    /// Proposed new owner
    pub to: Address,
    /// Current status of the transfer request
    pub status: OwnershipTransferStatus,
    /// Ledger sequence when transfer was initiated
    pub initiated_ledger: u32,
    /// Unix timestamp when transfer was initiated
    pub initiated_at: u64,
    /// Unix timestamp when transfer expires (auto-cancels)
    pub expires_at: u64,
    /// Optional reason for the transfer
    pub reason: String,
}

/// Task creation parameters
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreateTaskInput {
    /// Task title (max 255 characters)
    pub title: String,
    /// Detailed task description
    pub description: String,
    /// Acceptance criteria for completion
    pub acceptance_criteria: String,
    /// Priority level for the task
    pub priority: TaskPriority,
    /// Bounty amount to offer for completion
    pub bounty_amount: u128,
    /// Deadline timestamp (Unix seconds)
    pub deadline: u64,
}

/// Ownership transfer request parameters
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InitiateTransferInput {
    /// Task ID to transfer
    pub task_id: BytesN<32>,
    /// Address of the new owner (must accept)
    pub new_owner: Address,
    /// Optional reason for transfer
    pub reason: String,
}

/// Configuration for ownership transfer behavior
///
/// Controls timing, limits, and validation rules for transfers.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TransferConfig {
    /// How long (in seconds) a transfer request remains valid
    pub transfer_expiration_secs: u64,
    /// Maximum number of pending transfers per task
    pub max_pending_transfers_per_task: u32,
    /// Whether to allow transfer of completed tasks (after final settlement)
    pub allow_transfer_completed_tasks: bool,
    /// Whether to allow transfer of cancelled tasks (after cleanup)
    pub allow_transfer_cancelled_tasks: bool,
}

impl TaskBounty {
    /// Check if task is in a transferable state
    pub fn is_transferable(&self) -> bool {
        match self.status {
            TaskStatus::Pending | TaskStatus::Active => true,
            TaskStatus::Completed | TaskStatus::Cancelled | TaskStatus::Archived => false,
        }
    }

    /// Check if task deadline has passed
    pub fn is_expired(&self, current_timestamp: u64) -> bool {
        current_timestamp > self.deadline
    }
}

impl OwnershipTransfer {
    /// Check if transfer request has expired
    pub fn is_expired(&self, current_timestamp: u64) -> bool {
        current_timestamp > self.expires_at
    }

    /// Check if transfer is in a terminal state (no further action possible)
    pub fn is_terminal(&self) -> bool {
        matches!(
            self.status,
            OwnershipTransferStatus::Accepted
                | OwnershipTransferStatus::Rejected
                | OwnershipTransferStatus::Cancelled
                | OwnershipTransferStatus::Expired
        )
    }

    /// Check if transfer is still pending recipient action
    pub fn is_awaiting_acceptance(&self) -> bool {
        self.status == OwnershipTransferStatus::Pending
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_task_is_transferable() {
        let mut task = TaskBounty {
            id: BytesN::<32>::zero(),
            owner: Address::from_contract_id(&BytesN::<32>::zero()),
            priority: TaskPriority::High,
            status: TaskStatus::Active,
            bounty_amount: 1000,
            created_ledger: 100,
            created_at: 1000,
            deadline: 2000,
            is_active: true,
            title: String::from_slice(&soroban_sdk::Env::new(), "Test"),
            description: String::from_slice(&soroban_sdk::Env::new(), "Desc"),
            acceptance_criteria: String::from_slice(&soroban_sdk::Env::new(), "Criteria"),
        };

        assert!(task.is_transferable());

        task.status = TaskStatus::Completed;
        assert!(!task.is_transferable());

        task.status = TaskStatus::Cancelled;
        assert!(!task.is_transferable());

        task.status = TaskStatus::Pending;
        assert!(task.is_transferable());
    }

    #[test]
    fn test_transfer_is_expired() {
        let transfer = OwnershipTransfer {
            task_id: BytesN::<32>::zero(),
            from: Address::from_contract_id(&BytesN::<32>::zero()),
            to: Address::from_contract_id(&BytesN::<32>::zero()),
            status: OwnershipTransferStatus::Pending,
            initiated_ledger: 100,
            initiated_at: 1000,
            expires_at: 2000,
            reason: String::from_slice(&soroban_sdk::Env::new(), "Transfer"),
        };

        assert!(!transfer.is_expired(1500)); // Not expired yet
        assert!(transfer.is_expired(2000)); // Expired at deadline
        assert!(transfer.is_expired(2500)); // Expired past deadline
    }

    #[test]
    fn test_transfer_terminal_states() {
        let mut transfer = OwnershipTransfer {
            task_id: BytesN::<32>::zero(),
            from: Address::from_contract_id(&BytesN::<32>::zero()),
            to: Address::from_contract_id(&BytesN::<32>::zero()),
            status: OwnershipTransferStatus::Pending,
            initiated_ledger: 100,
            initiated_at: 1000,
            expires_at: 2000,
            reason: String::from_slice(&soroban_sdk::Env::new(), "Transfer"),
        };

        assert!(!transfer.is_terminal());
        assert!(transfer.is_awaiting_acceptance());

        transfer.status = OwnershipTransferStatus::Accepted;
        assert!(transfer.is_terminal());

        transfer.status = OwnershipTransferStatus::Rejected;
        assert!(transfer.is_terminal());
    }
}
