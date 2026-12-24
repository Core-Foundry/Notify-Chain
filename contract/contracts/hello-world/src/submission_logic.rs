//! Submission records and their explicit review status lifecycle.
//!
//! A *submission* is a contributor's entry against a bounty task (a scheduled
//! notification created by the task owner). Submissions start in
//! [`ReviewStatus::Pending`] and are advanced through an explicit state machine
//! — `Pending → UnderReview → Approved | Rejected`, with an early
//! `Pending → Rejected` shortcut — by the task owner only. Every status change
//! emits a [`crate::base::events::SubmissionReviewStatusChanged`] event so
//! contributors can follow review progress off-chain.

use crate::autoshare_logic;
use crate::base::clock::current_time;
use crate::base::errors::Error;
use crate::base::events::{
    AuthorizationFailure, NotificationCategory, NotificationPriority, SubmissionCreated,
    SubmissionReviewStatusChanged,
};
use crate::base::types::{ReviewStatus, SubmissionRecord};
use soroban_sdk::{contracttype, Address, BytesN, Env};

/// Persistent storage keys for the submission subsystem.
#[contracttype]
pub enum SubmissionDataKey {
    /// Submission record keyed by its unique identifier.
    Submission(BytesN<32>),
}

fn load_submission(env: &Env, id: &BytesN<32>) -> Option<SubmissionRecord> {
    env.storage()
        .persistent()
        .get(&SubmissionDataKey::Submission(id.clone()))
}

fn publish_authorization_failure(env: &Env, caller: &Address, action: &str) {
    AuthorizationFailure {
        caller: caller.clone(),
        category: NotificationCategory::Notification,
        priority: NotificationPriority::High,
        action: soroban_sdk::String::from_str(env, action),
    }
    .publish(env);
}

/// Returns whether advancing a submission from `from` to `to` is a permitted
/// review transition.
///
/// Permitted transitions:
/// - `Pending → UnderReview`
/// - `Pending → Rejected`   (early rejection without opening review)
/// - `UnderReview → Approved`
/// - `UnderReview → Rejected`
///
/// `Approved` and `Rejected` are terminal, self-transitions are rejected, and
/// skipping `UnderReview` on the approval path is not allowed.
fn is_valid_transition(from: ReviewStatus, to: ReviewStatus) -> bool {
    matches!(
        (from, to),
        (
            ReviewStatus::Pending,
            ReviewStatus::UnderReview | ReviewStatus::Rejected
        ) | (
            ReviewStatus::UnderReview,
            ReviewStatus::Approved | ReviewStatus::Rejected
        )
    )
}

/// Loads the referenced bounty task and enforces that it is still open for
/// submissions / review activity.
fn require_open_task(env: &Env, task_id: &BytesN<32>) -> Result<(), Error> {
    let task = autoshare_logic::get_notification(env.clone(), task_id.clone())?;

    if task.revoked_by.is_some() {
        return Err(Error::NotificationRevoked);
    }
    if current_time(env) >= task.expires_at {
        return Err(Error::NotificationExpired);
    }
    if task.delivered || task.recalled_at.is_some() {
        return Err(Error::NotificationDelivered);
    }
    Ok(())
}

/// Creates a submission record against an open bounty task.
///
/// The submitter must authenticate. The task must exist and still be open (not
/// expired, revoked, delivered, or recalled) and the submission identifier
/// must be unused. The record starts in [`ReviewStatus::Pending`] and a
/// [`crate::base::events::SubmissionCreated`] event is emitted.
///
/// # Errors
/// - `ContractPaused`       – the contract is paused
/// - `NotFound`            – the referenced task does not exist
/// - `AlreadyExists`       – the submission id is already registered
/// - `NotificationExpired` / `NotificationRevoked` / `NotificationDelivered`
///                        – the task is closed to new submissions
pub fn create_submission(
    env: Env,
    submission_id: BytesN<32>,
    task_id: BytesN<32>,
    submitter: Address,
) -> Result<(), Error> {
    submitter.require_auth();

    if autoshare_logic::get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = SubmissionDataKey::Submission(submission_id.clone());
    if env.storage().persistent().has(&key) {
        return Err(Error::AlreadyExists);
    }

    require_open_task(&env, &task_id)?;

    let now = current_time(&env);
    let record = SubmissionRecord {
        id: submission_id.clone(),
        task_id: task_id.clone(),
        submitter: submitter.clone(),
        status: ReviewStatus::Pending,
        created_at: now,
        updated_at: now,
    };
    env.storage().persistent().set(&key, &record);

    SubmissionCreated {
        submitter,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Medium,
        submission_id,
        task_id,
    }
    .publish(&env);

    Ok(())
}

/// Returns the stored submission record for `id`.
///
/// # Errors
/// - `NotFound` – no submission is registered under `id`.
pub fn get_submission(env: Env, submission_id: BytesN<32>) -> Result<SubmissionRecord, Error> {
    load_submission(&env, &submission_id).ok_or(Error::NotFound)
}

/// Advances a submission's review status.
///
/// Only the owner of the referenced bounty task (the task notification's
/// creator) may update review status; the admin has no override, keeping
/// accountability with the task owner. The requested transition must be one
/// of the documented permitted transitions; anything else — including
/// self-transitions, terminal-state restarts, and skipping `UnderReview` on
/// the approval path — is rejected with [`Error::InvalidReviewTransition`].
///
/// On success the record's `status` and `updated_at` are persisted and a
/// [`crate::base::events::SubmissionReviewStatusChanged`] event carrying both
/// the previous and new statuses is emitted.
///
/// # Errors
/// - `ContractPaused`           – the contract is paused
/// - `NotFound`                 – the submission (or its task) does not exist
/// - `Unauthorized`             – the caller is not the task owner
/// - `InvalidReviewTransition`  – the requested transition is not permitted
pub fn update_submission_review_status(
    env: Env,
    submission_id: BytesN<32>,
    caller: Address,
    new_status: ReviewStatus,
) -> Result<(), Error> {
    caller.require_auth();

    if autoshare_logic::get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let record = load_submission(&env, &submission_id).ok_or(Error::NotFound)?;

    let task = autoshare_logic::get_notification(env.clone(), record.task_id.clone())?;
    if task.creator != caller {
        publish_authorization_failure(&env, &caller, "update_submission_review_status");
        return Err(Error::Unauthorized);
    }

    let old_status = record.status;
    if !is_valid_transition(old_status, new_status) {
        return Err(Error::InvalidReviewTransition);
    }

    let key = SubmissionDataKey::Submission(submission_id.clone());
    let updated = SubmissionRecord {
        status: new_status,
        updated_at: current_time(&env),
        ..record
    };
    env.storage().persistent().set(&key, &updated);

    SubmissionReviewStatusChanged {
        submission_id,
        reviewer: caller,
        category: NotificationCategory::Notification,
        priority: NotificationPriority::Medium,
        task_id: updated.task_id.clone(),
        old_status,
        new_status,
    }
    .publish(&env);

    Ok(())
}
