use crate::events;
use crate::storage;
use crate::types::{Error, Task, TaskStatus};
use soroban_sdk::{format, panic_with_error, token, Address, Env, String};

const MIN_REWARD: i128 = 1_000_000; // 0.1 XLM (7 decimals)
const MAX_DEADLINE: u64 = 31_536_000; // 365 days in seconds

/// Create a new task with escrowed reward
pub fn create_task(
    env: &Env,
    poster: Address,
    title: String,
    description: String,
    token: Address,
    reward: i128,
    deadline: u64,
    max_submissions: u32,
) -> u64 {
    // Validate inputs
    if reward < MIN_REWARD {
        panic_with_error!(env, Error::InsufficientReward);
    }

    let current_time = env.ledger().timestamp();
    if deadline <= current_time {
        panic_with_error!(env, Error::InvalidDeadline);
    }

    if deadline > current_time + MAX_DEADLINE {
        panic_with_error!(env, Error::InvalidDeadline);
    }

    if max_submissions == 0 {
        panic_with_error!(env, Error::InvalidMaxSubmissions);
    }

    // Transfer reward to contract (escrow)
    let contract_address = env.current_contract_address();
    let token_client = token::Client::new(env, &token);
    token_client.transfer(&poster, &contract_address, &reward);

    // Create task
    let task_id = storage::increment_task_counter(env);

    // Deterministically derive a human-readable reference from the task id
    let reference = format!("TASK-{:06}", task_id);

    // Enforce uniqueness of the reference
    if storage::reference_exists(env, &reference) {
        panic_with_error!(env, Error::DuplicateReference);
    }

    let task = Task {
        id: task_id,
        poster: poster.clone(),
        title: title.clone(),
        description,
        token,
        reward,
        deadline,
        max_submissions,
        submission_count: 0,
        status: TaskStatus::Open,
        created_at: current_time,
        reference: reference.clone(),
    };

    storage::set_task(env, &task);
    storage::set_task_reference(env, &reference, task_id);

    // Emit events
    events::emit_task_created(env, &task);
    events::emit_task_reference_assigned(env, task_id, &reference);

    task_id
}

/// Look up a task id by its human-readable reference
pub fn get_task_by_reference(env: &Env, reference: String) -> u64 {
    if !storage::reference_exists(env, &reference) {
        panic_with_error!(env, Error::TaskNotFound);
    }
    storage::get_task_id_by_reference(env, &reference)
}

/// Get the human-readable reference for a task
pub fn get_task_reference(env: &Env, task_id: u64) -> String {
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }
    storage::get_task(env, task_id).reference
}

/// Cancel a task and refund the poster
pub fn cancel_task(env: &Env, task_id: u64, poster: Address) {
    // Get task
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }

    let mut task = storage::get_task(env, task_id);

    // Verify poster
    if task.poster != poster {
        panic_with_error!(env, Error::Unauthorized);
    }

    // Check status
    if task.status == TaskStatus::Completed || task.status == TaskStatus::Cancelled {
        panic_with_error!(env, Error::InvalidTaskStatus);
    }

    // Check no approved submissions
    let submissions = storage::get_task_submissions(env, task_id);
    for i in 0..submissions.len() {
        let sub_id = submissions.get(i).unwrap();
        let submission = storage::get_submission(env, sub_id);
        if submission.status == crate::types::SubmissionStatus::Approved {
            panic_with_error!(env, Error::InvalidTaskStatus);
        }
    }

    // Update status
    task.status = TaskStatus::Cancelled;
    storage::set_task(env, &task);

    // Refund poster
    let contract_address = env.current_contract_address();
    let token_client = token::Client::new(env, &task.token);
    token_client.transfer(&contract_address, &poster, &task.reward);

    // Emit event
    events::emit_task_cancelled(env, task_id, &poster);
}

/// Acknowledge cancellation of a task by an eligible contributor.
///
/// Eligibility: the contributor must have at least one submission for the task.
/// Duplicate acknowledgements are handled idempotently: if the contributor has
/// already acknowledged the cancellation, the call returns without re-emitting
/// an event or panicking.
pub fn acknowledge_cancellation(env: &Env, task_id: u64, contributor: Address) {
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }

    let task = storage::get_task(env, task_id);

    if task.status != TaskStatus::Cancelled {
        panic_with_error!(env, Error::TaskNotCancelled);
    }

    // Verify the contributor is eligible (has a submission for this task)
    let submissions = storage::get_task_submissions(env, task_id);
    let mut eligible = false;
    for i in 0..submissions.len() {
        let sub_id = submissions.get(i).unwrap();
        let submission = storage::get_submission(env, sub_id);
        if submission.contributor == contributor {
            eligible = true;
            break;
        }
    }

    if !eligible {
        panic_with_error!(env, Error::Unauthorized);
    }

    // Idempotent duplicate handling
    if storage::has_cancellation_acknowledgement(env, task_id, &contributor) {
        return;
    }

    storage::set_cancellation_acknowledgement(env, task_id, &contributor);

    events::emit_cancellation_acknowledged(env, task_id, &contributor);
}

/// Configure participation eligibility rules for a task.
/// Callable by the poster while the task is still Open.
pub fn set_task_eligibility(env: &Env, task_id: u64, poster: Address, eligibility: String) {
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }

    let task = storage::get_task(env, task_id);

    if task.poster != poster {
        panic_with_error!(env, Error::Unauthorized);
    }

    if task.status != TaskStatus::Open {
        panic_with_error!(env, Error::InvalidTaskStatus);
    }

    storage::set_task_eligibility(env, task_id, &eligibility);

    events::emit_eligibility_configured(env, task_id, &eligibility);
/// Configure how long the poster has to review each submission on a task.
///
/// Only the task poster may set it, and only while the task is still open and
/// has no submissions, so the review window a contributor sees when they
/// submit cannot be changed afterwards.
pub fn set_review_period(env: &Env, task_id: u64, poster: Address, period: u64) {
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }
    let task = storage::get_task(env, task_id);
    if task.poster != poster {
        panic_with_error!(env, Error::Unauthorized);
    }
    if task.status != TaskStatus::Open || task.submission_count > 0 {
        panic_with_error!(env, Error::InvalidTaskStatus);
    }
    if period < storage::MIN_REVIEW_PERIOD || period > storage::MAX_REVIEW_PERIOD {
        panic_with_error!(env, Error::InvalidReviewPeriod);
    }

    storage::set_review_period(env, task_id, period);
    events::emit_review_period_set(env, task_id, &poster, period);
}

/// Review period (seconds) for a task: the configured value, or the default.
pub fn get_review_period(env: &Env, task_id: u64) -> u64 {
    if !storage::task_exists(env, task_id) {
        panic_with_error!(env, Error::TaskNotFound);
    }
    storage::get_review_period(env, task_id)
}
