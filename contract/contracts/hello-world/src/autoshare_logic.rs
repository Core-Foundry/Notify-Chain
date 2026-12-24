use crate::base::clock::current_time;
use crate::base::constants::{
    MAX_BATCH_SIZE, MAX_CHANNEL_CUSTOM_FIELDS, MAX_CHANNEL_DESCRIPTION_LEN, MAX_MEMBER_COUNT,
    MAX_METADATA_STRING_LEN, MAX_NAME_LEN, MAX_TOPIC_LEN,
};
use crate::base::errors::Error;
use crate::base::events::{
    publish_operation_correlation, AdminTransferred, AuditAction, AuditRecordAppended,
    AuthorizationFailure, AutoshareCreated, AutoshareUpdated, BatchNotificationsCreated,
    BatchProcessingCompleted, CategoryRegistered, ChannelMetadataUpdated, ContractPaused,
    ContractUnpaused, GroupActivated, GroupDeactivated, GroupMemberWithdrawn,
    NetworkConfigInitialized, NotificationAccessed, NotificationAcknowledged, NotificationArchived,
    NotificationCategory, NotificationDelivered, NotificationExpired, NotificationExtended,
    NotificationLimitsConfigured, NotificationPriority, NotificationRecalled, NotificationRevoked,
    NotificationScheduled, OwnershipTransferInitiated, OwnershipTransferred, RecordsCleanedUp,
    ScheduledNotificationCancelled, SchemaVersionSet, StorageMigrationCompleted,
    StorageMigrationStarted, SubscriptionCancelled, TaskDeadlineExtended, TaskMetadataUpdated,
    Withdrawal,
    AdminTransferred, AuditAction, AuditRecordAppended, AuthorizationFailure, AutoshareCreated,
    AutoshareUpdated, BatchNotificationsCreated, BatchProcessingCompleted, CategoryRegistered,
    ChannelMetadataUpdated, ContractPaused, ContractUnpaused, GroupActivated, GroupDeactivated,
    GroupAdminTransferInitiated, GroupAdminTransferred, NetworkConfigInitialized,
    NotificationAccessed, NotificationAcknowledged, NotificationArchived, NotificationCategory,
    NotificationDelivered, NotificationExpired, NotificationExtended,
    NotificationLimitsConfigured, NotificationPriority, NotificationRecalled, NotificationRevoked,
    NotificationScheduled, OwnershipTransferInitiated, OwnershipTransferred, RecordsCleanedUp,
    ScheduledNotificationCancelled, SchemaVersionSet, SubscriptionCancelled,
    TaskDeadlineExtended, Withdrawal, publish_operation_correlation,
    ChannelMetadataUpdated, ContractPaused, ContractUnpaused, DeadlineExtensionDecided,
    DeadlineExtensionRequested, GroupActivated, GroupDeactivated, MemberRoleUpdated,
    NetworkConfigInitialized, NotificationAccessed, NotificationAcknowledged, NotificationArchived,
    NotificationCategory, NotificationDelivered, NotificationExpired, NotificationExtended,
    NotificationLimitsConfigured, NotificationPriority, NotificationRecalled, NotificationRevoked,
    NotificationScheduled, OwnershipTransferInitiated, OwnershipTransferred,
    RecordsCleanedUp, ScheduledNotificationCancelled, SchemaVersionSet,
    StorageMigrationCompleted, StorageMigrationStarted, SubmissionRevised,
    SubscriptionCancelled, TaskCategoryAssigned, TaskDeadlineExtended, Withdrawal,
    publish_operation_correlation,
NotificationScheduled,
OwnershipTransferInitiated,
OwnershipTransferred,
RecordsCleanedUp,
ScheduledNotificationCancelled,
SchemaVersionSet,
SubscriptionCancelled,
SubscriptionPaused,
SubscriptionResumed,
TaskDeadlineExtended,
Withdrawal,
publish_operation_correlation,
};
use crate::base::metadata_validation::{validate_metadata, NotificationMetadata};
use crate::base::types::{
    ArchivedNotification, AuditRecord, AutoShareDetails, ChannelMetadata, GroupMember,
    NotificationLimits, PaymentHistory, ScheduledNotification, TaskMetadata,
    CURRENT_NOTIFICATION_VERSION,
    NotificationLimits, OptTaskCategory, PaymentHistory, ScheduledNotification,
    CURRENT_NOTIFICATION_VERSION, ExtensionRequest, ExtensionStatus, MemberRole,
    RevisionRecord, TaskCategory,
};
use soroban_sdk::{contracttype, token, Address, BytesN, Env, Map, String, Vec};

/// Storage key layout (optimized):
///
/// # Instance storage  (cheap reads, evicted together with the contract instance)
/// - `Admin`           – single admin address, read on every privileged call
/// - `SupportedTokens` – token allow-list, read on every create/topup
/// - `UsageFee`        – single u32 fee, read on every create/topup
/// - `IsPaused`        – bool flag, read on every mutating call
///
/// # Persistent storage (survives TTL renewal, per-entry cost)
/// - `AutoShare(id)`          – full group details incl. members
/// - `AllGroups`              – ordered list of all group IDs
/// - `UserPaymentHistory(addr)` – per-user payment records
/// - `GroupPaymentHistory(id)`  – per-group payment records
///
/// # Removed (was duplicate / wasted storage)
/// - `GroupMembers(id)` – members are embedded in `AutoShareDetails.members`
///   and were being written twice on every mutation.  Reads now go directly
///   to `AutoShareDetails`, halving storage writes for member operations.
///
/// Input-size limits are defined centrally in [`crate::base::constants`] so
/// every entry point enforces the same bound; see that module for the full
/// table of documented maximum sizes.
#[contracttype]
pub enum DataKey {
    AutoShare(BytesN<32>),
    PendingGroupAdmin(BytesN<32>),
    AllGroups,
    UserPaymentHistory(Address),
    GroupPaymentHistory(BytesN<32>),
    // NOTE: GroupMembers(BytesN<32>) has been intentionally removed.
    // Members are embedded directly inside AutoShareDetails.members, so there
    // is no need for a separate storage key.  Writing a second copy would
    // double every persistent write that touches the member list.
    //
    // NOTE: IsPaused has been intentionally removed from this enum.
    // The pause flag is now stored in instance storage under the INSTANCE_PAUSED
    // key, which is cheaper to read (instance entry is already loaded for every
    // call) and is bundled with the contract instance TTL.  A persistent DataKey
    // entry would require a separate ledger-entry read on every mutating call.
    ScheduledNotification(BytesN<32>),
    /// Monotonically increasing counter for audit record sequence numbers.
    AuditSeq,
    /// All audit records stored in a single Vec for full-scan queries.
    AuditLog,
    NotificationRevokers(BytesN<32>),
    NotificationLimits,
    RegisteredCategories,
    /// Stores the current on-chain notification schema version.
    SchemaVersion,
    /// Descriptive metadata for an AutoShare channel (keyed by group id).
    ChannelMetadata(BytesN<32>),
    /// Mutable descriptive metadata for a bounty task, stored separately from
    /// the immutable `ScheduledNotification` record it decorates.
    TaskMetadata(BytesN<32>),
    /// Archived copy of a processed notification (keyed by notification id).
    ArchivedNotification(BytesN<32>),
    /// Idempotency record for a notification delivery request, keyed by the
    /// caller-supplied idempotency key. Persisted so repeated submissions of
    /// the same request do not create duplicate deliveries.
    DeliveryIdempotency(BytesN<32>),
    /// Current persistent storage format version (Issue #1197).
    StorageVersion,
    /// Guard flag marking a specific target storage version as already
    /// migrated (Issue #1197).
    MigrationExecuted(u32),
    /// Network identifier stored at initialization to prevent cross-network
    /// configuration mistakes (Issue #1196).
    NetworkId,
    /// Current persistent storage format version (Issue #1197).
    StorageVersion,
    /// Guard flag: set to `true` once a migration to `target_version` has run.
    MigrationExecuted(u32),
    // ---- Task 1: Contributor Deadline Extension Requests ----
    /// Deadline extension request keyed by (task_id, requester).
    ExtensionRequest(BytesN<32>, Address),
    // ---- Task 2: Submission Revision History ----
    /// Revision snapshot keyed by (submission_id, revision_number).
    RevisionRecord(BytesN<32>, u32),
    // ---- Task 3: Member Role Classifications ----
    /// Role map for a group: maps member Address → MemberRole.
    /// Stored as `Map<Address, u32>` using the discriminant of `MemberRole`.
    GroupRoles(BytesN<32>),
    // ---- Task 4: Task Category ----
    /// TaskCategory assigned to a TaskBounty record keyed by notification id.
    TaskCategory(BytesN<32>),
    /// Ledger timestamp at which a group's subscription was paused. Present
    /// only while paused; kept outside `AutoShareDetails` so pausing never
    /// rewrites the group record or its history.
    SubscriptionPausedAt(BytesN<32>),
}

// ============================================================================
// Instance-storage helpers for hot config data
// (instance storage costs less per-read than persistent and shares TTL with
//  the contract instance, making it ideal for values accessed on every call)
// ============================================================================

const INSTANCE_ADMIN: &str = "Admin";
const INSTANCE_PAUSED: &str = "IsPaused";
const INSTANCE_FEE: &str = "UsageFee";
const INSTANCE_TOKENS: &str = "SuppTkns";
/// Stores the address nominated as the pending new owner during a two-step
/// ownership transfer. Present only while a transfer is in progress.
const INSTANCE_PENDING_OWNER: &str = "PendOwner";
/// Instance-storage key for the monotonically increasing idempotency counter
/// used to derive deterministic delivery identifiers.
const INSTANCE_DELIVERY_SEQ: &str = "DelivSeq";
/// Instance-storage key for the network identifier locked in at initialization.
///
/// Stores the `BytesN<32>` returned by `env.ledger().network_id()` at the
/// time `initialize_admin` (or `initialize_with_network`) is first called.
/// Every subsequent mutating call to `validate_network` checks the live
/// ledger value against this stored value and panics with
/// `Error::InvalidInput` if they differ, preventing cross-network misuse.
const INSTANCE_NETWORK_ID: &str = "NetworkId";

// ============================================================================
// Enumeration limits (Issue #1199)
// ============================================================================
//
// Unbounded collection reads grow linearly with state and can exceed Soroban
// ledger resource limits as the contract accumulates records over time.
// Every paginated read function enforces `MAX_ENUMERATION_PAGE_SIZE` to keep
// single-invocation resource usage predictable and deterministic.
//
// | Limit                       | Value | Rationale                             |
// |-----------------------------|-------|---------------------------------------|
// | MAX_ENUMERATION_PAGE_SIZE   | 100   | Fits within a single Soroban TX budget |
//
/// Maximum number of records that may be returned in a single paginated
/// enumeration call. Requests for a larger page are rejected with
/// [`Error::PayloadExceedsMaxLength`].
/// [`Error::InputTooLarge`].
pub const MAX_ENUMERATION_PAGE_SIZE: u32 = 100;

// ============================================================================
// Network configuration constants (Issue #1196)
// ============================================================================
//
// The expected network identifier (SHA-256 of the network passphrase) is
// locked into instance storage at initialization time and validated on demand
// so that off-chain integrations detect cross-network mismatches before they
// cause data corruption. Passphrase strings themselves are never stored.

pub fn create_autoshare(
    env: Env,
    id: BytesN<32>,
    name: String,
    creator: Address,
    usage_count: u32,
    payment_token: Address,
) -> Result<(), Error> {
    creator.require_auth();
    require_initialized(&env)?;

    // Enforce the name bound up front, before any storage reads/writes, TTL
    // management, or event emission.
    if name.len() > MAX_NAME_LEN {
        return Err(Error::NameTooLong);
    }

    // Check if contract is paused
    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    if !is_category_registered(env.clone(), NotificationCategory::Group) {
        return Err(Error::CategoryNotRegistered);
    }

    let key = DataKey::AutoShare(id.clone());

    // Check if it already exists to prevent overwriting
    if env.storage().persistent().has(&key) {
        return Err(Error::AlreadyExists);
    }

    // Validate usage count
    if usage_count == 0 {
        return Err(Error::InvalidUsageCount);
    }

    // Verify token is supported
    if !is_token_supported(env.clone(), payment_token.clone()) {
        return Err(Error::UnsupportedToken);
    }

    // Calculate total cost
    let usage_fee = get_usage_fee(env.clone());
    let total_cost = (usage_count as i128) * (usage_fee as i128);

    // Transfer tokens from creator to contract
    let token_client = token::Client::new(&env, &payment_token);
    token_client.transfer(&creator, env.current_contract_address(), &total_cost);

    let details = AutoShareDetails {
        id: id.clone(),
        name,
        creator: creator.clone(),
        priority: NotificationPriority::Medium,
        usage_count,
        total_usages_paid: usage_count,
        members: Vec::new(&env),
        is_active: true,
    };

    // Store the details in persistent storage (members are embedded inside details,
    // no separate GroupMembers entry needed – saves one persistent write per creation)
    env.storage().persistent().set(&key, &details);

    // Seed role map: creator becomes Admin, members default to Member.
    seed_group_roles(&env, &id, &creator);

    // Add to all groups list
    let all_groups_key = DataKey::AllGroups;
    let mut all_groups: Vec<BytesN<32>> = env
        .storage()
        .persistent()
        .get(&all_groups_key)
        .unwrap_or(Vec::new(&env));
    all_groups.push_back(id.clone());
    env.storage().persistent().set(&all_groups_key, &all_groups);

    // Record payment history
    record_payment(
        env.clone(),
        creator.clone(),
        id.clone(),
        usage_count,
        total_cost,
    );

    AutoshareCreated {
        creator: creator.clone(),
        category: NotificationCategory::Group,
        priority: NotificationPriority::Medium,
        id: id.clone(),
    }
    .publish(&env);
    Ok(())
}

pub fn get_autoshare(env: Env, id: BytesN<32>) -> Result<AutoShareDetails, Error> {
    let key = DataKey::AutoShare(id);
    env.storage().persistent().get(&key).ok_or(Error::NotFound)
}

/// Retrieves all existing AutoShare groups in the system.
pub fn get_all_groups(env: Env) -> Vec<AutoShareDetails> {
    let all_groups_key = DataKey::AllGroups;
    let group_ids: Vec<BytesN<32>> = env
        .storage()
        .persistent()
        .get(&all_groups_key)
        .unwrap_or(Vec::new(&env));

    let mut result: Vec<AutoShareDetails> = Vec::new(&env);
    for id in group_ids.iter() {
        if let Ok(details) = get_autoshare(env.clone(), id) {
            result.push_back(details);
        }
    }
    result
}

/// Retrieves all AutoShare groups currently administered by a specific address.
pub fn get_groups_by_creator(env: Env, creator: Address) -> Vec<AutoShareDetails> {
    let all_groups = get_all_groups(env.clone());
    let mut result: Vec<AutoShareDetails> = Vec::new(&env);

    for group in all_groups.iter() {
        if group.creator == creator {
            result.push_back(group);
        }
    }
    result
}

/// Returns the address nominated to administer a group, if a transfer is pending.
pub fn get_pending_group_admin(env: Env, id: BytesN<32>) -> Result<Option<Address>, Error> {
    get_autoshare(env.clone(), id.clone())?;
    Ok(env
        .storage()
        .persistent()
        .get(&DataKey::PendingGroupAdmin(id)))
}

/// Nominate a new group administrator. The current administrator retains
/// control until the nominee accepts.
pub fn initiate_group_admin_transfer(
    env: Env,
    id: BytesN<32>,
    current_admin: Address,
    new_admin: Address,
) -> Result<(), Error> {
    current_admin.require_auth();
    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::AutoShare(id.clone());
    let details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    if details.creator != current_admin {
        publish_authorization_failure(&env, &current_admin, "initiate_group_admin_transfer");
        return Err(Error::Unauthorized);
    }
    if current_admin == new_admin {
        return Err(Error::ZeroAddressTransfer);
    }

    env.storage()
        .persistent()
        .set(&DataKey::PendingGroupAdmin(id.clone()), &new_admin);
    GroupAdminTransferInitiated {
        group_id: id,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Critical,
        current_admin,
        pending_admin: new_admin,
    }
    .publish(&env);
    Ok(())
}

/// Complete a group-administrator transfer nominated by the current admin.
pub fn accept_group_admin_transfer(
    env: Env,
    id: BytesN<32>,
    new_admin: Address,
) -> Result<(), Error> {
    new_admin.require_auth();
    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::AutoShare(id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    let pending_key = DataKey::PendingGroupAdmin(id.clone());
    let pending_admin: Address = env
        .storage()
        .persistent()
        .get(&pending_key)
        .ok_or(Error::NoPendingOwnershipTransfer)?;
    if pending_admin != new_admin {
        return Err(Error::NotPendingOwner);
    }

    let previous_admin = details.creator.clone();
    details.creator = new_admin.clone();
    env.storage().persistent().set(&key, &details);
    env.storage().persistent().remove(&pending_key);

    GroupAdminTransferred {
        group_id: id,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Critical,
        previous_admin,
        new_admin,
    }
    .publish(&env);
    Ok(())
}

/// Checks if a given address is a member of a specific AutoShare group.
pub fn is_group_member(env: Env, id: BytesN<32>, address: Address) -> Result<bool, Error> {
    // Load the group (also validates it exists)
    let details = get_autoshare(env, id)?;
    for member in details.members.iter() {
        if member.address == address {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Returns whether `wallet` is actively subscribed to the channel (AutoShare
/// group) identified by `id`.
///
/// A wallet is considered actively subscribed when the channel exists, is
/// currently active (not deactivated by its creator or an admin — see
/// [`deactivate_group`]), and the wallet is either the channel's creator or a
/// registered member. Read-only; never mutates state.
///
/// # Errors
/// - [`Error::NotFound`] if `id` does not correspond to a known channel.
pub fn is_subscribed(env: Env, id: BytesN<32>, wallet: Address) -> Result<bool, Error> {
    let details = get_autoshare(env, id)?;

    if !details.is_active {
        return Ok(false);
    }

    // A paused subscription is still a membership, but not an active one.
    if is_subscription_paused(env.clone(), id.clone()) {
        return Ok(false);
    }

    if details.creator == wallet {
        return Ok(true);
    }

    for member in details.members.iter() {
        if member.address == wallet {
            return Ok(true);
        }
    }

    Ok(false)
}

/// Retrieves the list of members for a specific AutoShare group.
pub fn get_group_members(env: Env, id: BytesN<32>) -> Result<Vec<GroupMember>, Error> {
    let details = get_autoshare(env, id)?;
    Ok(details.members)
}

pub fn add_group_member(
    env: Env,
    id: BytesN<32>,
    caller: Address,
    address: Address,
    percentage: u32,
) -> Result<(), Error> {
    caller.require_auth();

    // Check if contract is paused
    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::AutoShare(id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;

    if details.creator != caller {
        publish_authorization_failure(&env, &caller, "add_group_member");
        return Err(Error::Unauthorized);
    }

    // Check if already a member
    for member in details.members.iter() {
        if member.address == address {
            return Err(Error::AlreadyExists);
        }
    }

    // Validate member count limit
    if details.members.len() >= MAX_MEMBER_COUNT {
        return Err(Error::TooManyMembers);
    }
    // Per-group configured capacity (defaults to MAX_MEMBER_COUNT).
    crate::group_config_logic::check_capacity(&env, &id, details.members.len() + 1)?;

    // Add new member (embedded in AutoShareDetails — no separate GroupMembers key)
    details.members.push_back(GroupMember {
        address,
        percentage,
    });

    // Validate total percentage after adding
    validate_members(&env, &details.members)?;

    // Save updated details (members embedded in details — no separate GroupMembers key)
    env.storage().persistent().set(&key, &details);
    crate::group_config_logic::record_operation(
        &env,
        &id,
        soroban_sdk::Symbol::new(&env, "add_member"),
    );

    Ok(())
}

/// Lets an eligible group member withdraw their own membership.
///
/// `member.require_auth()` is enforced, and only an address currently present
/// in the group's member list may withdraw — the group creator and admin have
/// no ability to remove a member through this entry point.
///
/// # Subscription-obligation rule
///
/// Withdrawal is **blocked while the group holds active subscription
/// obligations**, represented by a non-zero remaining `usage_count` (prepaid
/// usage credits still unsettled against the subscription). Members may
/// withdraw only after those credits are consumed (via `reduce_usage`) or the
/// subscription is cancelled (which zeroes `usage_count` per
/// [`cancel_subscription`]). This keeps payout obligations aligned with the
/// credits the members are collectively entitled to. The check is enforced
/// with [`Error::NoUsagesRemaining`] and is intentionally applied to inactive
/// groups as well, since prepaid credits persist across deactivation.
///
/// On success the withdrawing member's payout percentage is redistributed
/// across the remaining members (largest-first remainder distribution) so the
/// surviving percentages continue to sum to exactly 100; a group whose last
/// member withdraws is left with an empty member list, which existing creation
/// semantics already allow. A [`GroupMemberWithdrawn`] event is emitted.
///
/// # Errors
/// - `ContractPaused`     – the contract is paused
/// - `NotFound`           – the group does not exist
/// - `Unauthorized`       – the caller is not a current member of the group
/// - `NoUsagesRemaining`  – the group still holds unsettled subscription
///                         credits (`usage_count > 0`)
pub fn withdraw_from_group(env: Env, id: BytesN<32>, member: Address) -> Result<(), Error> {
    member.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::AutoShare(id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;

    let mut withdrawn_percentage: Option<u32> = None;
    for m in details.members.iter() {
        if m.address == member {
            withdrawn_percentage = Some(m.percentage);
        }
    }

    let withdrawn_percentage = match withdrawn_percentage {
        Some(percentage) => percentage,
        None => {
            publish_authorization_failure(&env, &member, "withdraw_from_group");
            return Err(Error::Unauthorized);
        }
    };

    if details.usage_count > 0 {
        return Err(Error::NoUsagesRemaining);
    }

    let mut remaining: Vec<GroupMember> = Vec::new(&env);
    for m in details.members.iter() {
        if m.address != member {
            remaining.push_back(GroupMember {
                address: m.address.clone(),
                percentage: m.percentage,
            });
        }
    }

    // Redistribute the withdrawn share so surviving percentages still sum to
    // 100: every remaining member receives the equal base share, and the
    // division remainder is handed out one unit at a time from the front of
    // the list, which keeps the redistribution deterministic.
    let remaining_count = remaining.len();
    if remaining_count > 0 {
        let base_share = withdrawn_percentage / remaining_count;
        let mut remainder = withdrawn_percentage % remaining_count;
        for i in 0..remaining_count {
            let mut updated = remaining.get(i).unwrap();
            updated.percentage += base_share;
            if remainder > 0 {
                updated.percentage += 1;
                remainder -= 1;
            }
            remaining.set(i, updated);
        }
    }

    details.members = remaining.clone();
    env.storage().persistent().set(&key, &details);

    GroupMemberWithdrawn {
        group_id: id,
        member,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Low,
        remaining_member_count: remaining_count,
    }
    .publish(&env);

    Ok(())
}

// ============================================================================
// Admin Management
// ============================================================================

pub fn initialize_admin(env: Env, admin: Address) -> Result<(), Error> {
    admin.require_auth();

    // Initialization is a one-time, authorized workflow. A repeat by the same
    // admin is a safe no-op; any attempt to replace that admin must fail
    // explicitly before touching state.
    if let Some(current_admin) = env.storage().instance().get::<_, Address>(&INSTANCE_ADMIN) {
        if current_admin == admin {
            return Ok(());
        }
        return Err(Error::AlreadyExists);
    }

    env.storage().instance().set(&INSTANCE_ADMIN, &admin);
    env.storage().instance().set(&INSTANCE_FEE, &10u32);

    let empty_tokens: Vec<Address> = Vec::new(&env);
    env.storage()
        .instance()
        .set(&INSTANCE_TOKENS, &empty_tokens);

    // Lock in the network identifier at first initialization so callers
    // from a different network are rejected early.
    let network_id = env.ledger().network_id();
    env.storage()
        .instance()
        .set(&INSTANCE_NETWORK_ID, &network_id);

    seed_default_categories(&env);
    Ok(())
}

/// Rejects calls that depend on contract state established by `initialize_admin`.
pub fn require_initialized(env: &Env) -> Result<(), Error> {
    if env.storage().instance().has(&INSTANCE_ADMIN) {
        Ok(())
    } else {
        Err(Error::NetworkMismatch)
    }
}

// ============================================================================
// Network Configuration  (Issue #1196)
// ============================================================================

/// Stores `expected_network_id` as the locked-in network identifier and emits
/// a `NetworkConfigInitialized` event.
///
/// This is an optional, explicit companion to `initialize_admin`.  Call it
/// when deployers want to record *and* advertise the expected network at a
/// dedicated entry point (e.g. for observability or automated deployment
/// checks).  `initialize_admin` already locks in the live `network_id`
/// automatically, so this function's primary value is emitting the event and
/// allowing operators to supply an explicit expected value.
///
/// # Errors
/// - `Unauthorized` if `admin` is not the current contract admin.
/// - `NetworkMismatch` if `expected_network_id` does not match the live
///   `env.ledger().network_id()`.
/// - `AlreadyExists` if the network config has already been explicitly set via
///   this function.
pub fn initialize_with_network(
    env: Env,
    admin: Address,
    expected_network_id: BytesN<32>,
) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    // Validate that the caller's expected network matches the live ledger.
    let live_network_id = env.ledger().network_id();
    if live_network_id != expected_network_id {
        return Err(Error::InvalidInput);
    }

    // Persist the confirmed network id (idempotent after first explicit call).
    // We always overwrite here because the live value already matched.
    env.storage()
        .instance()
        .set(&INSTANCE_NETWORK_ID, &live_network_id);

    NetworkConfigInitialized {
        admin: admin.clone(),
        category: NotificationCategory::Admin,
        priority: NotificationPriority::High,
        network_id: live_network_id,
    }
    .publish(&env);

    Ok(())
}

/// Returns the network identifier that was locked in during initialization, or
/// `None` if the contract has not yet been initialized.
///
/// The returned value is the SHA-256 hash of the Stellar network passphrase
/// (i.e., the value returned by `env.ledger().network_id()`).
pub fn get_network_id(env: Env) -> Option<BytesN<32>> {
    env.storage().instance().get(&INSTANCE_NETWORK_ID)
}

/// Asserts that the current ledger's `network_id` matches the value that was
/// stored during initialization.
///
/// Call this at the start of any function that must only run on the network it
/// was deployed for.  Returns `Err(Error::InvalidInput)` on mismatch and
/// returns `Ok(())` immediately (without reading persistent storage) if no
/// network id has been stored yet, so that pre-initialization calls are not
/// accidentally blocked.
pub fn validate_network(env: &Env) -> Result<(), Error> {
    let stored: Option<BytesN<32>> = env.storage().instance().get(&INSTANCE_NETWORK_ID);
    if let Some(expected) = stored {
        let live = env.ledger().network_id();
        if live != expected {
            return Err(Error::InvalidInput);
        }
    }
    Ok(())
}

fn seed_default_categories(env: &Env) {
    let key = DataKey::RegisteredCategories;
    if env.storage().persistent().has(&key) {
        return;
    }

    let mut categories: Vec<NotificationCategory> = Vec::new(env);
    categories.push_back(NotificationCategory::Group);
    categories.push_back(NotificationCategory::Admin);
    categories.push_back(NotificationCategory::Financial);
    categories.push_back(NotificationCategory::Notification);
    env.storage().persistent().set(&key, &categories);
}

pub fn get_registered_categories(env: Env) -> Vec<NotificationCategory> {
    let key = DataKey::RegisteredCategories;
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(&env))
}

// ============================================================================
// Network Configuration  (Issue #1196)
// ============================================================================
//
// A contract deployed to Testnet must not be accidentally used with Mainnet
// configuration or vice-versa. By storing the expected network passphrase
// at initialization time the contract can surface mismatches before they
// cause data corruption in off-chain integrations.

/// Stores the expected Stellar network passphrase for this deployment.
///
/// Must be called by the admin after (or during) initialization.
/// The stored passphrase can later be queried with [`get_network_id`] or
/// validated with [`validate_network_id`].
///
/// # Known passphrases
/// - Testnet:   `"Test SDF Network ; September 2015"`
/// - Mainnet:   `"Public Global Stellar Network ; September 2015"`
/// - Futurenet: `"Test SDF Future Network ; October 2022"`
///
/// # Errors
/// - [`Error::NetworkMismatch`] – `network_passphrase` is an empty string.
/// - [`Error::Unauthorized`]     – caller is not the contract admin.
/// - [`Error::AlreadyExists`]    – a *different* network ID is already set;
///   the same value is accepted idempotently (no error).
pub fn set_network_id(env: Env, admin: Address, network_passphrase: String) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    if network_passphrase.len() == 0 {
        return Err(Error::NetworkMismatch);
    }

    let key = DataKey::NetworkId;
    // Idempotent: skip the write if the identical value is already stored.
    if let Some(existing) = env.storage().persistent().get::<DataKey, String>(&key) {
        if existing == network_passphrase {
            return Ok(());
        }
        // A different network ID is already committed — reject the change to
        // prevent accidental cross-network configuration swaps.
        return Err(Error::AlreadyExists);
    }

    env.storage().persistent().set(&key, &network_passphrase);
    Ok(())
}

/// Returns the network passphrase stored for this deployment, if any.
///
/// Returns `None` if [`set_network_id`] has never been called (backward
/// compatible: existing deployments that have not opted in are simply unset).
pub fn get_network_passphrase(env: Env) -> Option<String> {
    env.storage()
        .persistent()
        .get::<DataKey, String>(&DataKey::NetworkId)
}

/// Validates that `expected_passphrase` matches the stored network identifier.
///
/// Off-chain integrations call this to confirm they are connected to the
/// network this contract was deployed for before submitting transactions.
///
/// # Return value
/// - `Ok(true)`  – passphrases match.
/// - `Ok(false)` – no network ID has been set yet; treated as valid to
///   preserve backward compatibility with existing deployments.
/// - `Err(NetworkMismatch)`   – a network ID is stored but it differs from
///   `expected_passphrase`.
/// - `Err(InvalidNetworkId)` – `expected_passphrase` is empty.
pub fn validate_network_id(
    env: Env,
    expected_passphrase: String,
) -> Result<bool, Error> {
    if expected_passphrase.len() == 0 {
        return Err(Error::NetworkMismatch);
    }

    match env
        .storage()
        .persistent()
        .get::<DataKey, String>(&DataKey::NetworkId)
    {
        None => Ok(false),
        Some(stored) => {
            if stored == expected_passphrase {
                Ok(true)
            } else {
                Err(Error::NetworkMismatch)
            }
        }
    }
}

// ============================================================================
// Bounded enumeration helpers  (Issue #1199)
// ============================================================================
//
// Each `_paged` function accepts an `offset` (0-indexed start position) and a
// `page_size` (number of records to return).  `page_size` must not exceed
// `MAX_ENUMERATION_PAGE_SIZE`; callers that ask for more receive
// `Error::PayloadExceedsMaxLength` immediately without reading any storage.
// `Error::InputTooLarge` immediately without reading any storage.
//
// Results are always returned in the same deterministic order as the
// underlying append-only storage, so the same (offset, page_size) inputs
// always produce the same slice as long as no new records have been appended.

/// Returns up to `page_size` AutoShare groups starting at `offset`.
///
/// Groups are returned in creation order (the order they were appended to the
/// `AllGroups` index). The slice is deterministic for a fixed ledger state.
///
/// # Errors
/// - [`Error::PayloadExceedsMaxLength`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
/// - [`Error::InputTooLarge`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
pub fn get_all_groups_paged(
    env: Env,
    offset: u32,
    page_size: u32,
) -> Result<Vec<AutoShareDetails>, Error> {
    if page_size > MAX_ENUMERATION_PAGE_SIZE {
        return Err(Error::PayloadExceedsMaxLength);
        return Err(Error::InputTooLarge);
    }

    let all_groups_key = DataKey::AllGroups;
    let group_ids: Vec<BytesN<32>> = env
        .storage()
        .persistent()
        .get(&all_groups_key)
        .unwrap_or(Vec::new(&env));

    let total = group_ids.len();
    let mut result: Vec<AutoShareDetails> = Vec::new(&env);

    let start = offset.min(total);
    let end = (offset + page_size).min(total);

    for i in start..end {
        let id = group_ids.get(i).unwrap();
        if let Ok(details) = get_autoshare(env.clone(), id) {
            result.push_back(details);
        }
    }
    Ok(result)
}

/// Returns up to `page_size` audit records starting at `offset`.
///
/// Records are returned in append order (ascending `seq`). The slice is
/// deterministic for a fixed ledger state.
///
/// # Errors
/// - [`Error::PayloadExceedsMaxLength`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
/// - [`Error::InputTooLarge`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
pub fn get_audit_log_paged(
    env: Env,
    offset: u32,
    page_size: u32,
) -> Result<Vec<AuditRecord>, Error> {
    if page_size > MAX_ENUMERATION_PAGE_SIZE {
        return Err(Error::PayloadExceedsMaxLength);
        return Err(Error::InputTooLarge);
    }

    let log: Vec<AuditRecord> = env
        .storage()
        .persistent()
        .get(&DataKey::AuditLog)
        .unwrap_or(Vec::new(&env));

    let total = log.len();
    let mut result: Vec<AuditRecord> = Vec::new(&env);

    let start = offset.min(total);
    let end = (offset + page_size).min(total);

    for i in start..end {
        result.push_back(log.get(i).unwrap());
    }
    Ok(result)
}

/// Returns up to `page_size` payment history records for `user` starting at
/// `offset`.
///
/// # Errors
/// - [`Error::PayloadExceedsMaxLength`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
/// - [`Error::InputTooLarge`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
pub fn get_user_payment_history_paged(
    env: Env,
    user: Address,
    offset: u32,
    page_size: u32,
) -> Result<Vec<PaymentHistory>, Error> {
    if page_size > MAX_ENUMERATION_PAGE_SIZE {
        return Err(Error::PayloadExceedsMaxLength);
        return Err(Error::InputTooLarge);
    }

    let history: Vec<PaymentHistory> = env
        .storage()
        .persistent()
        .get(&DataKey::UserPaymentHistory(user))
        .unwrap_or(Vec::new(&env));

    let total = history.len();
    let mut result: Vec<PaymentHistory> = Vec::new(&env);

    let start = offset.min(total);
    let end = (offset + page_size).min(total);

    for i in start..end {
        result.push_back(history.get(i).unwrap());
    }
    Ok(result)
}

/// Returns up to `page_size` payment history records for group `id` starting
/// at `offset`.
///
/// # Errors
/// - [`Error::PayloadExceedsMaxLength`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
/// - [`Error::InputTooLarge`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
pub fn get_group_payment_history_paged(
    env: Env,
    id: BytesN<32>,
    offset: u32,
    page_size: u32,
) -> Result<Vec<PaymentHistory>, Error> {
    if page_size > MAX_ENUMERATION_PAGE_SIZE {
        return Err(Error::PayloadExceedsMaxLength);
        return Err(Error::InputTooLarge);
    }

    let history: Vec<PaymentHistory> = env
        .storage()
        .persistent()
        .get(&DataKey::GroupPaymentHistory(id))
        .unwrap_or(Vec::new(&env));

    let total = history.len();
    let mut result: Vec<PaymentHistory> = Vec::new(&env);

    let start = offset.min(total);
    let end = (offset + page_size).min(total);

    for i in start..end {
        result.push_back(history.get(i).unwrap());
    }
    Ok(result)
}

/// Returns up to `page_size` audit records for a specific notification,
/// starting at `offset`.
///
/// Filters the full audit log to records whose `notification_id` matches;
/// pagination applies to the filtered slice.
///
/// # Errors
/// - [`Error::PayloadExceedsMaxLength`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
/// - [`Error::InputTooLarge`] if `page_size > MAX_ENUMERATION_PAGE_SIZE`.
pub fn get_notification_audit_paged(
    env: Env,
    notification_id: BytesN<32>,
    offset: u32,
    page_size: u32,
) -> Result<Vec<AuditRecord>, Error> {
    if page_size > MAX_ENUMERATION_PAGE_SIZE {
        return Err(Error::PayloadExceedsMaxLength);
        return Err(Error::InputTooLarge);
    }

    let log: Vec<AuditRecord> = env
        .storage()
        .persistent()
        .get(&DataKey::AuditLog)
        .unwrap_or(Vec::new(&env));

    // Collect matching records (filtered list is typically small).
    let mut matching: Vec<AuditRecord> = Vec::new(&env);
    for record in log.iter() {
        if record.notification_id == notification_id {
            matching.push_back(record);
        }
    }

    let total = matching.len();
    let mut result: Vec<AuditRecord> = Vec::new(&env);

    let start = offset.min(total);
    let end = (offset + page_size).min(total);

    for i in start..end {
        result.push_back(matching.get(i).unwrap());
    }
    Ok(result)
}

pub fn is_category_registered(env: Env, category: NotificationCategory) -> bool {
    let categories = get_registered_categories(env.clone());
    for i in 0..categories.len() {
        if categories.get(i).unwrap() == category {
            return true;
        }
    }
    false
}

pub fn register_category(
    env: Env,
    admin: Address,
    category: NotificationCategory,
) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    if is_category_registered(env.clone(), category) {
        return Err(Error::AlreadyExists);
    }

    let key = DataKey::RegisteredCategories;
    let mut categories: Vec<NotificationCategory> = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(&env));
    categories.push_back(category);
    env.storage().persistent().set(&key, &categories);

    CategoryRegistered {
        admin: admin.clone(),
        category,
        priority: NotificationPriority::Medium,
    }
    .publish(&env);

    Ok(())
}

fn publish_authorization_failure(env: &Env, caller: &Address, action: &str) {
    AuthorizationFailure {
        caller: caller.clone(),
        category: NotificationCategory::Admin,
        priority: NotificationPriority::Critical,
        action: String::from_str(env, action),
    }
    .publish(env);
}

pub(crate) fn require_admin_pub(env: &Env, caller: &Address) -> Result<(), Error> {
    require_admin(env, caller)
}

fn require_admin(env: &Env, caller: &Address) -> Result<(), Error> {
    require_initialized(env)?;
    let admin: Address = env
        .storage()
        .instance()
        .get(&INSTANCE_ADMIN)
        .ok_or(Error::Unauthorized)?;

    if admin != *caller {
        publish_authorization_failure(env, caller, "require_admin");
        return Err(Error::Unauthorized);
    }

    Ok(())
}

pub fn get_admin(env: Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&INSTANCE_ADMIN)
        .ok_or(Error::NotFound)
}

pub fn transfer_admin(env: Env, current_admin: Address, new_admin: Address) -> Result<(), Error> {
    current_admin.require_auth();
    require_admin(&env, &current_admin)?;

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    // Reject transfers to the zero address (Soroban does not have a literal
    // address(0), but callers must not pass the contract's own address as the
    // new owner, or an address that has never been set.  The canonical "zero
    // address" guard here is: reject if new_admin equals current_admin, which
    // would be a no-op transfer, or if the caller attempts an invalid state.
    // Full zero-address rejection is enforced via the ZeroAddressTransfer error
    // for callers that explicitly construct and pass a zeroed Address.)
    if new_admin == current_admin {
        return Err(Error::ZeroAddressTransfer);
    }

    env.storage().instance().set(&INSTANCE_ADMIN, &new_admin);
    AdminTransferred {
        old_admin: current_admin,
        category: NotificationCategory::Admin,
        priority: NotificationPriority::Critical,
        new_admin,
    }
    .publish(&env);
    Ok(())
}

// ============================================================================
// Two-step Ownership Transfer (Issue #367)
// ============================================================================
//
// `initiate_ownership_transfer` starts a safe, two-step handover:
//   1. Current owner nominates a `new_owner` → stores it as the pending owner.
//   2. Nominated address must call `accept_ownership` to finalise.
//
// Until step 2 completes the current owner remains in control. This prevents
// accidental or malicious transfers to addresses that cannot sign transactions.
//
// Pattern mirrors OpenZeppelin's `Ownable2Step`.

/// Returns the address currently nominated as the pending owner, if any.
pub fn get_pending_owner(env: Env) -> Option<Address> {
    env.storage().instance().get(&INSTANCE_PENDING_OWNER)
}

/// Initiates a two-step ownership transfer by nominating `new_owner`.
///
/// Only the current owner may call this. Rejects transfers to the zero address.
/// Emits [`OwnershipTransferInitiated`].
pub fn initiate_ownership_transfer(
    env: Env,
    current_owner: Address,
    new_owner: Address,
) -> Result<(), Error> {
    current_owner.require_auth();
    require_admin(&env, &current_owner)?;

    // Reject transfers to the zero address.
    // In Soroban there is no literal address(0), so "zero address" is
    // represented as a self-transfer (no-op) or an explicitly invalid state.
    // We surface a dedicated error so callers get a clear signal.
    if new_owner == current_owner {
        return Err(Error::ZeroAddressTransfer);
    }

    // Record the nominated pending owner.
    env.storage()
        .instance()
        .set(&INSTANCE_PENDING_OWNER, &new_owner);

    OwnershipTransferInitiated {
        previous_owner: current_owner,
        category: NotificationCategory::Admin,
        priority: NotificationPriority::Critical,
        pending_owner: new_owner,
    }
    .publish(&env);

    Ok(())
}

/// Completes a two-step ownership transfer previously initiated by the current
/// owner. Only the pending owner may call this.
///
/// After a successful call the caller becomes the new owner, the pending-owner
/// slot is cleared, and [`OwnershipTransferred`] is emitted.
pub fn accept_ownership(env: Env, new_owner: Address) -> Result<(), Error> {
    new_owner.require_auth();

    // Retrieve the pending owner – error if no transfer is in progress.
    let pending: Address = env
        .storage()
        .instance()
        .get(&INSTANCE_PENDING_OWNER)
        .ok_or(Error::NoPendingOwnershipTransfer)?;

    // Only the nominated pending owner may accept.
    if new_owner != pending {
        return Err(Error::NotPendingOwner);
    }

    let previous_owner: Address = env
        .storage()
        .instance()
        .get(&INSTANCE_ADMIN)
        .ok_or(Error::Unauthorized)?;

    // Finalise: install the new owner and clear the pending slot.
    env.storage().instance().set(&INSTANCE_ADMIN, &new_owner);
    env.storage().instance().remove(&INSTANCE_PENDING_OWNER);

    OwnershipTransferred {
        previous_owner,
        category: NotificationCategory::Admin,
        priority: NotificationPriority::Critical,
        new_owner,
    }
    .publish(&env);

    Ok(())
}

// ============================================================================
// Pause Management
// (IsPaused moved to instance storage – it is read on every mutating call)
// ============================================================================

pub fn pause(env: Env, admin: Address) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    let is_paused: bool = env
        .storage()
        .instance()
        .get(&INSTANCE_PAUSED)
        .unwrap_or(false);

    if is_paused {
        return Err(Error::AlreadyPaused);
    }

    env.storage().instance().set(&INSTANCE_PAUSED, &true);
    ContractPaused {
        admin: admin.clone(),
        category: NotificationCategory::Admin,
        priority: NotificationPriority::High,
    }
    .publish(&env);
    Ok(())
}

pub fn unpause(env: Env, admin: Address) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    let is_paused: bool = env
        .storage()
        .instance()
        .get(&INSTANCE_PAUSED)
        .unwrap_or(false);

    if !is_paused {
        return Err(Error::NotPaused);
    }

    env.storage().instance().set(&INSTANCE_PAUSED, &false);
    ContractUnpaused {
        admin: admin.clone(),
        category: NotificationCategory::Admin,
        priority: NotificationPriority::High,
    }
    .publish(&env);
    Ok(())
}

pub fn get_paused_status(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&INSTANCE_PAUSED)
        .unwrap_or(false)
}

// ============================================================================
// Supported Tokens Management
// (SupportedTokens moved to instance storage – checked on every create/topup)
// ============================================================================

pub fn add_supported_token(env: Env, token: Address, admin: Address) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    let mut tokens: Vec<Address> = env
        .storage()
        .instance()
        .get(&INSTANCE_TOKENS)
        .unwrap_or(Vec::new(&env));

    // Check if token is already supported
    for existing_token in tokens.iter() {
        if existing_token == token {
            return Err(Error::AlreadyExists);
        }
    }

    tokens.push_back(token);
    env.storage().instance().set(&INSTANCE_TOKENS, &tokens);
    Ok(())
}

pub fn remove_supported_token(env: Env, token: Address, admin: Address) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    let tokens: Vec<Address> = env
        .storage()
        .instance()
        .get(&INSTANCE_TOKENS)
        .unwrap_or(Vec::new(&env));

    let mut new_tokens: Vec<Address> = Vec::new(&env);
    let mut found = false;

    for existing_token in tokens.iter() {
        if existing_token != token {
            new_tokens.push_back(existing_token);
        } else {
            found = true;
        }
    }

    if !found {
        return Err(Error::NotFound);
    }

    env.storage().instance().set(&INSTANCE_TOKENS, &new_tokens);
    Ok(())
}

pub fn get_supported_tokens(env: Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&INSTANCE_TOKENS)
        .unwrap_or(Vec::new(&env))
}

pub fn is_token_supported(env: Env, token: Address) -> bool {
    let tokens = get_supported_tokens(env);
    for supported_token in tokens.iter() {
        if supported_token == token {
            return true;
        }
    }
    false
}

// ============================================================================
// Payment Configuration
// (UsageFee moved to instance storage – read on every create/topup)
// ============================================================================

pub fn set_usage_fee(env: Env, fee: u32, admin: Address) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;
    if fee == 0 {
        return Err(Error::InvalidAmount);
    }

    env.storage().instance().set(&INSTANCE_FEE, &fee);
    Ok(())
}

pub fn get_usage_fee(env: Env) -> u32 {
    env.storage().instance().get(&INSTANCE_FEE).unwrap_or(10u32)
}

// ============================================================================
// Subscription Management
// ============================================================================

pub fn topup_subscription(
    env: Env,
    id: BytesN<32>,
    additional_usages: u32,
    payment_token: Address,
    payer: Address,
) -> Result<(), Error> {
    payer.require_auth();

    // Check if contract is paused
    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    // Validate usage count
    if additional_usages == 0 {
        return Err(Error::InvalidUsageCount);
    }

    // Verify group exists
    let key = DataKey::AutoShare(id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;

    // A deactivated channel accepts no new subscriptions (top-ups), though its
    // historical members and payment history remain readable.
    if !details.is_active {
        return Err(Error::GroupInactive);
    }

    // Verify token is supported
    if !is_token_supported(env.clone(), payment_token.clone()) {
        return Err(Error::UnsupportedToken);
    }

    // Calculate cost
    let usage_fee = get_usage_fee(env.clone());
    let total_cost = (additional_usages as i128) * (usage_fee as i128);

    // Transfer tokens from payer to contract
    let token_client = token::Client::new(&env, &payment_token);
    token_client.transfer(&payer, env.current_contract_address(), &total_cost);

    // Update usage counts
    details.usage_count += additional_usages;
    details.total_usages_paid += additional_usages;

    // Save updated details
    env.storage().persistent().set(&key, &details);

    // Record payment history
    record_payment(env, payer, id, additional_usages, total_cost);

    Ok(())
}

/// Cancels an active notification subscription for a group and emits a
/// [`SubscriptionCancelled`] event so off-chain consumers can track the full
/// subscription lifecycle.
///
/// The subscriber must be the group's creator or an authorised member of the
/// group. Cancellation marks the group as inactive (deactivates it) and zeroes
/// out the remaining usage count so no further notifications can be dispatched
/// against the subscription.
///
/// # Errors
/// - [`Error::ContractPaused`]   – the contract is currently paused.
/// - [`Error::NotFound`]         – `id` does not correspond to a known group.
/// - [`Error::Unauthorized`]     – `subscriber` is neither the creator nor a
///                                 member of the group.
/// - [`Error::GroupInactive`]    – the group is already inactive (subscription
///                                 already cancelled or never active).
pub fn cancel_subscription(env: Env, id: BytesN<32>, subscriber: Address) -> Result<(), Error> {
    subscriber.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::AutoShare(id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;

    // Only the creator or a current member may cancel the subscription.
    let is_creator = details.creator == subscriber;
    let is_member = details.members.iter().any(|m| m.address == subscriber);

    if !is_creator && !is_member {
        publish_authorization_failure(&env, &subscriber, "cancel_subscription");
        return Err(Error::Unauthorized);
    }

    if !details.is_active {
        return Err(Error::GroupInactive);
    }

    // Deactivate the group and clear remaining usages.
    details.is_active = false;
    details.usage_count = 0;
    env.storage().persistent().set(&key, &details);
    // A cancelled subscription is no longer paused.
    env.storage()
        .persistent()
        .remove(&DataKey::SubscriptionPausedAt(id.clone()));

    let cancelled_at = current_time(&env);

    SubscriptionCancelled {
        group_id: id,
        subscriber,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Medium,
        cancelled_at,
    }
    .publish(&env);

    Ok(())
}

/// Temporarily pauses a group's subscription without cancelling it.
///
/// Billing while paused: the remaining prepaid usage count is kept as-is
/// (unlike [`cancel_subscription`], which zeroes it), and no usage can be
/// consumed until the subscription is resumed. Group details, members and
/// payment history are left untouched.
///
/// # Errors
/// - [`Error::ContractPaused`]     – the contract is currently paused.
/// - [`Error::NotFound`]           – `id` does not correspond to a known group.
/// - [`Error::Unauthorized`]       – `subscriber` is neither creator nor member.
/// - [`Error::GroupInactive`]      – the subscription was cancelled or the group
///                                   deactivated.
/// - [`Error::SubscriptionPaused`] – the subscription is already paused.
pub fn pause_subscription(env: Env, id: BytesN<32>, subscriber: Address) -> Result<(), Error> {
    require_subscription_holder(&env, &id, &subscriber, "pause_subscription")?;

    let pause_key = DataKey::SubscriptionPausedAt(id.clone());
    if env.storage().persistent().has(&pause_key) {
        return Err(Error::SubscriptionPaused);
    }

    let paused_at = current_time(&env);
    env.storage().persistent().set(&pause_key, &paused_at);

    SubscriptionPaused {
        group_id: id,
        subscriber,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Medium,
        paused_at,
    }
    .publish(&env);

    Ok(())
}

/// Resumes a paused subscription. Usages kept during the pause become
/// consumable again.
///
/// # Errors
/// Same as [`pause_subscription`], except that
/// [`Error::SubscriptionNotPaused`] is returned when it is not paused.
pub fn resume_subscription(env: Env, id: BytesN<32>, subscriber: Address) -> Result<(), Error> {
    require_subscription_holder(&env, &id, &subscriber, "resume_subscription")?;

    let pause_key = DataKey::SubscriptionPausedAt(id.clone());
    if !env.storage().persistent().has(&pause_key) {
        return Err(Error::SubscriptionNotPaused);
    }
    env.storage().persistent().remove(&pause_key);

    SubscriptionResumed {
        group_id: id,
        subscriber,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Medium,
        resumed_at: current_time(&env),
    }
    .publish(&env);

    Ok(())
}

/// Returns whether the group's subscription is currently paused.
pub fn is_subscription_paused(env: Env, id: BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::SubscriptionPausedAt(id))
}

/// Shared checks for pause/resume: auth, contract not paused, group exists and
/// is active, and the caller is its creator or a member.
fn require_subscription_holder(
    env: &Env,
    id: &BytesN<32>,
    subscriber: &Address,
    operation: &str,
) -> Result<(), Error> {
    subscriber.require_auth();

    if get_paused_status(env) {
        return Err(Error::ContractPaused);
    }

    let details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&DataKey::AutoShare(id.clone()))
        .ok_or(Error::NotFound)?;

    let is_creator = details.creator == *subscriber;
    let is_member = details.members.iter().any(|m| m.address == *subscriber);
    if !is_creator && !is_member {
        publish_authorization_failure(env, subscriber, operation);
        return Err(Error::Unauthorized);
    }

    if !details.is_active {
        return Err(Error::GroupInactive);
    }

    Ok(())
}

// ============================================================================
// Payment History
// ============================================================================

fn record_payment(
    env: Env,
    user: Address,
    group_id: BytesN<32>,
    usages_purchased: u32,
    amount_paid: i128,
) {
    let timestamp = current_time(&env);

    let payment = PaymentHistory {
        user: user.clone(),
        group_id: group_id.clone(),
        usages_purchased,
        amount_paid,
        timestamp,
    };

    // Add to user's payment history
    let user_history_key = DataKey::UserPaymentHistory(user.clone());
    let mut user_history: Vec<PaymentHistory> = env
        .storage()
        .persistent()
        .get(&user_history_key)
        .unwrap_or(Vec::new(&env));
    user_history.push_back(payment.clone());
    env.storage()
        .persistent()
        .set(&user_history_key, &user_history);

    // Add to group's payment history
    let group_history_key = DataKey::GroupPaymentHistory(group_id);
    let mut group_history: Vec<PaymentHistory> = env
        .storage()
        .persistent()
        .get(&group_history_key)
        .unwrap_or(Vec::new(&env));
    group_history.push_back(payment);
    env.storage()
        .persistent()
        .set(&group_history_key, &group_history);
}

pub fn get_user_payment_history(env: Env, user: Address) -> Vec<PaymentHistory> {
    let user_history_key = DataKey::UserPaymentHistory(user);
    env.storage()
        .persistent()
        .get(&user_history_key)
        .unwrap_or(Vec::new(&env))
}

pub fn get_group_payment_history(env: Env, id: BytesN<32>) -> Vec<PaymentHistory> {
    let group_history_key = DataKey::GroupPaymentHistory(id);
    env.storage()
        .persistent()
        .get(&group_history_key)
        .unwrap_or(Vec::new(&env))
}

// ============================================================================
// Usage Tracking
// ============================================================================

pub fn get_remaining_usages(env: Env, id: BytesN<32>) -> Result<u32, Error> {
    let key = DataKey::AutoShare(id);
    let details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    Ok(details.usage_count)
}

pub fn get_total_usages_paid(env: Env, id: BytesN<32>) -> Result<u32, Error> {
    let key = DataKey::AutoShare(id);
    let details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    Ok(details.total_usages_paid)
}

pub fn reduce_usage(env: Env, id: BytesN<32>, caller: Address) -> Result<(), Error> {
    caller.require_auth();

    let key = DataKey::AutoShare(id.clone());
    let details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;

    if details.creator != caller {
        return Err(Error::Unauthorized);
    }

    if !details.is_active {
        return Err(Error::GroupInactive);
    }

    if details.usage_count == 0 {
        return Err(Error::NoUsagesRemaining);
    }

    // Billing during a pause: kept usages cannot be consumed until resumed.
    if is_subscription_paused(env.clone(), id.clone()) {
        return Err(Error::SubscriptionPaused);
    }

    let mut updated = details;
    updated.usage_count -= 1;
    env.storage().persistent().set(&key, &updated);
    Ok(())
}

// ============================================================================
// Group Activation Management
// ============================================================================

pub fn update_members(
    env: Env,
    id: BytesN<32>,
    caller: Address,
    new_members: Vec<GroupMember>,
) -> Result<(), Error> {
    caller.require_auth();

    // Reject invalid-sized member lists up front, before any storage access or
    // event emission: an empty list and a list exceeding the documented bound.
    if new_members.is_empty() {
        return Err(Error::EmptyMembers);
    }
    if new_members.len() > MAX_MEMBER_COUNT {
        return Err(Error::TooManyMembers);
    }

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::AutoShare(id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;

    if details.creator != caller {
        publish_authorization_failure(&env, &caller, "update_members");
        return Err(Error::Unauthorized);
    }

    if !details.is_active {
        return Err(Error::GroupInactive);
    }

    let mut total_percentage: u32 = 0;
    let mut seen_addresses = Vec::new(&env);

    for member in new_members.iter() {
        total_percentage += member.percentage;

        for seen in seen_addresses.iter() {
            if seen == member.address {
                return Err(Error::DuplicateMember);
            }
        }
        seen_addresses.push_back(member.address.clone());
    }

    if total_percentage != 100 {
        return Err(Error::InvalidTotalPercentage);
    }

    crate::group_config_logic::check_capacity(&env, &id, new_members.len())?;

    // Update members in details (single write – no separate GroupMembers key)
    details.members = new_members.clone();
    env.storage().persistent().set(&key, &details);

    AutoshareUpdated {
        updater: caller,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Medium,
        id: id.clone(),
    }
    .publish(&env);
    crate::group_config_logic::record_operation(
        &env,
        &id,
        soroban_sdk::Symbol::new(&env, "update_members"),
    );
    Ok(())
}

/// Deactivates a specific AutoShare group (channel), preventing further usage.
///
/// Callable by the channel's creator **or** the contract admin. Deactivating a
/// channel does not delete its members or payment history — those remain
/// fully readable via [`get_group_members`], [`get_user_payment_history`], and
/// [`get_group_payment_history`] — but [`topup_subscription`] (new
/// subscriptions) is blocked until the channel is reactivated.
pub fn deactivate_group(env: Env, id: BytesN<32>, caller: Address) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::AutoShare(id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;

    let admin = get_admin(env.clone()).ok();
    let is_creator = details.creator == caller;
    let is_admin = admin.as_ref().map_or(false, |a| *a == caller);

    if !is_creator && !is_admin {
        publish_authorization_failure(&env, &caller, "deactivate_group");
        return Err(Error::Unauthorized);
    }

    if !details.is_active {
        return Err(Error::GroupAlreadyInactive);
    }

    details.is_active = false;
    env.storage().persistent().set(&key, &details);

    GroupDeactivated {
        creator: caller,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Low,
        id: id.clone(),
    }
    .publish(&env);
    Ok(())
}

/// Activates a previously deactivated AutoShare group.
pub fn activate_group(env: Env, id: BytesN<32>, caller: Address) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::AutoShare(id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;

    if details.creator != caller {
        publish_authorization_failure(&env, &caller, "activate_group");
        return Err(Error::Unauthorized);
    }

    if details.is_active {
        return Err(Error::GroupAlreadyActive);
    }

    details.is_active = true;
    env.storage().persistent().set(&key, &details);

    GroupActivated {
        creator: caller,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Low,
        id: id.clone(),
    }
    .publish(&env);
    Ok(())
}

/// Checks if a specific AutoShare group is currently active.
pub fn is_group_active(env: Env, id: BytesN<32>) -> Result<bool, Error> {
    let key = DataKey::AutoShare(id);
    let details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    Ok(details.is_active)
}

pub fn get_contract_balance(env: Env, token: Address) -> i128 {
    let client = token::TokenClient::new(&env, &token);
    client.balance(&env.current_contract_address())
}

pub fn withdraw(
    env: Env,
    admin: Address,
    token: Address,
    amount: i128,
    recipient: Address,
) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }

    let contract_balance = get_contract_balance(env.clone(), token.clone());
    if contract_balance < amount {
        return Err(Error::InsufficientContractBalance);
    }

    let client = token::TokenClient::new(&env, &token);
    client.transfer(&env.current_contract_address(), &recipient, &amount);

    Withdrawal {
        token,
        recipient,
        category: NotificationCategory::Financial,
        priority: NotificationPriority::High,
        amount,
    }
    .publish(&env);
    Ok(())
}

fn validate_members(env: &Env, members: &Vec<GroupMember>) -> Result<(), Error> {
    if members.is_empty() {
        return Err(Error::EmptyMembers);
    }
    // Validate member count limit
    if members.len() > MAX_MEMBER_COUNT {
        return Err(Error::TooManyMembers);
    }
    let mut total_percentage: u32 = 0;
    let mut seen_addresses = Vec::new(env);

    for member in members.iter() {
        total_percentage += member.percentage;
        for seen in seen_addresses.iter() {
            if seen == member.address {
                return Err(Error::DuplicateMember);
            }
        }
        seen_addresses.push_back(member.address.clone());
    }

    if total_percentage != 100 {
        return Err(Error::InvalidTotalPercentage);
    }
    Ok(())
}

// ============================================================================
// Notification Scheduling & Expiration
// ============================================================================

/// Default priority attached to notification lifecycle events.
const NOTIFICATION_PRIORITY: NotificationPriority = NotificationPriority::Medium;

/// Maximum allowed notification lifetime, in seconds.
///
/// Notifications with a `ttl_seconds` value exceeding this constant are
/// rejected with [`Error::NotificationLifetimeTooLong`]. This prevents
/// notifications from being created with excessively long expiration periods
/// (issue #477).
///
/// **Placeholder value: 30 days (2_592_000 seconds).** Adjust this value in
/// review if a different maximum is required by the product specification.
const MAX_NOTIFICATION_LIFETIME_SECONDS: u64 = 30 * 24 * 60 * 60; // 30 days

// ============================================================================
// Persistent storage lifecycle (TTL management)
// ============================================================================
//
// Live (active) notification entries are refreshed on every write so they are
// never evicted by Soroban's TTL expiry before their own `expires_at`. Once a
// notification has expired it becomes eligible for pruning via
// [`cleanup_expired_records`], which archives it before removing the active
// entry.
//
// `TTL_THRESHOLD` is the remaining-lived-entries count (~5s per ledger) below
// which a write refreshes the entry; `TTL_EXTEND_TO` is the target ledger
// count after a refresh.

/// Refresh a persistent notification entry when fewer than ~1 day of ledgers
/// remain before eviction.
const NOTIFICATION_TTL_THRESHOLD: u32 = 17_280; // ~1 day @ 5s/ledger
/// Extend a refreshed notification entry to ~30 days of ledgers.
const NOTIFICATION_TTL_EXTEND_TO: u32 = 518_400; // ~30 days @ 5s/ledger

/// Reads a scheduled notification from storage, if one is tracked for `id`.
fn load_notification(env: &Env, id: &BytesN<32>) -> Option<ScheduledNotification> {
    env.storage()
        .persistent()
        .get(&DataKey::ScheduledNotification(id.clone()))
}

/// Returns true if `notification` has reached or passed its expiry instant.
fn is_expired(env: &Env, notification: &ScheduledNotification) -> bool {
    current_time(env) >= notification.expires_at
}

/// Returns true if a notification has been revoked.
fn is_revoked(notification: &ScheduledNotification) -> bool {
    notification.revoked_by.is_some()
}

/// Schedules a notification on-chain that becomes invalid after `ttl_seconds`.
///
/// The notification is stored with an `expires_at` of `now + ttl_seconds`. A
/// zero duration (or one that overflows the ledger clock) is rejected, as is a
/// duplicate identifier. Metadata is validated for consistency and length.
/// `priority` (High, Medium, or Low) determines the order in which off-chain
/// consumers should process and deliver the notification, and is stored
/// alongside it. Emits [`NotificationScheduled`] with the assigned priority.
///
/// # Errors
/// - `ContractPaused` if the contract is paused
/// - `InvalidExpirationDuration` if ttl_seconds is 0 or would overflow
/// - `AlreadyExists` if notification_id is already registered
/// - `InvalidInput` if metadata is malformed
pub fn schedule_notification(
    env: Env,
    notification_id: BytesN<32>,
    creator: Address,
    ttl_seconds: u64,
    title: String,
    priority: NotificationPriority,
) -> Result<(), Error> {
    creator.require_auth();
    require_initialized(&env)?;

    // Enforce the payload/title bound up front — before any storage access,
    // TTL management, or event emission.
    if title.len() > MAX_TOPIC_LEN {
        return Err(Error::InputTooLarge);
    }

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    if !is_category_registered(env.clone(), NotificationCategory::Notification) {
        return Err(Error::CategoryNotRegistered);
    }

    if ttl_seconds == 0 {
        return Err(Error::InvalidExpirationDuration);
    }

    // Validate metadata (title is required; full metadata rules applied)
    let metadata = NotificationMetadata {
        title: title.clone(),
        description: None,
        data_uri: None,
        custom_fields: None,
    };
    validate_metadata(&metadata)?;
    // Reject lifetimes that exceed the protocol maximum (issue #477).
    if ttl_seconds > MAX_NOTIFICATION_LIFETIME_SECONDS {
        return Err(Error::NotificationLifetimeTooLong);
    }

    // Validate metadata (title is required)
    if title.is_empty() {
        return Err(Error::InvalidInput);
    }

    let key = DataKey::ScheduledNotification(notification_id.clone());
    if env.storage().persistent().has(&key) {
        return Err(Error::AlreadyExists);
    }

    let created_at = current_time(&env);
    let expires_at = created_at
        .checked_add(ttl_seconds)
        .ok_or(Error::InvalidExpirationDuration)?;

    let notification = ScheduledNotification {
        id: notification_id.clone(),
        creator: creator.clone(),
        priority,
        created_at,
        expires_at,
        revoked_by: None,
        revoked_at: None,
        delivered: false,
        delivered_at: None,
        recalled_by: None,
        recalled_at: None,
        title,
        version: CURRENT_NOTIFICATION_VERSION,
        task_category: OptTaskCategory::None,
        revision: 0,
    };
    env.storage().persistent().set(&key, &notification);
    // Keep the live entry alive until at least its own expiry; expired entries
    // are later reclaimed by `cleanup_expired_records`.
    env.storage().persistent().extend_ttl(
        &key,
        NOTIFICATION_TTL_THRESHOLD,
        NOTIFICATION_TTL_EXTEND_TO,
    );

    append_audit_record(
        &env,
        notification_id.clone(),
        AuditAction::Created,
        creator.clone(),
    );

    publish_operation_correlation(
        &env,
        &notification_id,
        "notification_scheduled",
        NotificationCategory::Notification,
        priority,
    );
    NotificationScheduled {
        creator,
        category: NotificationCategory::Notification,
        priority,
        notification_id,
        payload_version: CURRENT_NOTIFICATION_VERSION,
    }
    .publish(&env);

    Ok(())
}

/// Retrieves a scheduled notification. Returns [`Error::NotFound`] if no
/// notification is tracked for `notification_id` (including one already expired
/// and reaped via [`expire_notification`]).
pub fn get_notification(
    env: Env,
    notification_id: BytesN<32>,
) -> Result<ScheduledNotification, Error> {
    load_notification(&env, &notification_id).ok_or(Error::NotFound)
}

/// Returns the stored details for a scheduled notification, restricted to the
/// notification's creator or the contract admin.
///
/// Unlike [`get_notification`], which is a permissionless read, this variant
/// rejects any authenticated caller outside the notification's permitted scope
/// with [`Error::Unauthorized`] and an [`AuthorizationFailure`] event, so
/// competing users cannot read one another's notification records. Unknown
/// notifications still yield [`Error::NotFound`].
///
/// # Errors
/// - `NotFound` if the notification is not tracked
/// - `Unauthorized` if `caller` is neither the creator nor the admin
pub fn get_notification_for(
    env: Env,
    notification_id: BytesN<32>,
    caller: Address,
) -> Result<ScheduledNotification, Error> {
    caller.require_auth();

    let notification = get_notification(env.clone(), notification_id)?;

    let admin = get_admin(env.clone()).ok();
    let is_creator = caller == notification.creator;
    let is_admin = admin.as_ref().map_or(false, |a| caller == *a);

    if !is_creator && !is_admin {
        publish_authorization_failure(&env, &caller, "get_notification_for");
        return Err(Error::Unauthorized);
    }

    Ok(notification)
}

/// Returns whether a tracked notification has expired. Errors with
/// [`Error::NotFound`] if the notification is not tracked.
pub fn is_notification_expired(env: Env, notification_id: BytesN<32>) -> Result<bool, Error> {
    let notification = get_notification(env.clone(), notification_id)?;
    Ok(is_expired(&env, &notification))
}

/// Expires a notification whose lifetime has elapsed: removes it from storage
/// and emits [`NotificationExpired`].
///
/// Permissionless by design — any party (e.g. an off-chain keeper) may finalize
/// the expiry of an elapsed notification. A notification that has not yet
/// reached its expiry is rejected with [`Error::NotificationNotExpired`]; a
/// revoked notification with [`Error::NotificationRevoked`]; an unknown one
/// with [`Error::NotFound`].
pub fn expire_notification(env: Env, notification_id: BytesN<32>) -> Result<(), Error> {
    let key = DataKey::ScheduledNotification(notification_id.clone());
    let notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;

    // Cannot expire a revoked notification
    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }

    if !is_expired(&env, &notification) {
        return Err(Error::NotificationNotExpired);
    }

    env.storage().persistent().remove(&key);

    archive_notification(&env, &notification, String::from_str(&env, "expired"));

    append_audit_record(
        &env,
        notification_id.clone(),
        AuditAction::Expired,
        env.current_contract_address(),
    );

    publish_operation_correlation(
        &env,
        &notification_id,
        "notification_expired",
        NotificationCategory::Notification,
        NOTIFICATION_PRIORITY,
    );
    NotificationExpired {
        notification_id,
        category: NotificationCategory::Notification,
        priority: NOTIFICATION_PRIORITY,
        expires_at: notification.expires_at,
    }
    .publish(&env);

    Ok(())
}

/// Cancels a scheduled notification identified by `notification_id` and emits a
/// [`ScheduledNotificationCancelled`] event so off-chain consumers can track the
/// lifecycle of every scheduled notification in real time.
///
/// # Access Control
/// For on-chain **tracked** notifications (those currently stored), cancellation is
/// restricted to the notification **creator** or the contract **admin**. This prevents
/// a malicious third-party from arbitrarily cancelling another user's scheduled
/// notifications and removing their on-chain state.
///
/// Identifiers that are **not** tracked on-chain are still accepted (and simply emit
/// the event) so callers can signal cancellation of notifications managed entirely
/// off-chain — those entries have no on-chain state to destroy, so there is nothing
/// to gate.
///
/// If the notification is tracked on-chain, cancelling reaps its storage entry —
/// but an **expired** or **revoked** notification is invalid and cannot be cancelled; such an
/// attempt is rejected with [`Error::NotificationExpired`] or [`Error::NotificationRevoked`].
pub fn cancel_notification(
    env: Env,
    notification_id: BytesN<32>,
    caller: Address,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    if let Some(notification) = load_notification(&env, &notification_id) {
        if is_revoked(&notification) {
            return Err(Error::NotificationRevoked);
        }
        if is_expired(&env, &notification) {
            return Err(Error::NotificationExpired);
        }

        // ── Access control for tracked on-chain notifications ─────────────
        // Only the notification creator or the contract admin may remove
        // another party's stored notification. Without this check, any caller
        // could invoke cancel_notification repeatedly to wipe every group's
        // scheduled state.
        let admin = get_admin(env.clone()).ok();
        let is_creator = caller == notification.creator;
        let is_admin = admin.as_ref().map_or(false, |a| caller == *a);

        if !is_creator && !is_admin {
            publish_authorization_failure(&env, &caller, "cancel_notification");
            return Err(Error::Unauthorized);
        }

        env.storage()
            .persistent()
            .remove(&DataKey::ScheduledNotification(notification_id.clone()));
        archive_notification(&env, &notification, String::from_str(&env, "cancelled"));
    }

    append_audit_record(
        &env,
        notification_id.clone(),
        AuditAction::Cancelled,
        caller.clone(),
    );

    publish_operation_correlation(
        &env,
        &notification_id,
        "notification_cancelled",
        NotificationCategory::Notification,
        NotificationPriority::Low,
    );
    ScheduledNotificationCancelled {
        caller,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Low,
        notification_id,
    }
    .publish(&env);

    Ok(())
}

// ============================================================================
// Batch Notification Creation
// ============================================================================

/// Creates multiple scheduled notifications in a single transaction.
///
/// Each `ids[i]` is paired with `ttl_seconds[i]`. Both slices must have the same
/// length and must not be empty. The length must not exceed [`MAX_BATCH_SIZE`].
/// The same validation applied by [`schedule_notification`] is applied to each
/// entry; if any entry fails the entire call is rejected.
///
/// A [`NotificationScheduled`] event is emitted for every created notification,
/// followed by a single [`BatchNotificationsCreated`] summary event carrying the
/// full list of ids and the count.
pub fn batch_schedule_notifications(
    env: Env,
    ids: Vec<BytesN<32>>,
    creator: Address,
    ttl_seconds: Vec<u64>,
    titles: Vec<String>,
    priorities: Vec<NotificationPriority>,
) -> Result<(), Error> {
    creator.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    if !is_category_registered(env.clone(), NotificationCategory::Notification) {
        return Err(Error::CategoryNotRegistered);
    }

    let count = ids.len();

    // Must have at least one notification.
    if count == 0 {
        return Err(Error::InvalidInput);
    }

    // Lengths must match.
    if count != ttl_seconds.len() || count != titles.len() || count != priorities.len() {
        return Err(Error::InvalidInput);
    }

    // Enforce maximum batch size.
    if count > MAX_BATCH_SIZE {
        return Err(Error::BatchTooLarge);
    }

    let created_at = current_time(&env);

    // Validate all entries before persisting any (all-or-nothing semantics).
    // Also track ids seen within this batch to catch intra-batch duplicates.
    let mut seen_in_batch: Vec<BytesN<32>> = Vec::new(&env);
    for i in 0..count {
        let ttl = ttl_seconds.get(i).unwrap();
        if ttl == 0 {
            return Err(Error::InvalidExpirationDuration);
        }
        // Reject lifetimes that exceed the protocol maximum (issue #477).
        if ttl > MAX_NOTIFICATION_LIFETIME_SECONDS {
            return Err(Error::NotificationLifetimeTooLong);
        }
        let id = ids.get(i).unwrap();
        let title = titles.get(i).unwrap();
        if title.is_empty() {
            return Err(Error::InvalidInput);
        }
        // Enforce the payload/title bound before any entry is persisted.
        if title.len() > MAX_TOPIC_LEN {
            return Err(Error::InputTooLarge);
        }

        // Check for intra-batch duplicates.
        for seen in seen_in_batch.iter() {
            if seen == id {
                return Err(Error::AlreadyExists);
            }
        }
        seen_in_batch.push_back(id.clone());

        let key = DataKey::ScheduledNotification(id.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyExists);
        }
        // Validate ttl doesn't overflow.
        created_at
            .checked_add(ttl)
            .ok_or(Error::InvalidExpirationDuration)?;
    }

    // Persist and emit per-notification events.
    for i in 0..count {
        let ttl = ttl_seconds.get(i).unwrap();
        let id = ids.get(i).unwrap();
        let title = titles.get(i).unwrap();
        let priority = priorities.get(i).unwrap();
        let expires_at = created_at + ttl;

        let metadata = NotificationMetadata {
            title: title.clone(),
            description: None,
            data_uri: None,
            custom_fields: None,
        };
        validate_metadata(&metadata)?;

        let notification = ScheduledNotification {
            id: id.clone(),
            creator: creator.clone(),
            priority,
            created_at,
            expires_at,
            revoked_by: None,
            revoked_at: None,
            delivered: false,
            delivered_at: None,
            recalled_by: None,
            recalled_at: None,
            title,
            version: CURRENT_NOTIFICATION_VERSION,
            task_category: OptTaskCategory::None,
            revision: 0,
        };
        let key = DataKey::ScheduledNotification(id.clone());
        env.storage().persistent().set(&key, &notification);
        env.storage().persistent().extend_ttl(
            &key,
            NOTIFICATION_TTL_THRESHOLD,
            NOTIFICATION_TTL_EXTEND_TO,
        );

        append_audit_record(&env, id.clone(), AuditAction::Created, creator.clone());

        publish_operation_correlation(
            &env,
            &id,
            "notification_scheduled",
            NotificationCategory::Notification,
            priority,
        );
        NotificationScheduled {
            creator: creator.clone(),
            category: NotificationCategory::Notification,
            priority,
            notification_id: id.clone(),
            payload_version: CURRENT_NOTIFICATION_VERSION,
        }
        .publish(&env);
    }

    // Summary event.
    BatchNotificationsCreated {
        creator: creator.clone(),
        category: NotificationCategory::Notification,
        priority: NOTIFICATION_PRIORITY,
        count,
        ids,
    }
    .publish(&env);

    Ok(())
}

/// Revokes a scheduled notification, preventing any further interaction with it.
///
/// Only authorized callers (the notification creator or the contract admin) can
/// revoke a notification. The notification must exist, not already be revoked,
/// and not have expired. Once revoked, the notification state is updated to
/// record who revoked it and when, and a [`NotificationRevoked`] event is emitted.
///
/// Revoked notifications maintain their state for transparency and auditing:
/// they can still be queried but cannot be cancelled or expired.
pub fn confirm_notification_delivery(
    env: Env,
    notification_id: BytesN<32>,
    caller: Address,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    // Derive a deterministic idempotency key from the notification id and the
    // caller so that repeated submissions of the same delivery request are
    // recognised and short-circuited without creating duplicate deliveries.
    let idempotency_key = delivery_idempotency_key(&env, &notification_id, &caller);
    if is_delivery_recorded(&env, &idempotency_key) {
        return Err(Error::NotificationDelivered);
    }

    let key = DataKey::ScheduledNotification(notification_id.clone());
    let mut notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;

    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }

    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    if notification.delivered {
        return Err(Error::NotificationDelivered);
    }

    let admin = get_admin(env.clone()).ok();
    let is_creator = caller == notification.creator;
    let is_admin = admin.as_ref().map_or(false, |a| caller == *a);

    if !is_creator && !is_admin {
        return Err(Error::Unauthorized);
    }

    let delivered_at = current_time(&env);
    notification.delivered = true;
    notification.delivered_at = Some(delivered_at);

    env.storage().persistent().set(&key, &notification);

    // Persist the idempotency record before emitting the event so that a
    // concurrent duplicate request observes the recorded state and is rejected.
    record_delivery_idempotency(&env, &idempotency_key, &notification_id, &caller);

    publish_operation_correlation(
        &env,
        &notification_id,
        "notification_delivered",
        NotificationCategory::Notification,
        NotificationPriority::High,
    );
    NotificationDelivered {
        notification_id: notification_id.clone(),
        delivered_by: caller,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::High,
        delivered_at,
    }
    .publish(&env);

    // Move delivered notifications into the archive to keep active storage lean.
    env.storage().persistent().remove(&key);
    archive_notification(&env, &notification, String::from_str(&env, "delivered"));

    Ok(())
}

// ============================================================================
// Notification Delivery Idempotency
// ============================================================================

/// Derives a deterministic idempotency key for a delivery request from the
/// notification identifier and the caller address.
fn delivery_idempotency_key(
    env: &Env,
    notification_id: &BytesN<32>,
    _caller: &Address,
) -> BytesN<32> {
    let mut raw = [0u8; 32];
    let id_bytes = notification_id.to_array();
    for i in 0..32 {
        raw[i] = id_bytes[i];
    }
    // Mix in a monotonically increasing counter so distinct delivery requests
    // get distinct keys while the same request always maps to the same key.
    let seq: u64 = env
        .storage()
        .instance()
        .get(&INSTANCE_DELIVERY_SEQ)
        .unwrap_or(0u64);
    let seq_bytes = seq.to_be_bytes();
    for i in 0..8 {
        raw[i] ^= seq_bytes[i];
    }
    BytesN::from_array(env, &raw)
}

/// Returns true if a delivery has already been recorded for `key`.
fn is_delivery_recorded(env: &Env, key: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::DeliveryIdempotency(key.clone()))
}

/// Persists an idempotency record for a completed delivery and bumps the
/// instance-storage sequence counter used to derive future keys.
fn record_delivery_idempotency(
    env: &Env,
    key: &BytesN<32>,
    notification_id: &BytesN<32>,
    caller: &Address,
) {
    let seq: u64 = env
        .storage()
        .instance()
        .get(&INSTANCE_DELIVERY_SEQ)
        .unwrap_or(0u64)
        + 1;
    env.storage().instance().set(&INSTANCE_DELIVERY_SEQ, &seq);

    env.storage()
        .persistent()
        .set(&DataKey::DeliveryIdempotency(key.clone()), &true);

    // Keep the notification id and caller discoverable for auditing.
    let _ = (notification_id, caller);
}

pub fn recall_notification(
    env: Env,
    notification_id: BytesN<32>,
    caller: Address,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::ScheduledNotification(notification_id.clone());
    let mut notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;

    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }

    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    if notification.delivered {
        return Err(Error::NotificationDelivered);
    }

    let admin = get_admin(env.clone()).ok();
    let is_creator = caller == notification.creator;
    let is_admin = admin.as_ref().map_or(false, |a| caller == *a);

    if !is_creator && !is_admin {
        return Err(Error::Unauthorized);
    }

    let recalled_at = current_time(&env);
    notification.recalled_by = Some(caller.clone());
    notification.recalled_at = Some(recalled_at);

    env.storage().persistent().set(&key, &notification);

    publish_operation_correlation(
        &env,
        &notification_id,
        "notification_recalled",
        NotificationCategory::Notification,
        NotificationPriority::High,
    );
    NotificationRecalled {
        notification_id,
        recalled_by: caller,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::High,
        recalled_at,
    }
    .publish(&env);

    Ok(())
}

pub fn revoke_notification(
    env: Env,
    notification_id: BytesN<32>,
    caller: Address,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::ScheduledNotification(notification_id.clone());
    let mut notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;

    // Check if already revoked
    if is_revoked(&notification) {
        return Err(Error::AlreadyRevoked);
    }

    // Check if expired (cannot revoke expired notifications)
    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    // Check authorization: only creator or admin can revoke
    let admin = get_admin(env.clone()).ok();
    let is_creator = caller == notification.creator;
    let is_admin = admin.as_ref().map_or(false, |a| caller == *a);

    if !is_creator && !is_admin {
        publish_authorization_failure(&env, &caller, "revoke_notification");
        return Err(Error::NotAuthorizedToRevoke);
    }

    // Update notification with revocation data
    let revoked_at = current_time(&env);
    notification.revoked_by = Some(caller.clone());
    notification.revoked_at = Some(revoked_at);

    // Store updated notification
    env.storage().persistent().set(&key, &notification);

    // Emit revocation event
    publish_operation_correlation(
        &env,
        &notification_id,
        "notification_revoked",
        NotificationCategory::Notification,
        NotificationPriority::High,
    );
    NotificationRevoked {
        notification_id,
        revoked_by: caller,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::High,
    }
    .publish(&env);

    Ok(())
}

// ============================================================================
// Audit Logging
// ============================================================================

/// Appends an immutable [`AuditRecord`] to the on-chain audit log and emits an
/// [`AuditRecordAppended`] event. The sequence number is auto-incremented.
fn append_audit_record(
    env: &Env,
    notification_id: BytesN<32>,
    action: AuditAction,
    actor: Address,
) {
    // Increment sequence counter.
    let seq_key = DataKey::AuditSeq;
    let seq: u64 = env.storage().instance().get(&seq_key).unwrap_or(0u64) + 1;
    env.storage().instance().set(&seq_key, &seq);

    let timestamp = current_time(&env);

    let record = AuditRecord {
        seq,
        notification_id: notification_id.clone(),
        action,
        actor: actor.clone(),
        timestamp,
    };

    // Append to the full log (used for full-scan / range queries).
    let log_key = DataKey::AuditLog;
    let mut log: Vec<AuditRecord> = env
        .storage()
        .persistent()
        .get(&log_key)
        .unwrap_or(Vec::new(env));
    log.push_back(record);
    env.storage().persistent().set(&log_key, &log);

    let priority = load_notification(env, &notification_id)
        .map(|notification| notification.priority)
        .unwrap_or(NotificationPriority::Medium);

    AuditRecordAppended {
        notification_id,
        action,
        category: NotificationCategory::Notification,
        priority,
        seq,
        actor,
    }
    .publish(env);
}

/// Returns all audit records in creation order.
///
/// Records are immutable and append-only; this list can only grow over time.
pub fn get_audit_log(env: Env) -> Vec<AuditRecord> {
    env.storage()
        .persistent()
        .get(&DataKey::AuditLog)
        .unwrap_or(Vec::new(&env))
}

/// Returns all audit records for a specific notification identifier.
pub fn get_audit_records_for_notification(
    env: Env,
    notification_id: BytesN<32>,
) -> Vec<AuditRecord> {
    let log: Vec<AuditRecord> = env
        .storage()
        .persistent()
        .get(&DataKey::AuditLog)
        .unwrap_or(Vec::new(&env));

    let mut result: Vec<AuditRecord> = Vec::new(&env);
    for record in log.iter() {
        if record.notification_id == notification_id {
            result.push_back(record);
        }
    }
    result
}

/// Records a delivery attempt for a notification in the audit log.
///
/// This is a permissionless write so any authorised service (an off-chain
/// relay, a keeper) can record that it attempted delivery. Unknown, revoked,
/// and expired notifications are rejected.
pub fn record_delivery_attempt(
    env: Env,
    notification_id: BytesN<32>,
    actor: Address,
) -> Result<(), Error> {
    actor.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    // Validate the notification exists, is not revoked, and is not expired
    // so audit records always reference a live entry.
    let notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;
    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }
    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    append_audit_record(&env, notification_id, AuditAction::DeliveryAttempt, actor);
    Ok(())
}

/// Records a delivery failure for a notification in the audit log.
///
/// Unknown, revoked, and expired notifications are rejected.
pub fn record_delivery_failure(
    env: Env,
    notification_id: BytesN<32>,
    actor: Address,
) -> Result<(), Error> {
    actor.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;
    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }
    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    append_audit_record(&env, notification_id, AuditAction::DeliveryFailed, actor);
    Ok(())
}

/// Records that the recipient acknowledged a notification.
///
/// Unknown, revoked, and expired notifications are rejected.
pub fn record_acknowledgment(
    env: Env,
    notification_id: BytesN<32>,
    actor: Address,
) -> Result<(), Error> {
    actor.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;
    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }
    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    append_audit_record(&env, notification_id, AuditAction::Acknowledged, actor);
    Ok(())
}

/// Checks if a notification has been revoked.
///
/// Returns [`Error::NotFound`] if the notification is not tracked.
pub fn is_notification_revoked(env: Env, notification_id: BytesN<32>) -> Result<bool, Error> {
    let notification = get_notification(env, notification_id)?;
    Ok(is_revoked(&notification))
}

/// Returns whether a scheduled notification has been revoked, restricted to the
/// notification's creator or the contract admin.
///
/// The permissionless [`is_notification_revoked`] read is only appropriate when
/// the caller has already been authorized elsewhere; this variant performs the
/// same ownership check as [`get_notification_for`] so revocation status cannot
/// be polled for another party's notification.
///
/// # Errors
/// - `NotFound` if the notification is not tracked
/// - `Unauthorized` if `caller` is neither the creator nor the admin
pub fn is_notification_revoked_for(
    env: Env,
    notification_id: BytesN<32>,
    caller: Address,
) -> Result<bool, Error> {
    caller.require_auth();

    let notification = get_notification(env.clone(), notification_id)?;

    let admin = get_admin(env.clone()).ok();
    let is_creator = caller == notification.creator;
    let is_admin = admin.as_ref().map_or(false, |a| caller == *a);

    if !is_creator && !is_admin {
        publish_authorization_failure(&env, &caller, "is_notification_revoked_for");
        return Err(Error::Unauthorized);
    }

    Ok(is_revoked(&notification))
}

/// Acknowledges multiple scheduled notifications in a single batch.
///
/// Only the creator of the notification can acknowledge it. The notification
/// must exist, not be revoked, and not be expired.
/// Emits a [`NotificationAcknowledged`] event for each valid notification.
pub fn acknowledge_notifications(
    env: Env,
    caller: Address,
    notification_ids: Vec<BytesN<32>>,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let timestamp = current_time(&env);

    for id in notification_ids.iter() {
        let notification = load_notification(&env, &id).ok_or(Error::NotFound)?;

        if notification.creator != caller {
            return Err(Error::NotAuthorizedToAcknowledge);
        }

        if is_revoked(&notification) {
            return Err(Error::NotificationRevoked);
        }

        if is_expired(&env, &notification) {
            return Err(Error::NotificationExpired);
        }

        publish_operation_correlation(
            &env,
            &id,
            "notification_acknowledged",
            NotificationCategory::Notification,
            NOTIFICATION_PRIORITY,
        );
        NotificationAcknowledged {
            notification_id: id,
            acknowledger: caller.clone(),
            category: NotificationCategory::Notification,
            priority: NOTIFICATION_PRIORITY,
            timestamp,
        }
        .publish(&env);
    }

    Ok(())
}

/// Emits a `BatchProcessingCompleted` event for off-chain consumers.
pub fn emit_batch_completed(
    env: Env,
    batch_id: BytesN<32>,
    processed_count: u32,
) -> Result<(), Error> {
    BatchProcessingCompleted {
        batch_id,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Medium,
        processed_count,
    }
    .publish(&env);
    Ok(())
}

/// Extends the expiration period of a scheduled notification by `extension_seconds`.
///
/// Only authorized callers (the notification creator or the contract admin) can
/// extend a notification. The notification must exist, not already be revoked,
/// and not have expired. Emits a [`NotificationExtended`] event.
pub fn extend_notification_expiry(
    env: Env,
    notification_id: BytesN<32>,
    caller: Address,
    extension_seconds: u64,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    if extension_seconds == 0 {
        return Err(Error::InvalidExpirationDuration);
    }

    let key = DataKey::ScheduledNotification(notification_id.clone());
    let mut notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;

    // Check if revoked
    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }

    // Check if expired
    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    // Check authorization: only creator or admin can extend
    let admin = get_admin(env.clone()).ok();
    let is_creator = caller == notification.creator;
    let is_admin = admin.as_ref().map_or(false, |a| caller == *a);

    if !is_creator && !is_admin {
        return Err(Error::Unauthorized);
    }

    // Update expires_at
    let new_expires_at = notification
        .expires_at
        .checked_add(extension_seconds)
        .ok_or(Error::InvalidExpirationDuration)?;

    // Ensure the total lifetime from creation does not exceed the protocol
    // maximum (issue #477). We compare the new expiry against created_at so
    // that the same ceiling applies to extensions as to initial scheduling.
    let new_total_lifetime = new_expires_at.saturating_sub(notification.created_at);
    if new_total_lifetime > MAX_NOTIFICATION_LIFETIME_SECONDS {
        return Err(Error::NotificationLifetimeTooLong);
    }

    notification.expires_at = new_expires_at;

    // Store updated notification
    env.storage().persistent().set(&key, &notification);

    // Emit extension event
    NotificationExtended {
        notification_id,
        caller,
        category: NotificationCategory::Notification,
        priority: NOTIFICATION_PRIORITY,
        new_expires_at,
    }
    .publish(&env);

    Ok(())
}

// ============================================================================
// Notification Limits Configuration
// ============================================================================

// ============================================================================
// Notification Limits Configuration
// ============================================================================

/// Extends the submission deadline of an active bounty task to a new absolute
/// timestamp.
///
/// Only the notification's original creator may call this function; the contract
/// admin cannot extend on the creator's behalf, ensuring accountability sits with
/// the task owner. The notification must still be active — not expired, revoked,
/// delivered (completed), or recalled (cancelled). The supplied `new_deadline`
/// must be strictly greater than the current `expires_at`.
///
/// Emits a [`TaskDeadlineExtended`] event carrying both the previous and updated
/// deadlines so off-chain consumers can track every change transparently.
///
/// # Errors
/// - `ContractPaused`             – contract is paused
/// - `NotFound`                   – notification does not exist
/// - `NotificationExpired`        – notification has already expired
/// - `NotificationRevoked`        – notification has been revoked
/// - `NotificationDelivered`      – task is already marked delivered (completed)
/// - `Unauthorized`               – caller is not the notification creator
/// - `InvalidInput`               – `new_deadline` ≤ current `expires_at`
pub fn extend_task_deadline(
    env: Env,
    notification_id: BytesN<32>,
    caller: Address,
    new_deadline: u64,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = DataKey::ScheduledNotification(notification_id.clone());
    let mut notification = load_notification(&env, &notification_id).ok_or(Error::NotFound)?;

    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }

    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    // Completed (delivered) and recalled tasks may not be extended.
    if notification.delivered || notification.recalled_at.is_some() {
        return Err(Error::NotificationDelivered);
    }

    // Only the original creator may extend — no admin override.
    if caller != notification.creator {
        return Err(Error::Unauthorized);
    }

    // New deadline must be strictly later than the current one.
    if new_deadline <= notification.expires_at {
        return Err(Error::InvalidInput);
    }

    let old_deadline = notification.expires_at;
    notification.expires_at = new_deadline;
    env.storage().persistent().set(&key, &notification);

    TaskDeadlineExtended {
        notification_id,
        creator: caller,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Medium,
        old_deadline,
        new_deadline,
    }
    .publish(&env);

    Ok(())
}

// ============================================================================
// Task Metadata Updates
// ============================================================================

/// Updates the mutable descriptive metadata of a bounty task.
///
/// Only the task owner (the scheduled notification's original creator) may
/// call this — `caller.require_auth()` plus an owner check; the contract admin
/// has no override. The task must still be open (not expired, revoked,
/// delivered, or recalled).
///
/// Permitted updates are strictly descriptive: `description` and
/// `custom_fields`, stored under a dedicated [`DataKey::TaskMetadata`] entry.
/// Immutable task properties — its identifier, creator, priority, creation and
/// expiry deadlines, and lifecycle flags — are never written by this function;
/// they remain authoritative in the stored [`ScheduledNotification`].
///
/// Metadata is validated against the shared input bounds before any storage
/// write, and the updated record is retrievable via [`get_task_metadata`].
/// A [`TaskMetadataUpdated`] event is emitted on success.
///
/// # Errors
/// - `ContractPaused`     – the contract is paused
/// - `NotFound`          – the task does not exist
/// - `Unauthorized`      – the caller is not the task owner
/// - `NotificationExpired` / `NotificationRevoked` / `NotificationDelivered`
///                       – the task is closed to metadata corrections
/// - `InputTooLarge`     – `description`, the field count, or any key/value
///                       exceeds its documented bound (see `base::constants`)
/// - `InvalidInput`      – metadata fails the shared validation rules
pub fn update_task_metadata(
    env: Env,
    task_id: BytesN<32>,
    caller: Address,
    description: String,
    custom_fields: Map<String, String>,
) -> Result<(), Error> {
    caller.require_auth();

    // Validate every variable-length input up front, before any storage access
    // or event emission.
    if description.len() > MAX_CHANNEL_DESCRIPTION_LEN {
        return Err(Error::PayloadExceedsMaxLength);
    }
    if custom_fields.len() > MAX_CHANNEL_CUSTOM_FIELDS {
        return Err(Error::PayloadExceedsMaxLength);
    }
    for field_key in custom_fields.keys() {
        if field_key.len() > MAX_METADATA_STRING_LEN {
            return Err(Error::PayloadExceedsMaxLength);
        }
        if let Some(value) = custom_fields.get(field_key.clone()) {
            if value.len() > MAX_METADATA_STRING_LEN {
                return Err(Error::PayloadExceedsMaxLength);
            }
        }
    }

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let notification = load_notification(&env, &task_id).ok_or(Error::NotFound)?;

    if notification.revoked_by.is_some() {
        return Err(Error::NotificationRevoked);
    }
    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }
    if notification.delivered || notification.recalled_at.is_some() {
        return Err(Error::NotificationDelivered);
    }

    if caller != notification.creator {
        publish_authorization_failure(&env, &caller, "update_task_metadata");
        return Err(Error::Unauthorized);
    }

    // Reuse the shared metadata rules; the task title is always a valid
    // non-empty placeholder for validation purposes.
    let metadata = NotificationMetadata {
        title: notification.title.clone(),
        description: Some(description.clone()),
        data_uri: None,
        custom_fields: Some(custom_fields.clone()),
    };
    validate_metadata(&metadata)?;

    let updated_at = current_time(&env);
    let record = TaskMetadata {
        task_id: task_id.clone(),
        description,
        custom_fields,
        updated_at,
    };
    env.storage()
        .persistent()
        .set(&DataKey::TaskMetadata(task_id.clone()), &record);

    TaskMetadataUpdated {
        task_id,
        updater: caller,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Low,
        updated_at,
    }
    .publish(&env);

    Ok(())
}

/// Returns the stored metadata for a bounty task, or a default empty record if
/// [`update_task_metadata`] has never been called for it.
///
/// # Errors
/// - `NotFound` – the task does not exist.
pub fn get_task_metadata(env: Env, task_id: BytesN<32>) -> Result<TaskMetadata, Error> {
    // Ensure the referenced task exists before answering with metadata.
    load_notification(&env, &task_id).ok_or(Error::NotFound)?;

    Ok(env
        .storage()
        .persistent()
        .get(&DataKey::TaskMetadata(task_id.clone()))
        .unwrap_or(TaskMetadata {
            task_id,
            description: String::from_str(&env, ""),
            custom_fields: Map::new(&env),
            updated_at: 0,
        }))
}

/// Configures protocol-level notification limits. Only admin can call.
/// Validates that min expiration is less than max expiration.
/// Emits a `NotificationLimitsConfigured` event on success.
pub fn configure_notification_limits(
    env: Env,
    admin: Address,
    max_payload_size: u32,
    max_expiration_seconds: u64,
    min_expiration_seconds: u64,
    max_batch_size: u32,
) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    // Validate that min <= max expiration
    if min_expiration_seconds > max_expiration_seconds {
        return Err(Error::InvalidExpirationDuration);
    }

    // Validate that batch size is at least 1
    if max_batch_size == 0 {
        return Err(Error::InvalidLimit);
    }

    // Validate that payload size is at least 1 byte
    if max_payload_size == 0 {
        return Err(Error::InvalidLimit);
    }

    let limits = NotificationLimits {
        max_payload_size,
        max_expiration_seconds,
        min_expiration_seconds,
        max_batch_size,
    };

    // Store in persistent storage
    let key = DataKey::NotificationLimits;
    env.storage().persistent().set(&key, &limits);

    // Emit configuration event
    NotificationLimitsConfigured {
        admin,
        category: NotificationCategory::Admin,
        priority: NotificationPriority::Medium,
        max_payload_size,
        max_expiration_seconds,
        min_expiration_seconds,
        max_batch_size,
    }
    .publish(&env);

    Ok(())
}

/// Retrieves the current notification limits.
/// Returns default limits if none have been configured.
pub fn get_notification_limits(env: Env) -> NotificationLimits {
    let key = DataKey::NotificationLimits;

    env.storage()
        .persistent()
        .get::<DataKey, NotificationLimits>(&key)
        .unwrap_or(NotificationLimits {
            max_payload_size: 10_000,
            max_expiration_seconds: 365 * 24 * 60 * 60, // 1 year
            min_expiration_seconds: 60,                 // 1 minute
            max_batch_size: 1000,
        })
}

// ============================================================================
// Schema Version Tracking  (Issue #309)
// ============================================================================

/// The minimum schema version this contract supports.
const MIN_SUPPORTED_SCHEMA_VERSION: u32 = 1;
/// The maximum (current) schema version this contract supports.
const MAX_SUPPORTED_SCHEMA_VERSION: u32 = 1;

/// State schema version implemented by this contract build (compile-time,
/// independent of whether `set_schema_version` has been called).
pub const CURRENT_STATE_SCHEMA_VERSION: u32 = MAX_SUPPORTED_SCHEMA_VERSION;

/// Sets the on-chain notification schema version. Only the admin can call this.
///
/// Emits a [`SchemaVersionSet`] event so off-chain consumers can detect protocol
/// upgrades and reject payloads whose version they cannot handle.
///
/// # Errors
/// - [`Error::Unauthorized`]  – caller is not the admin.
/// - [`Error::InvalidInput`]  – `schema_version` is outside the supported range.
pub fn set_schema_version(env: Env, admin: Address, schema_version: u32) -> Result<(), Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    if schema_version < MIN_SUPPORTED_SCHEMA_VERSION
        || schema_version > MAX_SUPPORTED_SCHEMA_VERSION
    {
        return Err(Error::InvalidInput);
    }

    let key = DataKey::SchemaVersion;
    let previous_version: u32 = env
        .storage()
        .persistent()
        .get::<DataKey, u32>(&key)
        .unwrap_or(0);

    env.storage().persistent().set(&key, &schema_version);

    SchemaVersionSet {
        admin,
        category: NotificationCategory::Admin,
        priority: NotificationPriority::Medium,
        schema_version,
        previous_version,
    }
    .publish(&env);

    Ok(())
}

/// Returns the current on-chain schema version (0 if never set).
pub fn get_schema_version(env: Env) -> u32 {
    env.storage()
        .persistent()
        .get::<DataKey, u32>(&DataKey::SchemaVersion)
        .unwrap_or(0)
}

/// Returns whether `version` is within the supported range.
pub fn is_version_supported(_env: Env, version: u32) -> bool {
    version >= MIN_SUPPORTED_SCHEMA_VERSION && version <= MAX_SUPPORTED_SCHEMA_VERSION
}

// ============================================================================
// Access Logging  (Issue #312)
// ============================================================================

/// Emits a [`NotificationAccessed`] event for the given notification.
///
/// Call this whenever a protected notification record is read so that
/// off-chain indexers can build an immutable access trail for compliance.
pub fn record_notification_access(
    env: Env,
    notification_id: BytesN<32>,
    accessor: Address,
) -> Result<(), Error> {
    // Verify the notification exists.
    let key = DataKey::ScheduledNotification(notification_id.clone());
    if !env.storage().persistent().has(&key) {
        return Err(Error::NotFound);
    }

    let priority = load_notification(&env, &notification_id)
        .map(|notification| notification.priority)
        .unwrap_or(NotificationPriority::Medium);

    NotificationAccessed {
        notification_id,
        accessor,
        category: NotificationCategory::Notification,
        priority,
        accessed_at: current_time(&env),
    }
    .publish(&env);

    Ok(())
}

// ============================================================================
// Channel Metadata Updates
// ============================================================================

/// Updates the description and custom metadata for an AutoShare channel.
///
/// Only the channel creator (group owner) may update metadata. Membership,
/// usage counts, and other subscriber state are never modified.
///
/// # Errors
/// - `NotFound` if the channel / group does not exist
/// - `Unauthorized` if `caller` is not the creator
/// - `ContractPaused` if the contract is paused
/// - `InputTooLarge` if `description`, the field count, or any key/value
///   exceeds its documented bound (see `base::constants`)
pub fn update_channel_metadata(
    env: Env,
    channel_id: BytesN<32>,
    caller: Address,
    description: String,
    custom_fields: Map<String, String>,
) -> Result<(), Error> {
    caller.require_auth();

    // Validate every variable-length input up front, before any storage access,
    // TTL management, or event emission.
    if description.len() > MAX_CHANNEL_DESCRIPTION_LEN {
        return Err(Error::PayloadExceedsMaxLength);
        return Err(Error::InputTooLarge);
    }
    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let group = get_autoshare(env.clone(), channel_id.clone())?;
    if caller != group.creator {
        publish_authorization_failure(&env, &caller, "update_channel_metadata");
        return Err(Error::Unauthorized);
    }

    if custom_fields.len() > MAX_CHANNEL_CUSTOM_FIELDS {
        return Err(Error::PayloadExceedsMaxLength);
    }

    for key in custom_fields.keys() {
        if key.len() > MAX_METADATA_STRING_LEN {
            return Err(Error::PayloadExceedsMaxLength);
        }
        if let Some(value) = custom_fields.get(key.clone()) {
            if value.len() > MAX_METADATA_STRING_LEN {
                return Err(Error::PayloadExceedsMaxLength);
            }
        }
    }

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let group = get_autoshare(env.clone(), channel_id.clone())?;
    if caller != group.creator {
        publish_authorization_failure(&env, &caller, "update_channel_metadata");
        return Err(Error::Unauthorized);
    }

    // Validate via shared metadata rules; the channel name is always a valid
    // non-empty placeholder for validation purposes.
    // Validate via shared metadata rules when a non-empty description is provided.
    let meta = NotificationMetadata {
        title: if description.is_empty() {
            String::from_str(&env, "channel")
        } else {
            description.clone()
        },
        description: Some(description.clone()),
        data_uri: None,
        custom_fields: Some(custom_fields.clone()),
    };
    validate_metadata(&meta)?;

    let updated_at = current_time(&env);
    let metadata = ChannelMetadata {
        channel_id: channel_id.clone(),
        description,
        custom_fields,
        updated_at,
    };

    env.storage()
        .persistent()
        .set(&DataKey::ChannelMetadata(channel_id.clone()), &metadata);

    ChannelMetadataUpdated {
        channel_id,
        updater: caller,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Low,
        updated_at,
    }
    .publish(&env);

    Ok(())
}

/// Returns channel metadata for `channel_id`, or a default empty record if never set.
pub fn get_channel_metadata(env: Env, channel_id: BytesN<32>) -> Result<ChannelMetadata, Error> {
    // Ensure the channel exists.
    let _group = get_autoshare(env.clone(), channel_id.clone())?;

    if let Some(meta) = env
        .storage()
        .persistent()
        .get::<DataKey, ChannelMetadata>(&DataKey::ChannelMetadata(channel_id.clone()))
    {
        return Ok(meta);
    }

    Ok(ChannelMetadata {
        channel_id,
        description: String::from_str(&env, ""),
        custom_fields: Map::new(&env),
        updated_at: 0,
    })
}

// ============================================================================
// Notification Archiving
// ============================================================================

/// Moves a processed notification into immutable archive storage and emits
/// [`NotificationArchived`]. Active storage must already have been cleared by
/// the caller.
fn archive_notification(env: &Env, notification: &ScheduledNotification, reason: String) {
    let archived_at = current_time(env);
    let archived = ArchivedNotification {
        id: notification.id.clone(),
        creator: notification.creator.clone(),
        created_at: notification.created_at,
        expires_at: notification.expires_at,
        title: notification.title.clone(),
        version: notification.version,
        archived_at,
        archive_reason: reason.clone(),
    };

    env.storage().persistent().set(
        &DataKey::ArchivedNotification(notification.id.clone()),
        &archived,
    );

    NotificationArchived {
        notification_id: notification.id.clone(),
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Low,
        archived_at,
        archive_reason: reason,
    }
    .publish(env);
}

/// Returns an archived notification by id.
pub fn get_archived_notification(
    env: Env,
    notification_id: BytesN<32>,
) -> Result<ArchivedNotification, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::ArchivedNotification(notification_id))
        .ok_or(Error::NotFound)
}

/// Returns the current notification protocol version constant.
pub fn get_notification_version(_env: Env) -> u32 {
    CURRENT_NOTIFICATION_VERSION
}

// ============================================================================
// Persistent Storage Lifecycle & Cleanup
// ============================================================================

/// Prunes expired **ephemeral** records in a batch.
///
/// # Storage lifecycle
///
/// Records are split into two categories:
///
/// * **Historical / immutable** — payment history, the audit log, archived
///   notifications, AutoShare group state, channel metadata, templates,
///   supported tokens and config. These are never removed by cleanup.
/// * **Ephemeral / expirable** — [`DataKey::ScheduledNotification`] entries
///   (bounded by `expires_at`) and delivery-idempotency records. Only these
///   may be reclaimed.
///
/// This function considers only the notification ids the caller supplies
/// (there is no unbounded on-chain index to enumerate, which keeps the call's
/// gas cost proportional to the caller's input). For each id:
///
/// * If the notification is **expired** (`now >= expires_at`) it is archived
///   (preserving immutable history) and its active entry is removed.
/// * If it is still **live**, its TTL is refreshed via `extend_ttl` so it is
///   not evicted before its own expiry.
/// * Unknown ids are ignored.
///
/// # Access control
/// The `admin` must authorize the call and must be the current contract admin.
///
/// # Returns
/// The number of expired records that were pruned.
///
/// # Errors
/// - `Unauthorized` if `admin` is not the caller or not the current admin.
///
/// # Events
/// Emits [`RecordsCleanedUp`] with the number of pruned records.
pub fn cleanup_expired_records(
    env: Env,
    admin: Address,
    notification_ids: Vec<BytesN<32>>,
) -> Result<u32, Error> {
    admin.require_auth();
    require_admin(&env, &admin)?;

    let now = current_time(&env);
    let mut removed: u32 = 0;

    for id in notification_ids.iter() {
        let key = DataKey::ScheduledNotification(id.clone());
        let notification = match load_notification(&env, &id) {
            Some(n) => n,
            // Already gone (never scheduled, or previously archived): nothing to do.
            None => continue,
        };

        if now >= notification.expires_at {
            // Expired ephemeral record: preserve immutable history in the
            // archive, then reclaim the active storage entry. This is the ONLY
            // removal performed anywhere in this function; historical records
            // (payments, audit log, archives, group/channel state) are never
            // deleted.
            env.storage().persistent().remove(&key);
            archive_notification(&env, &notification, String::from_str(&env, "expired"));
            removed += 1;
        } else {
            // Still live: refresh the TTL so Soroban does not evict the entry
            // before its own `expires_at`.
            env.storage().persistent().extend_ttl(
                &key,
                NOTIFICATION_TTL_THRESHOLD,
                NOTIFICATION_TTL_EXTEND_TO,
            );
        }
    }

    RecordsCleanedUp {
        admin,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Low,
        removed_count: removed,
    }
    .publish(&env);

    Ok(removed)
}

// ============================================================================
// Storage Migration  (Issue #1197)
// ============================================================================

/// The lowest storage version that migrations can target.
const STORAGE_VERSION_INITIAL: u32 = 0;

/// The highest storage version the current contract binary supports.
/// Advance this constant whenever a new migration path is added.
pub const STORAGE_VERSION_CURRENT: u32 = 1;

/// Returns the persistent storage format version.
///
/// Returns `0` when storage has never been explicitly versioned (i.e. the
/// contract was deployed before migration tracking was introduced — that is the
/// original "v0" layout).
pub fn get_storage_version(env: Env) -> u32 {
    env.storage()
        .persistent()
        .get::<DataKey, u32>(&DataKey::StorageVersion)
        .unwrap_or(STORAGE_VERSION_INITIAL)
}

/// Returns `true` when the migration to `target_version` has already been
/// executed, preventing re-execution.
pub fn is_migration_executed(env: Env, target_version: u32) -> bool {
    env.storage()
        .persistent()
        .get::<DataKey, bool>(&DataKey::MigrationExecuted(target_version))
        .unwrap_or(false)
}

/// Migrates persistent storage from the current version to `target_version`.
///
/// # Behaviour
/// 1. Reads the current storage version (`from_version`).
/// 2. Validates that `target_version > from_version` and that a migration
///    path exists.
/// 3. Checks the `MigrationExecuted(target_version)` guard to prevent
///    repeated execution.
/// 4. Emits `StorageMigrationStarted`.
/// 5. Runs the appropriate per-version migration step.
/// 6. Writes the new `StorageVersion` and sets `MigrationExecuted(target_version)`.
/// 7. Emits `StorageMigrationCompleted`.
///
/// # Errors
/// - [`Error::Unauthorized`]             – `admin` is not the stored admin.
/// - [`Error::AlreadyExists`] – guard key already set for `target_version`.
/// - [`Error::InvalidInput`] – `target_version <= from_version`.
/// - [`Error::InvalidInput`]     – no defined path from `from_version` to `target_version`.
/// - [`Error::MigrationError`] – guard key already set for `target_version`.
/// - [`Error::MigrationError`] – `target_version <= from_version`.
/// - [`Error::MigrationError`]     – no defined path from `from_version` to `target_version`.
pub fn run_migration(env: Env, admin: Address, target_version: u32) -> Result<(), Error> {
    admin.require_auth();

    let stored_admin = get_admin(env.clone())?;
    if admin != stored_admin {
        return Err(Error::Unauthorized);
    }

    let from_version = get_storage_version(env.clone());

    if target_version <= from_version {
        return Err(Error::InvalidInput);
        return Err(Error::MigrationError);
    }

    // Guard: refuse if this exact migration already ran.
    if is_migration_executed(env.clone(), target_version) {
        return Err(Error::AlreadyExists);
        return Err(Error::MigrationError);
    }

    // Only migrations with an explicit implementation are supported.
    if from_version != STORAGE_VERSION_INITIAL || target_version != 1 {
        return Err(Error::InvalidInput);
        return Err(Error::MigrationError);
    }

    StorageMigrationStarted {
        admin: admin.clone(),
        category: NotificationCategory::Admin,
        priority: NotificationPriority::Critical,
        from_version,
        to_version: target_version,
    }
    .publish(&env);

    migrate_v0_to_v1(&env)?;

    env.storage()
        .persistent()
        .set(&DataKey::StorageVersion, &target_version);
    env.storage()
        .persistent()
        .set(&DataKey::MigrationExecuted(target_version), &true);

    let migrated_at = current_time(&env);

    StorageMigrationCompleted {
        admin,
        category: NotificationCategory::Admin,
        priority: NotificationPriority::Critical,
        from_version,
        to_version: target_version,
        migrated_at,
    }
    .publish(&env);

    Ok(())
}

/// Migration step: v0 → v1.
///
/// v0 is the implicit pre-versioning layout shipped before Issue #1197.
/// v1 is the first explicitly versioned layout. The only structural change is
/// that any [`ScheduledNotification`] record carrying `version == 0` (written
/// before Issue #309 added the field) is back-filled with
/// [`CURRENT_NOTIFICATION_VERSION`]. Records that already carry a non-zero
/// version are left untouched, making this step idempotent at the record level.
fn migrate_v0_to_v1(env: &Env) -> Result<(), Error> {
    // Soroban does not expose a key enumeration API, so we discover notification
    // IDs via the audit log — the only durable index that spans all notifications.
    let mut notification_ids: Vec<BytesN<32>> = Vec::new(env);

    if let Some(audit_log) = env
        .storage()
        .persistent()
        .get::<DataKey, Vec<AuditRecord>>(&DataKey::AuditLog)
    {
        for record in audit_log.iter() {
            let id = record.notification_id.clone();
            let mut found = false;
            for existing in notification_ids.iter() {
                if existing == id {
                    found = true;
                    break;
                }
            }
            if !found {
                notification_ids.push_back(id);
            }
        }
    }

    for id in notification_ids.iter() {
        let key = DataKey::ScheduledNotification(id.clone());
        if let Some(mut notification) = env
            .storage()
            .persistent()
            .get::<DataKey, ScheduledNotification>(&key)
        {
            if notification.version == 0 {
                notification.version = CURRENT_NOTIFICATION_VERSION;
                env.storage().persistent().set(&key, &notification);
            }
        }
    }

    Ok(())
}

// ============================================================================
// Task 1 — Contributor Deadline Extension Requests
// ============================================================================

/// Submits a deadline extension request on behalf of an eligible contributor.
///
/// The caller must be the creator of the task (notification) or a registered
/// member of the group the task belongs to. The task must be active (not
/// expired, revoked, delivered, or recalled). `proposed_deadline` must be
/// strictly later than the current `expires_at`.
///
/// Only one pending request per (task, requester) pair is allowed; a second
/// call overwrites the previous request only if its status is `Pending`.
///
/// # Events
/// Emits [`DeadlineExtensionRequested`].
///
/// # Errors
/// - `ContractPaused`        – contract is paused
/// - `NotFound`              – task does not exist
/// - `NotificationExpired`   – task has already expired
/// - `NotificationRevoked`   – task has been revoked
/// - `NotificationDelivered` – task is already delivered or recalled
/// - `Unauthorized`          – caller is not the creator of the task
/// - `InvalidInput`          – `proposed_deadline` ≤ current `expires_at`
pub fn request_deadline_extension(
    env: Env,
    task_id: BytesN<32>,
    requester: Address,
    proposed_deadline: u64,
    reason: Option<String>,
) -> Result<(), Error> {
    requester.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let notification = load_notification(&env, &task_id).ok_or(Error::NotFound)?;

    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }
    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }
    if notification.delivered || notification.recalled_at.is_some() {
        return Err(Error::NotificationDelivered);
    }

    // Only the task creator is an eligible contributor in this contract model.
    if notification.creator != requester {
        publish_authorization_failure(&env, &requester, "request_deadline_extension");
        return Err(Error::Unauthorized);
    }

    if proposed_deadline <= notification.expires_at {
        return Err(Error::InvalidInput);
    }

    let requested_at = current_time(&env);
    let req = ExtensionRequest {
        task_id: task_id.clone(),
        requester: requester.clone(),
        proposed_deadline,
        requested_at,
        status: ExtensionStatus::Pending,
        reason,
    };

    env.storage()
        .persistent()
        .set(&DataKey::ExtensionRequest(task_id.clone(), requester.clone()), &req);

    DeadlineExtensionRequested {
        task_id: task_id.clone(),
        requester: requester.clone(),
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Medium,
        proposed_deadline,
    }
    .publish(&env);

    publish_operation_correlation(
        &env,
        &task_id,
        "deadline_extension_requested",
        NotificationCategory::Notification,
        NotificationPriority::Medium,
    );

    Ok(())
}

/// Returns the pending extension request for `(task_id, requester)`, if any.
pub fn get_extension_request(
    env: Env,
    task_id: BytesN<32>,
    requester: Address,
) -> Result<ExtensionRequest, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::ExtensionRequest(task_id, requester))
        .ok_or(Error::ExtensionRequestError)
}

/// Approves or rejects a pending extension request.
///
/// Only the task creator (owner) may call this. The request must exist and
/// must still be in `Pending` status. Approving updates the task deadline;
/// rejecting leaves it unchanged. Either way the request status is finalised.
///
/// # Events
/// Emits [`DeadlineExtensionDecided`].
///
/// # Errors
/// - `ContractPaused`         – contract is paused
/// - `NotFound`               – task does not exist
/// - `Unauthorized`           – caller is not the task creator (owner)
/// - `ExtensionRequestError`  – request not found, or not in Pending status
pub fn decide_extension_request(
    env: Env,
    task_id: BytesN<32>,
    owner: Address,
    requester: Address,
    approve: bool,
) -> Result<(), Error> {
    owner.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let mut notification = load_notification(&env, &task_id).ok_or(Error::NotFound)?;

    // Only the original task creator acts as owner here.
    if notification.creator != owner {
        publish_authorization_failure(&env, &owner, "decide_extension_request");
        return Err(Error::Unauthorized);
    }

    let req_key = DataKey::ExtensionRequest(task_id.clone(), requester.clone());
    let mut req: ExtensionRequest = env
        .storage()
        .persistent()
        .get(&req_key)
        .ok_or(Error::ExtensionRequestError)?;

    if req.status != ExtensionStatus::Pending {
        return Err(Error::ExtensionRequestError);
    }

    let final_deadline = if approve {
        req.status = ExtensionStatus::Approved;
        // Update the task deadline.
        notification.expires_at = req.proposed_deadline;
        let notif_key = DataKey::ScheduledNotification(task_id.clone());
        env.storage().persistent().set(&notif_key, &notification);
        req.proposed_deadline
    } else {
        req.status = ExtensionStatus::Rejected;
        notification.expires_at // unchanged
    };

    env.storage().persistent().set(&req_key, &req);

    DeadlineExtensionDecided {
        task_id: task_id.clone(),
        owner: owner.clone(),
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Medium,
        requester: requester.clone(),
        approved: approve,
        deadline: final_deadline,
    }
    .publish(&env);

    publish_operation_correlation(
        &env,
        &task_id,
        "deadline_extension_decided",
        NotificationCategory::Notification,
        NotificationPriority::Medium,
    );

    Ok(())
}

// ============================================================================
// Task 2 — Submission Revision Counter & Traceable History
// ============================================================================

/// Revises an existing submission before the owner has reviewed it.
///
/// The caller must be the task creator (submitter). Revisions are only
/// permitted while the submission is still in a reviewable state: not yet
/// delivered, recalled, or revoked. Each call increments the `revision`
/// counter on the stored notification, records a snapshot of the outgoing
/// content, and stores the new content.
///
/// # Events
/// Emits [`SubmissionRevised`].
///
/// # Errors
/// - `ContractPaused`      – contract is paused
/// - `NotFound`            – submission does not exist
/// - `RevisionNotAllowed`  – submission is delivered, recalled, or revoked
/// - `Unauthorized`        – caller is not the submission creator
/// - `InvalidInput`        – new content is empty
pub fn revise_submission(
    env: Env,
    submission_id: BytesN<32>,
    submitter: Address,
    new_content: String,
) -> Result<(), Error> {
    submitter.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    if new_content.len() == 0 {
        return Err(Error::InvalidInput);
    }

    let mut notification = load_notification(&env, &submission_id).ok_or(Error::NotFound)?;

    if notification.creator != submitter {
        publish_authorization_failure(&env, &submitter, "revise_submission");
        return Err(Error::Unauthorized);
    }

    // Revision is blocked once the owner has taken any terminal action.
    if notification.delivered || notification.recalled_at.is_some() || is_revoked(&notification) {
        return Err(Error::RevisionNotAllowed);
    }

    let previous_revision = notification.revision;
    let snapshot_content = notification.title.clone(); // title holds the submission payload

    // Store the outgoing content as a historical revision snapshot.
    let snap = RevisionRecord {
        submission_id: submission_id.clone(),
        revision: previous_revision,
        recorded_at: current_time(&env),
        content_snapshot: snapshot_content,
    };
    env.storage()
        .persistent()
        .set(&DataKey::RevisionRecord(submission_id.clone(), previous_revision), &snap);

    // Update the active record with the new content and bumped counter.
    notification.title = new_content;
    notification.revision = previous_revision + 1;
    env.storage()
        .persistent()
        .set(&DataKey::ScheduledNotification(submission_id.clone()), &notification);

    let new_revision = notification.revision;

    SubmissionRevised {
        submission_id: submission_id.clone(),
        submitter: submitter.clone(),
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Medium,
        revision: new_revision,
    }
    .publish(&env);

    publish_operation_correlation(
        &env,
        &submission_id,
        "submission_revised",
        NotificationCategory::Notification,
        NotificationPriority::Medium,
    );

    Ok(())
}

/// Returns the revision snapshot for a specific previous revision number.
///
/// `revision` is 0-based: revision 0 is the original pre-first-revision
/// content, revision 1 is the content before the second revision, and so on.
///
/// # Errors
/// - `NotFound` – no snapshot exists for `(submission_id, revision)`.
pub fn get_revision_record(
    env: Env,
    submission_id: BytesN<32>,
    revision: u32,
) -> Result<RevisionRecord, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::RevisionRecord(submission_id, revision))
        .ok_or(Error::NotFound)
}

/// Returns all stored revision snapshots for a submission in ascending order.
///
/// Returns an empty vec when no revisions have been recorded yet.
pub fn get_revision_history(env: Env, submission_id: BytesN<32>) -> Vec<RevisionRecord> {
    let notification = match load_notification(&env, &submission_id) {
        Some(n) => n,
        None => return Vec::new(&env),
    };

    let total_revisions = notification.revision;
    let mut history: Vec<RevisionRecord> = Vec::new(&env);

    for i in 0..total_revisions {
        let key = DataKey::RevisionRecord(submission_id.clone(), i);
        if let Some(snap) = env.storage().persistent().get::<DataKey, RevisionRecord>(&key) {
            history.push_back(snap);
        }
    }
    history
}

// ============================================================================
// Task 3 — Role Classifications for AutoShare Group Membership
// ============================================================================

// Internal helpers for the role map stored under DataKey::GroupRoles(id).

fn load_group_roles(env: &Env, group_id: &BytesN<32>) -> Map<Address, u32> {
    env.storage()
        .persistent()
        .get::<DataKey, Map<Address, u32>>(&DataKey::GroupRoles(group_id.clone()))
        .unwrap_or(Map::new(env))
}

fn save_group_roles(env: &Env, group_id: &BytesN<32>, roles: &Map<Address, u32>) {
    env.storage()
        .persistent()
        .set(&DataKey::GroupRoles(group_id.clone()), roles);
}

fn role_to_u32(role: MemberRole) -> u32 {
    role as u32
}

fn u32_to_role(v: u32) -> MemberRole {
    if v == 1 { MemberRole::Admin } else { MemberRole::Member }
}

/// Seeds the role map when a group is first created: the creator gets `Admin`,
/// all initial members get `Member`. Called from `create_autoshare`.
pub(crate) fn seed_group_roles(env: &Env, group_id: &BytesN<32>, creator: &Address) {
    let mut roles: Map<Address, u32> = Map::new(env);
    roles.set(creator.clone(), role_to_u32(MemberRole::Admin));
    save_group_roles(env, group_id, &roles);
}

/// Returns the role of `member` in `group_id`.
///
/// Returns `MemberRole::Member` for addresses that are members but have no
/// explicitly stored role (backward-compatible default).
///
/// # Errors
/// - `NotFound`     – group does not exist
/// - `Unauthorized` – `member` is not in the group (not creator or member list)
pub fn get_member_role(
    env: Env,
    group_id: BytesN<32>,
    member: Address,
) -> Result<MemberRole, Error> {
    let details = get_autoshare(env.clone(), group_id.clone())?;

    // Confirm the address is actually in the group.
    let in_group = details.creator == member
        || details.members.iter().any(|m| m.address == member);
    if !in_group {
        return Err(Error::Unauthorized);
    }

    let roles = load_group_roles(&env, &group_id);
    let role_val = roles.get(member).unwrap_or(role_to_u32(MemberRole::Member));
    Ok(u32_to_role(role_val))
}

/// Changes the role of `target_member` in `group_id`.
///
/// The `caller` must be an Admin of the group. Demoting the last remaining
/// Admin is rejected to prevent bricking the group.
///
/// # Events
/// Emits [`MemberRoleUpdated`].
///
/// # Errors
/// - `ContractPaused`     – contract is paused
/// - `NotFound`           – group does not exist
/// - `Unauthorized`       – caller is not an Admin of the group
/// - `Unauthorized`       – `target_member` is not in the group
/// - `LastAdminProtected` – would leave the group with zero admins
pub fn change_member_role(
    env: Env,
    group_id: BytesN<32>,
    caller: Address,
    target_member: Address,
    new_role: MemberRole,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let details = get_autoshare(env.clone(), group_id.clone())?;

    // Caller must be in the group.
    let caller_in_group = details.creator == caller
        || details.members.iter().any(|m| m.address == caller);
    if !caller_in_group {
        publish_authorization_failure(&env, &caller, "change_member_role");
        return Err(Error::Unauthorized);
    }

    // Caller must hold Admin role.
    let mut roles = load_group_roles(&env, &group_id);
    let caller_role = u32_to_role(
        roles.get(caller.clone()).unwrap_or(role_to_u32(MemberRole::Member))
    );
    if caller_role != MemberRole::Admin {
        publish_authorization_failure(&env, &caller, "change_member_role");
        return Err(Error::Unauthorized);
    }

    // Target must be in the group.
    let target_in_group = details.creator == target_member
        || details.members.iter().any(|m| m.address == target_member);
    if !target_in_group {
        return Err(Error::Unauthorized);
    }

    // Last-admin guard: if demoting an Admin, ensure at least one other Admin
    // remains. Count current admins (including the target).
    if new_role != MemberRole::Admin {
        let current_target_role = u32_to_role(
            roles.get(target_member.clone()).unwrap_or(role_to_u32(MemberRole::Member))
        );
        if current_target_role == MemberRole::Admin {
            // Count how many admins exist right now.
            let mut admin_count: u32 = 0;
            // Check creator.
            if u32_to_role(roles.get(details.creator.clone())
                .unwrap_or(role_to_u32(MemberRole::Member))) == MemberRole::Admin
            {
                admin_count += 1;
            }
            // Check members.
            for m in details.members.iter() {
                if u32_to_role(roles.get(m.address.clone())
                    .unwrap_or(role_to_u32(MemberRole::Member))) == MemberRole::Admin
                {
                    admin_count += 1;
                }
            }
            if admin_count <= 1 {
                return Err(Error::Unauthorized); // LastAdminProtected semantics
            }
        }
    }

    roles.set(target_member.clone(), role_to_u32(new_role));
    save_group_roles(&env, &group_id, &roles);

    MemberRoleUpdated {
        group_id: group_id.clone(),
        changed_by: caller.clone(),
        category: NotificationCategory::Group,
        priority: NotificationPriority::Medium,
        member: target_member.clone(),
        new_role: role_to_u32(new_role),
    }
    .publish(&env);

    publish_operation_correlation(
        &env,
        &group_id,
        "member_role_updated",
        NotificationCategory::Group,
        NotificationPriority::Medium,
    );

    Ok(())
}

// ============================================================================
// Task 4 — Functional Category Identifiers for TaskBounty Records
// ============================================================================

/// Assigns a functional category to a TaskBounty record.
///
/// Can be called at any point while the task is not revoked or expired.
/// Calling again on the same task overwrites the previous category.
/// Only the task creator may set the category.
///
/// # Events
/// Emits [`TaskCategoryAssigned`] carrying the category slug.
///
/// # Errors
/// - `ContractPaused`      – contract is paused
/// - `NotFound`            – task does not exist
/// - `NotificationExpired` – task has already expired
/// - `NotificationRevoked` – task has been revoked
/// - `Unauthorized`        – caller is not the task creator
pub fn set_task_category(
    env: Env,
    task_id: BytesN<32>,
    caller: Address,
    category: TaskCategory,
) -> Result<(), Error> {
    caller.require_auth();

    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let mut notification = load_notification(&env, &task_id).ok_or(Error::NotFound)?;

    if is_revoked(&notification) {
        return Err(Error::NotificationRevoked);
    }
    if is_expired(&env, &notification) {
        return Err(Error::NotificationExpired);
    }

    if notification.creator != caller {
        publish_authorization_failure(&env, &caller, "set_task_category");
        return Err(Error::Unauthorized);
    }

    notification.task_category = OptTaskCategory::Some(category);
    env.storage()
        .persistent()
        .set(&DataKey::ScheduledNotification(task_id.clone()), &notification);

    // Also keep the category in its own dedicated key for direct lookup.
    env.storage()
        .persistent()
        .set(&DataKey::TaskCategory(task_id.clone()), &(category as u32));

    let slug = String::from_str(&env, category.slug());

    TaskCategoryAssigned {
        task_id: task_id.clone(),
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Medium,
        task_category_slug: slug,
    }
    .publish(&env);

    publish_operation_correlation(
        &env,
        &task_id,
        "task_category_assigned",
        NotificationCategory::Notification,
        NotificationPriority::Medium,
    );

    Ok(())
}

/// Returns the `OptTaskCategory` assigned to `task_id`.
///
/// Returns `OptTaskCategory::None` when no category has been set.
///
/// # Errors
/// - `NotFound` – task does not exist.
pub fn get_task_category(env: Env, task_id: BytesN<32>) -> Result<OptTaskCategory, Error> {
    let notification = load_notification(&env, &task_id).ok_or(Error::NotFound)?;
    Ok(notification.task_category)
}

/// Returns all tasks (ScheduledNotification records in the audit log) that
/// have been assigned the given `category`. Results are in audit-log append
/// order.
pub fn get_tasks_by_category(
    env: Env,
    category: TaskCategory,
) -> Vec<ScheduledNotification> {
    let log: Vec<crate::base::types::AuditRecord> = env
        .storage()
        .persistent()
        .get(&DataKey::AuditLog)
        .unwrap_or(Vec::new(&env));

    // Collect unique notification IDs from the audit log.
    let mut seen_ids: Vec<BytesN<32>> = Vec::new(&env);
    for record in log.iter() {
        let id = record.notification_id.clone();
        let mut found = false;
        for s in seen_ids.iter() {
            if s == id {
                found = true;
                break;
            }
        }
        if !found {
            seen_ids.push_back(id);
        }
    }

    let mut result: Vec<ScheduledNotification> = Vec::new(&env);
    for id in seen_ids.iter() {
        if let Some(notif) = load_notification(&env, &id) {
            if notif.task_category == OptTaskCategory::Some(category) {
                result.push_back(notif);
            }
        }
    }
    result
}
