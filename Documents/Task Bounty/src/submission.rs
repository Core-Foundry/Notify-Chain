use crate::events;
use crate::storage;
use crate::types::{Error, Submission, SubmissionStatus, TaskEligibility, TaskStatus};
use crate::types::{Error, Submission, SubmissionAcknowledgement, SubmissionStatus, TaskStatus};
use soroban_sdk::{panic_with_error, token, Address, Env, String};
use crate::types::{Error, RewardAllocation, Submission, SubmissionStatus, TaskStatus};
use soroban_sdk::{panic_with_error, token, Address, Env, String, Vec};

const BASIS_POINTS: u32 = 10_000;

/// Submit work for a task
pub fn submit_work(
    env: &Env,
    task_id: u64,
    contributor: Address,
    work_url: String,
    description: String,
) -> u64 {
    // Get task
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }

    let mut task = storage::get_task(env, task_id);

    // Validate task status
    if task.status != TaskStatus::Open && task.status != TaskStatus::InProgress {
        panic_with_error!(env, Error::InvalidTaskStatus);
    }

    // Check deadline
    if env.ledger().timestamp() > task.deadline {
        panic_with_error!(env, Error::TaskExpired);
    }

    // Check if contributor already submitted
    if storage::has_contributor_submitted(env, task_id, &contributor) {
        panic_with_error!(env, Error::AlreadySubmitted);
    }

    // Check max submissions
    if task.submission_count >= task.max_submissions {
        panic_with_error!(env, Error::MaxSubmissionsReached);
    }

    // Enforce participation eligibility rules before any state mutation
    let eligibility = storage::get_task_eligibility(env, task_id);
    validate_eligibility(env, task_id, &eligibility, &contributor);

    // Create submission
    let submission_id = storage::increment_submission_counter(env);
    let submission = Submission {
        id: submission_id,
        task_id,
        contributor: contributor.clone(),
        work_url: work_url.clone(),
        description,
        submitted_at: env.ledger().timestamp(),
        status: SubmissionStatus::Pending,
    };

    storage::set_submission(env, &submission);
    storage::add_task_submission(env, task_id, submission_id);
    storage::mark_contributor_submitted(env, task_id, &contributor);

    // Update task
    task.submission_count += 1;
    if task.status == TaskStatus::Open {
        task.status = TaskStatus::InProgress;
    }
    storage::set_task(env, &task);

    // Emit event
    events::emit_work_submitted(env, task_id, submission_id, &contributor, &work_url);

    submission_id
}

/// Validate a contributor against a task's configured eligibility criteria.
/// Panics with a meaningful contract error and emits a rejection event on failure.
pub fn validate_eligibility(
    env: &Env,
    task_id: u64,
    eligibility: &TaskEligibility,
    contributor: &Address,
) {
    // Minimum reputation requirement
    if let Some(min_reputation) = eligibility.min_reputation {
        let reputation = storage::get_reputation(env, contributor);
        if reputation < min_reputation {
            events::emit_participation_rejected(env, task_id, contributor, Error::EligibilityNotMet);
            panic_with_error!(env, Error::EligibilityNotMet);
        }
    }

    // Allowlist membership requirement
    if eligibility.require_allowlist {
        if !storage::is_allowlisted(env, task_id, contributor) {
            events::emit_participation_rejected(env, task_id, contributor, Error::NotEligible);
            panic_with_error!(env, Error::NotEligible);
        }
    }

    // Maximum concurrent active submissions requirement
    if let Some(max_active) = eligibility.max_concurrent_submissions {
        let active = storage::get_active_submission_count(env, contributor);
        if active >= max_active {
            events::emit_participation_rejected(env, task_id, contributor, Error::EligibilityNotMet);
            panic_with_error!(env, Error::EligibilityNotMet);
        }
    }
/// Record the task poster's receipt of a pending submission without approving it.
pub fn acknowledge_submission(env: &Env, task_id: u64, submission_id: u64, poster: Address) {
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }

    let task = storage::get_task(env, task_id);
    if task.poster != poster {
        panic_with_error!(env, Error::Unauthorized);
    }

    if !storage::submission_exists(env, submission_id) {
        panic_with_error!(env, Error::SubmissionNotFound);
    }

    let submission = storage::get_submission(env, submission_id);
    if submission.task_id != task_id {
        panic_with_error!(env, Error::Unauthorized);
    }
    if submission.status != SubmissionStatus::Pending {
        panic_with_error!(env, Error::InvalidSubmissionStatus);
    }
    if storage::get_submission_acknowledgement(env, submission_id).is_some() {
        panic_with_error!(env, Error::SubmissionAlreadyAcknowledged);
    }

    let acknowledged_at = env.ledger().timestamp();
    let acknowledgement = SubmissionAcknowledgement {
        task_id,
        submission_id,
        acknowledged_by: poster.clone(),
        acknowledged_at,
    };
    storage::set_submission_acknowledgement(env, &acknowledgement);
    events::emit_submission_acknowledged(env, task_id, submission_id, &poster, acknowledged_at);
}

/// Approve a submission and release payment
pub fn approve_submission(env: &Env, task_id: u64, submission_id: u64, poster: Address) {
    approve_submission_inner(env, task_id, submission_id, poster, None);
}

/// Approve a submission and distribute its reward according to basis-point shares.
pub fn approve_submission_with_distribution(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    poster: Address,
    allocations: Vec<RewardAllocation>,
) {
    approve_submission_inner(env, task_id, submission_id, poster, Some(allocations));
}

fn approve_submission_inner(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    poster: Address,
    requested_allocations: Option<Vec<RewardAllocation>>,
) {
    // Get task
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }

    let mut task = storage::get_task(env, task_id);

    // Verify poster
    if task.poster != poster {
        panic_with_error!(env, Error::Unauthorized);
    }

    // Get submission
    if !storage::submission_exists(env, submission_id) {
        panic_with_error!(env, Error::SubmissionNotFound);
    }

    let mut submission = storage::get_submission(env, submission_id);

    // Verify submission belongs to task
    if submission.task_id != task_id {
        panic_with_error!(env, Error::Unauthorized);
    }

    // Check submission status
    if submission.status != SubmissionStatus::Pending {
        panic_with_error!(env, Error::InvalidSubmissionStatus);
    }

    // Check task status
    if task.status == TaskStatus::Completed || task.status == TaskStatus::Cancelled {
        panic_with_error!(env, Error::InvalidTaskStatus);
    }

    // Check for active disputes
    if storage::has_active_dispute(env, task_id, submission_id) {
        panic_with_error!(env, Error::InvalidSubmissionStatus);
    }

    // Tasks with a reviewer set pay out only through review_submission (#1233).
    if crate::review::has_reviewers(env, task_id) {
        panic_with_error!(env, Error::ReviewRequired);
    }

    release_reward(env, &mut task, &mut submission);
}

/// Marks the submission approved, completes the task and pays the reward.
/// Callers have already validated task, submission and authorization.
pub(crate) fn release_reward(env: &Env, task: &mut crate::types::Task, submission: &mut Submission) {
    let task_id = task.id;
    let submission_id = submission.id;
    // Update statuses
    let contract_address = env.current_contract_address();
    let allocations = match requested_allocations {
        Some(allocations) => allocations,
        None => {
            let mut allocations = Vec::new(env);
            allocations.push_back(RewardAllocation {
                recipient: submission.contributor.clone(),
                percentage_bps: BASIS_POINTS,
            });
            allocations
        }
    };

    let allocation_count = allocations.len();
    if allocation_count == 0 {
        panic_with_error!(env, Error::InvalidRewardAllocation);
    }

    let mut total_percentage_bps = 0;
    for allocation in allocations.iter() {
        if allocation.percentage_bps == 0
            || allocation.percentage_bps > BASIS_POINTS
            || total_percentage_bps > BASIS_POINTS - allocation.percentage_bps
            || allocation.recipient == contract_address
            || !storage::has_contributor_submitted(env, task_id, &allocation.recipient)
        {
            panic_with_error!(env, Error::InvalidRewardAllocation);
        }
        total_percentage_bps += allocation.percentage_bps;
    }
    if total_percentage_bps != BASIS_POINTS {
        panic_with_error!(env, Error::InvalidRewardAllocation);
    }

    let basis_points = i128::from(BASIS_POINTS);
    let mut distributed = 0_i128;
    let mut payouts: Vec<(Address, i128)> = Vec::new(env);
    let last_index = allocation_count - 1;
    for index in 0..allocation_count {
        let allocation = allocations.get(index).unwrap();
        let amount = if index == last_index {
            task.reward - distributed
        } else {
            (task.reward / basis_points) * i128::from(allocation.percentage_bps)
                + ((task.reward % basis_points) * i128::from(allocation.percentage_bps))
                    / basis_points
        };
        if amount <= 0 {
            panic_with_error!(env, Error::InvalidRewardAllocation);
        }
        distributed += amount;
        payouts.push_back((allocation.recipient, amount));
    }

    let token_client = token::Client::new(env, &task.token);
    for (recipient, amount) in payouts.iter() {
        token_client.transfer(&contract_address, &recipient, &amount);
    }

    // State changes follow all transfers; a failed transfer also rolls back the full invocation.
    submission.status = SubmissionStatus::Approved;
    task.status = TaskStatus::Completed;
    storage::set_submission(env, &submission);
    storage::set_task(env, &task);

    // Emit event
    events::emit_submission_approved(
        env,
        task_id,
        submission_id,
        &submission.contributor,
        task.reward,
    );
}

/// Reject a submission
pub fn reject_submission(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    poster: Address,
    _reason: String,
) {
    // Get task
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }

    let task = storage::get_task(env, task_id);

    // Verify poster
    if task.poster != poster {
        panic_with_error!(env, Error::Unauthorized);
    }

    // Get submission
    if !storage::submission_exists(env, submission_id) {
        panic_with_error!(env, Error::SubmissionNotFound);
    }

    let mut submission = storage::get_submission(env, submission_id);

    // Verify submission belongs to task
    if submission.task_id != task_id {
        panic_with_error!(env, Error::Unauthorized);
    }

    // Check submission status
    if submission.status != SubmissionStatus::Pending {
        panic_with_error!(env, Error::InvalidSubmissionStatus);
    }

    // Update status
    submission.status = SubmissionStatus::Rejected;
    storage::set_submission(env, &submission);

    // Emit event
    events::emit_submission_rejected(env, task_id, submission_id, &submission.contributor);
}
