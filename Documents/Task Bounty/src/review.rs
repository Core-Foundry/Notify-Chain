//! Multiple-reviewer approval for bounty submissions (#1233).
//!
//! A poster can attach a reviewer set and an approval threshold to a task
//! before work is approved. From then on:
//!
//! - only addresses in the set may review, and each reviewer records one
//!   decision per submission ([`Error::AlreadyReviewed`] on a second one);
//! - the reward is released, through the same path as a poster approval,
//!   as soon as approvals reach the threshold;
//! - a submission is rejected once enough reviewers have rejected it that
//!   the threshold can no longer be reached;
//! - `approve_submission` by the poster alone fails with
//!   [`Error::ReviewRequired`].

use crate::storage;
use crate::submission::release_reward;
use crate::types::{Error, SubmissionStatus, TaskStatus};
use soroban_sdk::{contracttype, panic_with_error, symbol_short, Address, Env, Map, Vec};

/// Most reviewers per task.
pub const MAX_REVIEWERS: u32 = 10;

#[contracttype]
#[derive(Clone)]
enum ReviewKey {
    /// `(task_id)` -> reviewer configuration.
    Config(u64),
    /// `(submission_id)` -> reviewer -> approve.
    Decisions(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReviewerConfig {
    pub reviewers: Vec<Address>,
    pub threshold: u32,
}

/// Outcome of a review, as returned by [`review_submission`].
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReviewOutcome {
    Pending,
    Approved,
    Rejected,
}

pub fn has_reviewers(env: &Env, task_id: u64) -> bool {
    env.storage().persistent().has(&ReviewKey::Config(task_id))
}

pub fn get_config(env: &Env, task_id: u64) -> Option<ReviewerConfig> {
    env.storage().persistent().get(&ReviewKey::Config(task_id))
}

pub fn get_decisions(env: &Env, submission_id: u64) -> Map<Address, bool> {
    env.storage()
        .persistent()
        .get(&ReviewKey::Decisions(submission_id))
        .unwrap_or_else(|| Map::new(env))
}

/// Sets the reviewer set and threshold for `task_id`. Only the poster, and
/// only while the task is still open or in progress.
pub fn configure_reviewers(
    env: &Env,
    task_id: u64,
    poster: &Address,
    reviewers: Vec<Address>,
    threshold: u32,
) {
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }
    let task = storage::get_task(env, task_id);
    if &task.poster != poster {
        panic_with_error!(env, Error::Unauthorized);
    }
    if task.status != TaskStatus::Open && task.status != TaskStatus::InProgress {
        panic_with_error!(env, Error::InvalidTaskStatus);
    }
    let count = reviewers.len();
    if count == 0 || count > MAX_REVIEWERS || threshold == 0 || threshold > count {
        panic_with_error!(env, Error::InvalidReviewerConfig);
    }
    for (i, reviewer) in reviewers.iter().enumerate() {
        if reviewers.first_index_of(&reviewer) != Some(i as u32) {
            panic_with_error!(env, Error::InvalidReviewerConfig);
        }
    }
    env.storage().persistent().set(
        &ReviewKey::Config(task_id),
        &ReviewerConfig { reviewers, threshold },
    );
}

/// Records `reviewer`'s decision and releases or rejects the submission when
/// the outcome is settled.
pub fn review_submission(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    reviewer: &Address,
    approve: bool,
) -> ReviewOutcome {
    let config = get_config(env, task_id).unwrap_or_else(|| panic_with_error!(env, Error::NotReviewer));
    if !config.reviewers.contains(reviewer) {
        panic_with_error!(env, Error::NotReviewer);
    }
    if !storage::submission_exists(env, submission_id) {
        panic_with_error!(env, Error::SubmissionNotFound);
    }
    let mut submission = storage::get_submission(env, submission_id);
    if submission.task_id != task_id {
        panic_with_error!(env, Error::Unauthorized);
    }
    if submission.status != SubmissionStatus::Pending {
        panic_with_error!(env, Error::InvalidSubmissionStatus);
    }
    let mut task = storage::get_task(env, task_id);
    if task.status == TaskStatus::Completed || task.status == TaskStatus::Cancelled {
        panic_with_error!(env, Error::InvalidTaskStatus);
    }
    if storage::has_active_dispute(env, task_id, submission_id) {
        panic_with_error!(env, Error::InvalidSubmissionStatus);
    }

    let mut decisions = get_decisions(env, submission_id);
    if decisions.contains_key(reviewer.clone()) {
        panic_with_error!(env, Error::AlreadyReviewed);
    }
    decisions.set(reviewer.clone(), approve);
    env.storage()
        .persistent()
        .set(&ReviewKey::Decisions(submission_id), &decisions);

    let approvals = decisions.values().iter().filter(|d| *d).count() as u32;
    let rejections = decisions.len() - approvals;
    env.events().publish(
        (symbol_short!("review"), task_id, submission_id),
        (reviewer.clone(), approve, approvals, config.threshold),
    );

    if approvals >= config.threshold {
        release_reward(env, &mut task, &mut submission);
        ReviewOutcome::Approved
    } else if rejections > config.reviewers.len() - config.threshold {
        submission.status = SubmissionStatus::Rejected;
        storage::set_submission(env, &submission);
        ReviewOutcome::Rejected
    } else {
        ReviewOutcome::Pending
    }
}
