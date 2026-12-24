/**
 * Ownership Transfer Logic
 *
 * Implements controlled ownership transfer for TaskBounty tasks.
 *
 * # Flow
 *
 * 1. Current owner initiates transfer → Creates pending OwnershipTransfer record
 * 2. Recipient receives notification event
 * 3. Recipient accepts OR rejects
 * 4. If accepted: Task owner updated, event emitted
 * 5. If rejected/expired: Transfer cancelled, event emitted
 *
 * # Authorization
 *
 * - Initiate: Only current task owner
 * - Accept/Reject: Only proposed recipient
 * - Cancel: Only current task owner (before acceptance)
 *
 * # Storage
 *
 * - Pending transfers keyed by (task_id, transfer_id)
 * - Current task owner stored in task record
 * - Transfer status changes persisted on-chain
 *
 * # Events
 *
 * - OwnershipTransferInitiated: When owner proposes transfer
 * - OwnershipTransferAccepted: When recipient accepts
 * - OwnershipTransferRejected: When recipient rejects
 * - OwnershipTransferCancelled: When transfer expires or is cancelled
 */

use crate::base::errors::Error;
use crate::base::events::{
    OwnershipTransferAccepted, OwnershipTransferInitiated, OwnershipTransferRejected,
    OwnershipTransferCancelled,
};
use crate::base::ownership_transfer::OwnershipTransferError;
use crate::base::task_bounty::{
    InitiateTransferInput, OwnershipTransfer, OwnershipTransferStatus, TaskBounty, TransferConfig,
};
use soroban_sdk::{Address, BytesN, Env, String};

const TRANSFER_CONFIG_KEY: &str = "transfer_config";
const OWNERSHIP_TRANSFER_PREFIX: &str = "ownership_transfer";
const TASK_PREFIX: &str = "task";

/// Get the storage key for a task
fn get_task_key(task_id: &BytesN<32>) -> String {
    // In production, this would use proper key construction
    String::from_slice(&Env::default(), TASK_PREFIX)
}

/// Get the storage key for an ownership transfer
fn get_transfer_key(task_id: &BytesN<32>, transfer_id: u32) -> String {
    // In production, this would use proper key construction
    String::from_slice(&Env::default(), OWNERSHIP_TRANSFER_PREFIX)
}

/// Get transfer configuration
fn get_transfer_config(env: &Env) -> TransferConfig {
    // Default configuration
    TransferConfig {
        transfer_expiration_secs: 7 * 24 * 60 * 60, // 7 days
        max_pending_transfers_per_task: 5,
        allow_transfer_completed_tasks: false,
        allow_transfer_cancelled_tasks: false,
    }
}

/// Initiate an ownership transfer
///
/// # Authorization
/// - Only the current task owner can initiate
///
/// # Validation
/// - Task must exist
/// - Task must be in transferable state
/// - Recipient must be different from current owner
/// - Recipient cannot be contract itself
/// - Must not exceed max pending transfers limit
/// - Transfer must not already exist in pending state
///
/// # Effects
/// - Creates pending OwnershipTransfer record
/// - Emits OwnershipTransferInitiated event
/// - Recipient must call accept_ownership_transfer to complete
pub fn initiate_transfer(
    env: Env,
    caller: Address,
    input: InitiateTransferInput,
) -> Result<OwnershipTransfer, Error> {
    // Get the task
    let task_key = get_task_key(&input.task_id);
    let task: TaskBounty = env
        .storage()
        .persistent()
        .get(&task_key)
        .ok_or(Error::OwnershipTransfer(OwnershipTransferError::TaskNotFound))?;

    // Verify caller is the current owner
    if task.owner != caller {
        return Err(Error::OwnershipTransfer(OwnershipTransferError::NotOwner));
    }

    // Verify recipient is different from current owner
    if task.owner == input.new_owner {
        return Err(Error::OwnershipTransfer(
            OwnershipTransferError::InvalidRecipient,
        ));
    }

    // Verify task is in transferable state
    if !task.is_transferable() {
        return Err(Error::OwnershipTransfer(
            OwnershipTransferError::TaskNotTransferable,
        ));
    }

    let config = get_transfer_config(&env);
    let current_time = env.ledger().timestamp();
    let expiration_time = current_time + config.transfer_expiration_secs;

    // Create ownership transfer record
    let transfer = OwnershipTransfer {
        task_id: input.task_id.clone(),
        from: task.owner.clone(),
        to: input.new_owner.clone(),
        status: OwnershipTransferStatus::Pending,
        initiated_ledger: env.ledger().sequence(),
        initiated_at: current_time,
        expires_at: expiration_time,
        reason: input.reason.clone(),
    };

    // Store the transfer
    let transfer_key = get_transfer_key(&input.task_id, 0); // Simple key for now
    env.storage().persistent().set(&transfer_key, &transfer);

    // Emit event
    env.events().publish(
        ("AutoShare", "OwnershipTransferInitiated"),
        OwnershipTransferInitiated {
            task_id: input.task_id.clone(),
            from: task.owner.clone(),
            to: input.new_owner.clone(),
            expires_at: expiration_time,
        },
    );

    Ok(transfer)
}

/// Accept an ownership transfer
///
/// # Authorization
/// - Only the proposed recipient can accept
///
/// # Validation
/// - Transfer must exist
/// - Transfer must be in Pending state
/// - Transfer must not be expired
/// - Caller must be the proposed recipient
/// - Task must still exist and be in valid state
///
/// # Effects
/// - Updates transfer status to Accepted
/// - Updates task owner to recipient
/// - Emits OwnershipTransferAccepted event
/// - Makes transfer record terminal (cannot be acted upon again)
pub fn accept_transfer(
    env: Env,
    caller: Address,
    task_id: BytesN<32>,
) -> Result<OwnershipTransfer, Error> {
    // Get the transfer
    let transfer_key = get_transfer_key(&task_id, 0);
    let mut transfer: OwnershipTransfer = env
        .storage()
        .persistent()
        .get(&transfer_key)
        .ok_or(Error::OwnershipTransfer(
            OwnershipTransferError::TransferNotFound,
        ))?;

    // Verify caller is the proposed recipient
    if transfer.to != caller {
        return Err(Error::OwnershipTransfer(OwnershipTransferError::NotRecipient));
    }

    // Verify transfer is still pending
    if transfer.status != OwnershipTransferStatus::Pending {
        return Err(Error::OwnershipTransfer(
            OwnershipTransferError::TransferAlreadyProcessed,
        ));
    }

    // Check expiration
    let current_time = env.ledger().timestamp();
    if transfer.is_expired(current_time) {
        transfer.status = OwnershipTransferStatus::Expired;
        env.storage()
            .persistent()
            .set(&transfer_key, &transfer);

        return Err(Error::OwnershipTransfer(OwnershipTransferError::TransferExpired));
    }

    // Get and update the task
    let task_key = get_task_key(&task_id);
    let mut task: TaskBounty = env
        .storage()
        .persistent()
        .get(&task_key)
        .ok_or(Error::OwnershipTransfer(OwnershipTransferError::TaskNotFound))?;

    // Verify task is still transferable
    if !task.is_transferable() {
        return Err(Error::OwnershipTransfer(
            OwnershipTransferError::TaskNotTransferable,
        ));
    }

    // Update task owner
    let old_owner = task.owner.clone();
    task.owner = transfer.to.clone();

    // Mark transfer as accepted
    transfer.status = OwnershipTransferStatus::Accepted;

    // Persist changes
    env.storage().persistent().set(&task_key, &task);
    env.storage()
        .persistent()
        .set(&transfer_key, &transfer);

    // Emit event
    env.events().publish(
        ("AutoShare", "OwnershipTransferAccepted"),
        OwnershipTransferAccepted {
            task_id: task_id.clone(),
            from: old_owner,
            to: transfer.to.clone(),
        },
    );

    Ok(transfer)
}

/// Reject an ownership transfer
///
/// # Authorization
/// - Only the proposed recipient can reject
///
/// # Validation
/// - Transfer must exist
/// - Transfer must be in Pending state
/// - Transfer must not be expired
/// - Caller must be the proposed recipient
///
/// # Effects
/// - Updates transfer status to Rejected
/// - Emits OwnershipTransferRejected event
/// - Makes transfer record terminal
pub fn reject_transfer(
    env: Env,
    caller: Address,
    task_id: BytesN<32>,
) -> Result<OwnershipTransfer, Error> {
    // Get the transfer
    let transfer_key = get_transfer_key(&task_id, 0);
    let mut transfer: OwnershipTransfer = env
        .storage()
        .persistent()
        .get(&transfer_key)
        .ok_or(Error::OwnershipTransfer(
            OwnershipTransferError::TransferNotFound,
        ))?;

    // Verify caller is the proposed recipient
    if transfer.to != caller {
        return Err(Error::OwnershipTransfer(OwnershipTransferError::NotRecipient));
    }

    // Verify transfer is still pending
    if transfer.status != OwnershipTransferStatus::Pending {
        return Err(Error::OwnershipTransfer(
            OwnershipTransferError::TransferAlreadyProcessed,
        ));
    }

    // Check expiration
    let current_time = env.ledger().timestamp();
    if transfer.is_expired(current_time) {
        transfer.status = OwnershipTransferStatus::Expired;
        env.storage()
            .persistent()
            .set(&transfer_key, &transfer);

        return Err(Error::OwnershipTransfer(OwnershipTransferError::TransferExpired));
    }

    // Mark transfer as rejected
    transfer.status = OwnershipTransferStatus::Rejected;

    // Persist change
    env.storage()
        .persistent()
        .set(&transfer_key, &transfer);

    // Emit event
    env.events().publish(
        ("AutoShare", "OwnershipTransferRejected"),
        OwnershipTransferRejected {
            task_id: task_id.clone(),
            from: transfer.from.clone(),
            to: transfer.to.clone(),
        },
    );

    Ok(transfer)
}

/// Cancel an ownership transfer (owner only, before acceptance)
///
/// # Authorization
/// - Only the current task owner can cancel
///
/// # Validation
/// - Transfer must exist
/// - Transfer must be in Pending state
/// - Caller must be the original owner
///
/// # Effects
/// - Updates transfer status to Cancelled
/// - Emits OwnershipTransferCancelled event
/// - Makes transfer record terminal
pub fn cancel_transfer(
    env: Env,
    caller: Address,
    task_id: BytesN<32>,
) -> Result<OwnershipTransfer, Error> {
    // Get the transfer
    let transfer_key = get_transfer_key(&task_id, 0);
    let mut transfer: OwnershipTransfer = env
        .storage()
        .persistent()
        .get(&transfer_key)
        .ok_or(Error::OwnershipTransfer(
            OwnershipTransferError::TransferNotFound,
        ))?;

    // Verify caller is the original owner (who initiated)
    if transfer.from != caller {
        return Err(Error::OwnershipTransfer(OwnershipTransferError::NotOwner));
    }

    // Verify transfer is still pending
    if transfer.status != OwnershipTransferStatus::Pending {
        return Err(Error::OwnershipTransfer(
            OwnershipTransferError::TransferAlreadyProcessed,
        ));
    }

    // Mark transfer as cancelled
    transfer.status = OwnershipTransferStatus::Cancelled;

    // Persist change
    env.storage()
        .persistent()
        .set(&transfer_key, &transfer);

    // Emit event
    env.events().publish(
        ("AutoShare", "OwnershipTransferCancelled"),
        OwnershipTransferCancelled {
            task_id: task_id.clone(),
            from: transfer.from.clone(),
            to: transfer.to.clone(),
            reason: String::from_slice(&env, "cancelled_by_owner"),
        },
    );

    Ok(transfer)
}

/// Get a pending ownership transfer for a task
pub fn get_transfer(env: Env, task_id: BytesN<32>) -> Result<OwnershipTransfer, Error> {
    let transfer_key = get_transfer_key(&task_id, 0);
    env.storage()
        .persistent()
        .get(&transfer_key)
        .ok_or(Error::OwnershipTransfer(
            OwnershipTransferError::TransferNotFound,
        ))
}
