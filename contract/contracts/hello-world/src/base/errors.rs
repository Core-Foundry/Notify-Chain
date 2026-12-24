use soroban_sdk::contracterror;

/// Centralized contract error codes.
///
/// Every variant carries a stable numeric code exposed to off-chain
/// consumers via [`code`] / [`from_code`]. Codes must never change
/// silently; append new variants at the end (codes 48+).
///
/// Note: Soroban's contract-error spec entries are capped at 50 cases, so
/// this enum intentionally stays at exactly 50 variants. Prefer reusing an
/// existing code over adding a new variant when semantics overlap (for
/// example, all input-size bound violations share
/// [`Error::PayloadExceedsMaxLength`]).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Triggered when the input provided is invalid.
    InvalidInput = 1,
    /// Triggered when an entity already exists.
    AlreadyExists = 2,
    /// Triggered when an entity is not found in storage.
    NotFound = 3,
    /// Triggered when the token used is not supported.
    UnsupportedToken = 4,
    /// Triggered when insufficient payment is provided.
    InsufficientPayment = 5,
    /// Triggered when an AutoShare group has no remaining usages.
    NoUsagesRemaining = 6,
    /// Triggered when an invalid usage count is provided (e.g., zero).
    InvalidUsageCount = 7,
    /// Triggered when the caller lacks authorization for an action.
    Unauthorized = 8,
    /// Triggered when a user has insufficient balance.
    InsufficientBalance = 9,
    /// Triggered when an invalid amount is specified.
    InvalidAmount = 10,
    /// Triggered when an action is attempted while the contract is paused.
    ContractPaused = 11,
    /// Triggered when attempting to pause an already paused contract.
    AlreadyPaused = 12,
    /// Triggered when attempting to unpause a contract that isn't paused.
    NotPaused = 13,
    /// Triggered when group member percentages don't sum to exactly 100.
    InvalidTotalPercentage = 14,
    /// Triggered when trying to set an empty member list.
    EmptyMembers = 15,
    /// Triggered when the member list contains duplicate addresses.
    DuplicateMember = 16,
    /// Triggered when interacting with a deactivated group.
    GroupInactive = 17,
    /// Triggered when attempting to activate an already active group.
    GroupAlreadyActive = 18,
    /// Triggered when attempting to deactivate an already inactive group.
    GroupAlreadyInactive = 19,
    /// Triggered when the contract has insufficient balance for a withdrawal.
    InsufficientContractBalance = 20,
    /// Triggered when a name string exceeds the maximum allowed length.
    NameTooLong = 21,
    /// Triggered when the number of members exceeds the maximum allowed.
    TooManyMembers = 22,
    /// Triggered when interacting with a notification that has already expired.
    NotificationExpired = 23,
    /// Triggered when an invalid expiration duration is provided.
    InvalidExpirationDuration = 24,
    /// Triggered when attempting to expire a notification whose lifetime has not elapsed.
    NotificationNotExpired = 25,
    /// Triggered when a batch operation exceeds the maximum allowed size.
    BatchTooLarge = 26,
    /// Triggered when interacting with a revoked notification.
    NotificationRevoked = 27,
    /// Triggered when the caller is not authorized to revoke a notification.
    NotAuthorizedToRevoke = 28,
    /// Triggered when attempting to revoke a notification that is already revoked.
    AlreadyRevoked = 29,
    /// Triggered when a transfer is attempted to the zero address.
    ZeroAddressTransfer = 30,
    /// Triggered when `accept_ownership` is called but no pending transfer is queued.
    NoPendingOwnershipTransfer = 31,
    /// Triggered when a caller other than the pending owner calls `accept_ownership`.
    NotPendingOwner = 32,
    /// Triggered when the caller is not authorized to acknowledge a notification.
    NotAuthorizedToAcknowledge = 33,
    /// Triggered when an invalid limit configuration is provided.
    InvalidLimit = 34,
    /// Triggered when a notification has already been delivered and cannot be recalled.
    NotificationDelivered = 35,
    /// Triggered when a notification category is not registered.
    CategoryNotRegistered = 36,
    /// Triggered when a notification lifetime exceeds the protocol maximum.
    NotificationLifetimeTooLong = 37,
    /// Triggered when referencing a template ID that does not exist in the registry.
    TemplateNotFound = 38,
    /// Triggered when a template name exceeds the maximum allowed length.
    TemplateNameTooLong = 39,
    /// Triggered when a template content field is empty.
    TemplateContentEmpty = 40,
    /// Triggered when a duplicate notification delivery request is detected.
    DuplicateDelivery = 41,
    /// Triggered when a nonce has already been consumed (replay attempt).
    NonceAlreadyUsed = 42,
    /// Triggered when a nonce is ahead of the expected sequence or out of bounds.
    InvalidNonce = 43,
    /// Triggered when a nonce's `valid_until` deadline has already passed.
    NonceExpired = 44,
    /// Triggered when a nonce is bound to a different contract address.
    NonceContractMismatch = 45,
    /// Triggered when a variable-length input exceeds its configured maximum size,
    /// or when a paginated page size exceeds the maximum. Also covers payload
    /// length violations.
    InputTooLarge = 46,
    /// Triggered when a network identifier mismatch is detected, the identifier
    /// is empty, or the operation requires initialization that hasn't happened.
    /// Also covers `NotInitialized` and `AlreadyInitialized` semantics.
    NetworkMismatch = 47,
    /// Triggered when a storage migration has already run, is unsupported, or
    /// the target version is not higher than the current version.
    MigrationError = 48,
    /// Triggered when a deadline extension request is not in Pending state,
    /// or when the request is not found in storage.
    ExtensionRequestError = 49,
    /// Triggered when a revision is attempted on a submission that is no longer
    /// in a revisable state.
    RevisionNotAllowed = 50,
    /// Triggered when the network identifier is an empty string.
    InvalidNetworkId = 48,
    /// Triggered when an operation requires `initialize_admin` to have run first.
    NotInitialized = 46,
    /// Triggered when `initialize_admin` is called more than once.
    AlreadyInitialized = 47,
    /// Triggered when a configured membership capacity is zero or above
    /// `MAX_MEMBER_COUNT`.
    InvalidMemberCapacity = 49,
    /// Triggered when a membership change would exceed the group's configured
    /// capacity, or a new capacity is below the current member count.
    MemberCapacityExceeded = 50,
    /// Triggered when a subscription plan reference is unknown or malformed.
    InvalidPlanReference = 51,
}

// Aliases kept for backward source compatibility — callers that already reference
// the split names continue to compile; they map to the consolidated variants.
pub use Error::InputTooLarge as PageLimitExceeded;
pub use Error::InputTooLarge as PayloadExceedsMaxLength;
pub use Error::NetworkMismatch as InvalidNetworkId;
pub use Error::NetworkMismatch as NotInitialized;
pub use Error::NetworkMismatch as AlreadyInitialized;
pub use Error::MigrationError as MigrationAlreadyExecuted;
pub use Error::MigrationError as UnsupportedMigration;
pub use Error::MigrationError as MigrationVersionNotHigher;
pub use Error::ExtensionRequestError as ExtensionNotPending;
pub use Error::ExtensionRequestError as ExtensionNotFound;
pub use Error::InputTooLarge as InvalidTaskCategory;
pub use Error::Unauthorized as MemberNotFound;
pub use Error::Unauthorized as LastAdminProtected;

/// Stable numeric code transmitted to off-chain callers on failure.
pub fn code(error: Error) -> u32 {
    error as u32
}

/// Maps a numeric contract error code back to its centralized definition.
/// Unknown codes return `None`, allowing consumers to recognize future codes
/// without misclassifying them as an existing failure mode.
pub fn from_code(code: u32) -> Option<Error> {
    match code {
        1 => Some(Error::InvalidInput),
        2 => Some(Error::AlreadyExists),
        3 => Some(Error::NotFound),
        4 => Some(Error::UnsupportedToken),
        5 => Some(Error::InsufficientPayment),
        6 => Some(Error::NoUsagesRemaining),
        7 => Some(Error::InvalidUsageCount),
        8 => Some(Error::Unauthorized),
        9 => Some(Error::InsufficientBalance),
        10 => Some(Error::InvalidAmount),
        11 => Some(Error::ContractPaused),
        12 => Some(Error::AlreadyPaused),
        13 => Some(Error::NotPaused),
        14 => Some(Error::InvalidTotalPercentage),
        15 => Some(Error::EmptyMembers),
        16 => Some(Error::DuplicateMember),
        17 => Some(Error::GroupInactive),
        18 => Some(Error::GroupAlreadyActive),
        19 => Some(Error::GroupAlreadyInactive),
        20 => Some(Error::InsufficientContractBalance),
        21 => Some(Error::NameTooLong),
        22 => Some(Error::TooManyMembers),
        49 => Some(Error::InvalidMemberCapacity),
        50 => Some(Error::MemberCapacityExceeded),
        51 => Some(Error::InvalidPlanReference),
        23 => Some(Error::NotificationExpired),
        24 => Some(Error::InvalidExpirationDuration),
        25 => Some(Error::NotificationNotExpired),
        26 => Some(Error::BatchTooLarge),
        27 => Some(Error::NotificationRevoked),
        28 => Some(Error::NotAuthorizedToRevoke),
        29 => Some(Error::AlreadyRevoked),
        30 => Some(Error::ZeroAddressTransfer),
        31 => Some(Error::NoPendingOwnershipTransfer),
        32 => Some(Error::NotPendingOwner),
        33 => Some(Error::NotAuthorizedToAcknowledge),
        34 => Some(Error::InvalidLimit),
        35 => Some(Error::NotificationDelivered),
        36 => Some(Error::CategoryNotRegistered),
        37 => Some(Error::NotificationLifetimeTooLong),
        38 => Some(Error::TemplateNotFound),
        39 => Some(Error::TemplateNameTooLong),
        40 => Some(Error::TemplateContentEmpty),
        41 => Some(Error::DuplicateDelivery),
        42 => Some(Error::NonceAlreadyUsed),
        43 => Some(Error::InvalidNonce),
        44 => Some(Error::NonceExpired),
        45 => Some(Error::NonceContractMismatch),
        46 => Some(Error::NotInitialized),
        47 => Some(Error::AlreadyInitialized),
        48 => Some(Error::InvitationExpired),
        49 => Some(Error::InvalidReviewTransition),
        50 => Some(Error::PayloadExceedsMaxLength),
        46 => Some(Error::InputTooLarge),
        47 => Some(Error::NetworkMismatch),
        48 => Some(Error::MigrationError),
        49 => Some(Error::ExtensionRequestError),
        50 => Some(Error::RevisionNotAllowed),
        _ => None,
    }
}
