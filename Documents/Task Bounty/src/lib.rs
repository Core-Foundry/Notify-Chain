#![no_std]

//! # TaskBounty - Decentralized Task & Reward Board
//!
//! A Soroban smart contract for trustless task management and bounty payments on Stellar.

mod api_keys;
mod dispute;
mod events;
mod storage;
mod submission;
mod task;
mod types;

pub use types::{
    ApiCredentialPage, ApiCredentialRotationPage, SubmissionIdPage, SubmissionPage, TaskPage,
    MAX_PAGE_LIMIT,
};

pub use types::{
    SubmissionIdPage, SubmissionPage, TaskPage, MAX_PAGE_LIMIT,
};

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, panic_with_error, Address, BytesN, Env, String, Vec};
use types::{Dispute, Submission, Task};

/// Maximum number of items that may be requested in a single paginated query.
pub const MAX_PAGE_LIMIT: u32 = 100;

/// Validate a pagination cursor against the collection size.
///
/// A cursor is the exclusive lower bound for the next page, expressed as the
/// last id returned by the previous page. `None` means "start from the
/// beginning". A cursor greater than or equal to `total` is rejected.
fn validate_cursor(env: &Env, cursor: Option<u64>, total: u64) -> u64 {
    match cursor {
        None => 0,
        Some(c) => {
            if c >= total {
                panic_with_error!(env, types::Error::InvalidCursor);
            }
            c + 1
        }
    }
}

/// Validate a pagination page size.
fn validate_limit(env: &Env, limit: u32) {
    if limit == 0 || limit > MAX_PAGE_LIMIT {
        panic_with_error!(env, types::Error::InvalidPageLimit);
    }
}

/// Validate a pagination cursor against the collection size.
///
/// A cursor is the exclusive lower bound for the next page, expressed as the
/// last id returned by the previous page. `None` means "start from the
/// beginning". A cursor greater than or equal to `total` is rejected.
fn validate_cursor(env: &Env, cursor: Option<u64>, total: u64) -> u64 {
    match cursor {
        None => 0,
        Some(c) => {
            if c >= total {
                panic_with_error!(env, types::Error::InvalidCursor);
            }
            c + 1
        }
    }
}

/// Validate a pagination page size.
fn validate_limit(env: &Env, limit: u32) {
    if limit == 0 || limit > types::MAX_PAGE_LIMIT {
        panic_with_error!(env, types::Error::InvalidPageLimit);
    }
}

#[contract]
pub struct TaskBountyContract;

#[contractimpl]
impl TaskBountyContract {
    /// Initialize the contract with a dispute resolver address.
    pub fn initialize(env: Env, dispute_resolver: Address, admin: Address) {
        storage::set_dispute_resolver(&env, &dispute_resolver);
        storage::set_admin(&env, &admin);
        storage::set_task_counter(&env, 0);
        storage::set_submission_counter(&env, 0);
    }


    /// Set the dispute resolution period (seconds). Admin only.
    pub fn set_resolution_period(env: Env, admin: Address, period: u64) {
        admin.require_auth();
        let stored_admin = storage::get_admin(&env);
        if admin != stored_admin {
            panic_with_error!(&env, types::Error::Unauthorized);
        }
        if period == 0 {
            panic_with_error!(&env, types::Error::InvalidResolutionPeriod);
        }
        storage::set_resolution_period(&env, period);
    }

    /// Returns the current dispute resolution period in seconds.
    pub fn get_resolution_period(env: Env) -> u64 {
        storage::get_resolution_period(&env)
    }

    // ========================================================================
    // Administrator transfer
    // ========================================================================

    /// Propose a transfer of administrator rights to a new address.
    ///
    /// The transfer is not effective until the proposed address calls
    /// `accept_admin_transfer`. Only the current administrator may call this.
    /// Replaces any previously pending proposal.
    pub fn propose_admin_transfer(env: Env, admin: Address, proposed: Address) {
        admin.require_auth();
        let stored_admin = storage::get_admin(&env);
        if admin != stored_admin {
            panic_with_error!(env, types::Error::Unauthorized);
        }
        storage::set_pending_admin(&env, &proposed);
        events::emit_admin_transfer_proposed(&env, &admin, &proposed);
    }

    /// Accept a pending administrator transfer.
    pub fn accept_admin_transfer(env: Env, proposed: Address) {
        proposed.require_auth();
        let pending = storage::get_pending_admin(&env);
        match pending {
            None => panic_with_error!(env, types::Error::NoPendingTransfer),
            Some(ref p) => {
                if *p != proposed {
                    panic_with_error!(env, types::Error::Unauthorized);
                }
            }
        }
        storage::set_admin(&env, &proposed);
        storage::clear_pending_admin(&env);
        events::emit_admin_transfer_accepted(&env, &proposed);
    }

    /// Cancel a pending administrator transfer.
    pub fn cancel_admin_transfer(env: Env, admin: Address) {
        admin.require_auth();
        let stored_admin = storage::get_admin(&env);
        if admin != stored_admin {
            panic_with_error!(env, types::Error::Unauthorized);
        }
        if storage::get_pending_admin(&env).is_none() {
            panic_with_error!(env, types::Error::NoPendingTransfer);
        }
        storage::clear_pending_admin(&env);
        events::emit_admin_transfer_cancelled(&env, &admin);
    }

    /// Return the currently pending administrator address, if any.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        storage::get_pending_admin(&env)
    }

    // ========================================================================
    // Task management
    // ========================================================================

    pub fn create_task(
        env: Env,
        poster: Address,
        title: String,
        description: String,
        token: Address,
        reward: i128,
        deadline: u64,
        max_submissions: u32,
    ) -> u64 {
        poster.require_auth();
        task::create_task(&env, poster, title, description, token, reward, deadline, max_submissions)
    }

    pub fn cancel_task(env: Env, task_id: u64, poster: Address) {
        poster.require_auth();
        task::cancel_task(&env, task_id, poster)
    }

    pub fn get_task(env: Env, task_id: u64) -> Task {
        storage::get_task(&env, task_id)
    }

    pub fn get_total_tasks(env: Env) -> u64 {
        storage::get_task_counter(&env)
    }

    // ========================================================================
    // Paginated collection queries
    // ========================================================================

    /// Retrieve a page of tasks using deterministic cursor-based pagination.
    ///
    /// # Arguments
    /// * `cursor` - Optional exclusive lower bound (last task id of the previous
    ///   page). `None` starts from the beginning of the collection.
    /// * `limit` - Maximum number of items to return. Must be greater than zero
    ///   and at most `types::MAX_PAGE_LIMIT`.
    ///
    /// # Returns
    /// A `TaskPage` containing the items in ascending id order and the cursor to
    /// pass to the next call (`None` when the collection is exhausted).
    ///
    /// # Errors
    /// Panics with `types::Error::InvalidPageLimit` when `limit` is zero or
    /// exceeds `types::MAX_PAGE_LIMIT`, and with `types::Error::InvalidCursor`
    /// when `cursor` is greater than the total number of tasks.
    pub fn get_tasks_page(
        env: Env,
        cursor: Option<u64>,
        limit: u32,
    ) -> types::TaskPage {
        validate_limit(&env, limit);
        let total = storage::get_task_counter(&env);
        let start = validate_cursor(&env, cursor, total);

        let mut items = Vec::new(&env);
        let mut next_cursor: Option<u64> = None;
        let mut id = start;
        let mut count: u32 = 0;
        while id < total && count < limit {
            items.push_back(storage::get_task(&env, id));
            id += 1;
            count += 1;
        }
        if id < total {
            next_cursor = Some(id - 1);
        }
        types::TaskPage { items, next_cursor }
    }

    /// Retrieve a page of submissions using deterministic cursor-based pagination.
    ///
    /// # Arguments
    /// * `cursor` - Optional exclusive lower bound (last submission id of the
    ///   previous page). `None` starts from the beginning of the collection.
    /// * `limit` - Maximum number of items to return. Must be greater than zero
    ///   and at most `types::MAX_PAGE_LIMIT`.
    ///
    /// # Returns
    /// A `SubmissionPage` containing the items in ascending id order and the
    /// cursor to pass to the next call (`None` when the collection is exhausted).
    ///
    /// # Errors
    /// Panics with `types::Error::InvalidPageLimit` when `limit` is zero or
    /// exceeds `types::MAX_PAGE_LIMIT`, and with `types::Error::InvalidCursor`
    /// when `cursor` is greater than the total number of submissions.
    pub fn get_submissions_page(
        env: Env,
        cursor: Option<u64>,
        limit: u32,
    ) -> types::SubmissionPage {
        validate_limit(&env, limit);
        let total = storage::get_submission_counter(&env);
        let start = validate_cursor(&env, cursor, total);

        let mut items = Vec::new(&env);
        let mut next_cursor: Option<u64> = None;
        let mut id = start;
        let mut count: u32 = 0;
        while id < total && count < limit {
            items.push_back(storage::get_submission(&env, id));
            id += 1;
            count += 1;
        }
        if id < total {
            next_cursor = Some(id - 1);
        }
        types::SubmissionPage { items, next_cursor }
    }

    /// Retrieve a page of submission ids for a given task using deterministic
    /// cursor-based pagination.
    ///
    /// # Arguments
    /// * `task_id` - Task whose submission ids are being paged.
    /// * `cursor` - Optional exclusive lower bound (last submission id of the
    ///   previous page). `None` starts from the beginning of the collection.
    /// * `limit` - Maximum number of items to return. Must be greater than zero
    ///   and at most `types::MAX_PAGE_LIMIT`.
    ///
    /// # Returns
    /// A `SubmissionIdPage` containing the submission ids in ascending order
    /// and the cursor to pass to the next call (`None` when exhausted).
    ///
    /// # Errors
    /// Panics with `types::Error::InvalidPageLimit` when `limit` is zero or
    /// exceeds `types::MAX_PAGE_LIMIT`, and with `types::Error::InvalidCursor`
    /// when `cursor` is greater than the largest submission id for the task.
    pub fn get_task_submissions_page(
        env: Env,
        task_id: u64,
        cursor: Option<u64>,
        limit: u32,
    ) -> types::SubmissionIdPage {
        validate_limit(&env, limit);
        let all = storage::get_task_submissions(&env, task_id);
        let max_id = match all.last() {
            Some(id) => id,
            None => {
                if cursor.is_some() {
                    panic_with_error!(&env, types::Error::InvalidCursor);
                }
                return types::SubmissionIdPage {
                    items: Vec::new(&env),
                    next_cursor: None,
                };
            }
        };
        let start = validate_cursor(&env, cursor, max_id + 1);

        let mut items = Vec::new(&env);
        let mut next_cursor: Option<u64> = None;
        let mut count: u32 = 0;
        let mut last_seen: Option<u64> = None;
        for id in all.iter() {
            if id < start {
                continue;
            }
            if count >= limit {
                next_cursor = last_seen;
                break;
            }
            items.push_back(id);
            last_seen = Some(id);
            count += 1;
        }
        types::SubmissionIdPage { items, next_cursor }
    }

    // ========================================================================
    // Submission management
    // ========================================================================

    pub fn submit_work(
        env: Env,
        task_id: u64,
        contributor: Address,
        work_url: String,
        description: String,
    ) -> u64 {
        contributor.require_auth();
        if storage::is_paused(&env) {
            panic_with_error!(env, types::Error::ContractPaused);
        }

        submission::submit_work(&env, task_id, contributor, work_url, description)
    }

    pub fn approve_submission(env: Env, task_id: u64, submission_id: u64, poster: Address) {
        poster.require_auth();
        if storage::is_paused(&env) {
            panic_with_error!(env, types::Error::ContractPaused);
        }

        submission::approve_submission(&env, task_id, submission_id, poster)
    }

    pub fn reject_submission(
        env: Env,
        task_id: u64,
        submission_id: u64,
        poster: Address,
        reason: String,
    ) {
        poster.require_auth();
        if storage::is_paused(&env) {
            panic_with_error!(env, types::Error::ContractPaused);
        }

        submission::reject_submission(&env, task_id, submission_id, poster, reason)
    }

    /// Cancel a task and refund the poster
    ///
    /// # Arguments
    /// * `task_id` - ID of the task to cancel
    /// * `poster` - Address of the task poster (for auth)
    pub fn cancel_task(env: Env, task_id: u64, poster: Address) {
        poster.require_auth();
        if storage::is_paused(&env) {
            panic_with_error!(env, types::Error::ContractPaused);
        }
        submission::reject_submission(&env, task_id, submission_id, poster, reason)
    }

    pub fn get_submission(env: Env, submission_id: u64) -> Submission {
        storage::get_submission(&env, submission_id)
    }

    pub fn get_task_submissions(env: Env, task_id: u64) -> Vec<u64> {
        storage::get_task_submissions(&env, task_id)
    }

    pub fn get_total_submissions(env: Env) -> u64 {
        storage::get_submission_counter(&env)
    }

    pub fn has_submitted(env: Env, task_id: u64, contributor: Address) -> bool {
        storage::has_contributor_submitted(&env, task_id, &contributor)
    }

    // ========================================================================
    // Dispute management
    // ========================================================================

    /// Raise a dispute for a submission. Caller must be the task poster or
    /// the submission contributor.
    pub fn raise_dispute(
        env: Env,
        task_id: u64,
        submission_id: u64,
        raiser: Address,
        reason: String,
    ) {
        raiser.require_auth();
        if storage::is_paused(&env) {
            panic_with_error!(env, types::Error::ContractPaused);
        }

        dispute::raise_dispute(&env, task_id, submission_id, raiser, reason)
    }

    /// Resolve an open dispute. Only the dispute resolver set during
    /// `initialize` may call this.
    pub fn resolve_dispute(
        env: Env,
        dispute_id: u64,
        resolver: Address,
        ruling: String,
    ) {
        resolver.require_auth();
        dispute::resolve_dispute(&env, dispute_id, resolver, ruling)
    }

    /// Escalate a dispute whose resolution deadline has elapsed.
    /// Anyone may trigger escalation once the deadline has passed.
    pub fn escalate_dispute(env: Env, dispute_id: u64, escalated_by: Address) {
        escalated_by.require_auth();
        dispute::escalate_dispute(&env, dispute_id, escalated_by)
    }

    /// Returns the dispute record for the given dispute id.
    pub fn get_dispute(env: Env, dispute_id: u64) -> Dispute {
        dispute::get_dispute(&env, dispute_id)
    }

    /// Returns true if the resolution deadline for the given dispute has elapsed.
    pub fn is_dispute_expired(env: Env, dispute_id: u64) -> bool {
        dispute::is_dispute_expired(&env, dispute_id)
    }

    // ========================================================================
    // Contract version and metadata queries
    // ========================================================================

    /// Return the semantic version string of this contract implementation.
    ///
    /// This value is a compile-time constant embedded in the WASM binary and
    /// does not read from or write to contract storage.
    ///
    /// # Returns
    /// Version string, e.g. `"1.0.0"`
    pub fn get_version(env: Env) -> soroban_sdk::String {
        soroban_sdk::String::from_str(&env, "1.0.0")
    }

    /// Return the list of event schema versions emitted by this deployment.
    ///
    /// External indexers and SDK consumers should inspect this list to
    /// select the correct event decoder before processing contract events.
    /// Each entry follows the pattern `"<namespace>/v<n>"`.
    ///
    /// This function does not read from or write to contract storage.
    ///
    /// # Returns
    /// Vector of event schema version strings
    pub fn get_supported_event_versions(env: Env) -> Vec<soroban_sdk::String> {
        let mut versions = Vec::new(&env);
        versions.push_back(soroban_sdk::String::from_str(&env, "task/v1"));
        versions.push_back(soroban_sdk::String::from_str(&env, "submission/v1"));
        versions.push_back(soroban_sdk::String::from_str(&env, "dispute/v1"));
        versions.push_back(soroban_sdk::String::from_str(&env, "api/v1"));
        versions.push_back(soroban_sdk::String::from_str(&env, "contract/v1"));
        versions
    }

    /// Return immutable metadata describing this contract deployment.
    ///
    /// Combines `get_version` and `get_supported_event_versions` into a
    /// single call for external applications that need a full capability
    /// snapshot. All fields are compile-time constants; this function does
    /// not read from or write to contract storage.
    ///
    /// # Returns
    /// `ContractMetadata` struct containing version, name, description, and
    /// supported event schema versions
    pub fn get_metadata(env: Env) -> types::ContractMetadata {
        types::ContractMetadata {
            version: soroban_sdk::String::from_str(&env, "1.0.0"),
            name: soroban_sdk::String::from_str(&env, "TaskBounty"),
            description: soroban_sdk::String::from_str(
                &env,
                "Decentralized task and bounty board on Stellar",
            ),
            event_versions: Self::get_supported_event_versions(env.clone()),
        }
    }

    // ========================================================================
    // API Credential Management
    // ========================================================================

    pub fn register_api_key(
        env: Env,
        organization: Address,
        label: String,
        fingerprint: BytesN<32>,
    ) -> u64 {
        if storage::is_paused(&env) {
            panic_with_error!(env, types::Error::ContractPaused);
        }
        api_keys::register_api_key(env, organization, label, fingerprint).unwrap()
    }

    pub fn rotate_api_key(
        env: Env,
        organization: Address,
        current_credential_id: u64,
        new_label: String,
        new_fingerprint: BytesN<32>,
        reason: String,
    ) -> u64 {
        if storage::is_paused(&env) {
            panic_with_error!(env, types::Error::ContractPaused);
        }
        api_keys::rotate_api_key(
            env,
            organization,
            current_credential_id,
            new_label,
            new_fingerprint,
            reason,
        )
        .unwrap()
    }

    pub fn revoke_api_key(env: Env, organization: Address, credential_id: u64) {
        if storage::is_paused(&env) {
            panic_with_error!(env, types::Error::ContractPaused);
        }
        api_keys::revoke_api_key(env, organization, credential_id).unwrap();
    }

    pub fn get_active_api_keys(env: Env, organization: Address) -> Vec<types::ApiCredential> {
        api_keys::get_active_api_keys(env, organization)
    }

    /// Retrieve a page of active API credentials for an organization using
    /// deterministic cursor-based pagination.
    ///
    /// # Arguments
    /// * `organization` - Organization whose credentials are being paged.
    /// * `cursor` - Optional exclusive lower bound (last credential id of the
    ///   previous page). `None` starts from the beginning of the collection.
    /// * `limit` - Maximum number of items to return. Must be greater than zero
    ///   and at most `types::MAX_PAGE_LIMIT`.
    ///
    /// # Returns
    /// An `ApiCredentialPage` containing the items in ascending id order and
    /// the cursor to pass to the next call (`None` when exhausted).
    ///
    /// # Errors
    /// Panics with `types::Error::InvalidPageLimit` when `limit` is zero or
    /// exceeds `types::MAX_PAGE_LIMIT`, and with `types::Error::InvalidCursor`
    /// when `cursor` is greater than the largest credential id for the
    /// organization.
    pub fn get_active_api_keys_page(
        env: Env,
        organization: Address,
        cursor: Option<u64>,
        limit: u32,
    ) -> types::ApiCredentialPage {
        validate_limit(&env, limit);
        let all = api_keys::get_active_api_keys(env.clone(), organization);
        let max_id = match all.last() {
            Some(cred) => cred.credential_id,
            None => {
                if cursor.is_some() {
                    panic_with_error!(&env, types::Error::InvalidCursor);
                }
                return types::ApiCredentialPage {
                    items: Vec::new(&env),
                    next_cursor: None,
                };
            }
        };
        let start = validate_cursor(&env, cursor, max_id + 1);

        let mut items = Vec::new(&env);
        let mut next_cursor: Option<u64> = None;
        let mut count: u32 = 0;
        let mut last_seen: Option<u64> = None;
        for cred in all.iter() {
            if cred.credential_id < start {
                continue;
            }
            if count >= limit {
                next_cursor = last_seen;
                break;
            }
            items.push_back(cred.clone());
            last_seen = Some(cred.credential_id);
            count += 1;
        }
        types::ApiCredentialPage { items, next_cursor }
    }

    pub fn get_api_key_rotation_history(
        env: Env,
        organization: Address,
    ) -> Vec<types::ApiCredentialRotation> {
        api_keys::get_api_key_rotation_history(env, organization)
    }

    /// Retrieve a page of API key rotation history for an organization using
    /// deterministic cursor-based pagination.
    ///
    /// # Arguments
    /// * `organization` - Organization whose rotation history is being paged.
    /// * `cursor` - Optional exclusive lower bound (last credential id of the
    ///   previous page). `None` starts from the beginning of the collection.
    /// * `limit` - Maximum number of items to return. Must be greater than zero
    ///   and at most `types::MAX_PAGE_LIMIT`.
    ///
    /// # Returns
    /// An `ApiCredentialRotationPage` containing the items in ascending id
    /// order and the cursor to pass to the next call (`None` when exhausted).
    ///
    /// # Errors
    /// Panics with `types::Error::InvalidPageLimit` when `limit` is zero or
    /// exceeds `types::MAX_PAGE_LIMIT`, and with `types::Error::InvalidCursor`
    /// when `cursor` is greater than the largest credential id in the history.
    pub fn get_api_key_rotation_history_page(
        env: Env,
        organization: Address,
        cursor: Option<u64>,
        limit: u32,
    ) -> types::ApiCredentialRotationPage {
        validate_limit(&env, limit);
        let all = api_keys::get_api_key_rotation_history(env.clone(), organization);
        let max_id = match all.last() {
            Some(entry) => entry.credential_id,
            None => {
                if cursor.is_some() {
                    panic_with_error!(&env, types::Error::InvalidCursor);
                }
                return types::ApiCredentialRotationPage {
                    items: Vec::new(&env),
                    next_cursor: None,
                };
            }
        };
        let start = validate_cursor(&env, cursor, max_id + 1);

        let mut items = Vec::new(&env);
        let mut next_cursor: Option<u64> = None;
        let mut count: u32 = 0;
        let mut last_seen: Option<u64> = None;
        for entry in all.iter() {
            if entry.credential_id < start {
                continue;
            }
            if count >= limit {
                next_cursor = last_seen;
                break;
            }
            items.push_back(entry.clone());
            last_seen = Some(entry.credential_id);
            count += 1;
        }
        types::ApiCredentialRotationPage { items, next_cursor }
    }

    pub fn is_api_key_active(env: Env, organization: Address, fingerprint: BytesN<32>) -> bool {
        api_keys::is_api_key_active(env, organization, fingerprint)
    }
}
