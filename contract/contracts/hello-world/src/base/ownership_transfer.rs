/**
 * Ownership Transfer Error Types
 *
 * Specific error codes for ownership transfer operations
 */

use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum OwnershipTransferError {
    /// Caller is not the current owner (authorization failed)
    NotOwner = 1,
    /// Caller is not the proposed recipient
    NotRecipient = 2,
    /// Ownership transfer does not exist for this task
    TransferNotFound = 3,
    /// Task is not in a transferable state
    TaskNotTransferable = 4,
    /// Transfer request has already been acted upon
    TransferAlreadyProcessed = 5,
    /// Transfer request has expired
    TransferExpired = 6,
    /// Maximum number of pending transfers exceeded
    TooManyPendingTransfers = 7,
    /// Transfer was rejected by recipient
    TransferRejected = 8,
    /// Task with given ID not found
    TaskNotFound = 9,
    /// Invalid recipient address (e.g., same as current owner)
    InvalidRecipient = 10,
    /// Transfer operation would violate configuration constraints
    TransferConstraintViolation = 11,
}
