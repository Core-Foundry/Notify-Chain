use crate::events;
use crate::storage;
use crate::types::{Error, Task, TaskStatus};
use soroban_sdk::{panic_with_error, token, Address, Env, String};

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
    };

    storage::set_task(env, &task);

    // Emit event
    events::emit_task_created(env, &task);

    task_id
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
