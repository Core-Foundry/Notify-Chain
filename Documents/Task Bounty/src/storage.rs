use crate::types::{
    ApiCredential, ApiCredentialRotation, Dispute, Submission, Task, TaskEligibility,
};
use soroban_sdk::{Address, Env, String, Vec};
    ApiCredential, ApiCredentialRotation, Dispute, DisputeEvidenceReference, Submission,
    SubmissionAcknowledgement, Task,
};
use soroban_sdk::{Address, Env, Vec};

/// Maximum number of items returned by a single paginated query.
pub const MAX_PAGE_LIMIT: u32 = 100;

/// Error codes returned by paginated collection queries.
pub const ERR_INVALID_CURSOR: u32 = 1;
pub const ERR_INVALID_LIMIT: u32 = 2;

/// A single page of results along with the cursor for the next page.
/// `next_cursor` is `None` when there are no further items.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Page<T> {
    pub items: Vec<T>,
    pub next_cursor: Option<u64>,
}

fn validate_limit(limit: u32) -> Result<u32, u32> {
    if limit == 0 || limit > MAX_PAGE_LIMIT {
        return Err(ERR_INVALID_LIMIT);
    }
    Ok(limit)
}

/// Validates a cursor against the current collection size.
/// A cursor of `None` starts from the beginning (id 1).
/// Any cursor greater than `total` is rejected as out-of-range.
fn resolve_start(cursor: Option<u64>, total: u64) -> Result<u64, u32> {
    match cursor {
        None => Ok(1),
        Some(c) => {
            if c == 0 || c > total {
                Err(ERR_INVALID_CURSOR)
            } else {
                Ok(c)
            }
        }
    }
}

/// Paginates a contiguous numeric-ID collection (ids 1..=total) in ascending order.
/// Returns the page items and the next cursor (the id of the first item of the next page),
/// or `None` when the collection is exhausted.
pub fn paginate_ids(env: &Env, total: u64, cursor: Option<u64>, limit: u32) -> Result<Page<u64>, u32> {
    let limit = validate_limit(limit)?;
    let start = resolve_start(cursor, total)?;

    let mut items: Vec<u64> = Vec::new(env);
    if total == 0 || start > total {
        return Ok(Page {
            items,
            next_cursor: None,
        });
    }

    let end = core::cmp::min(total, start.saturating_add(limit as u64 - 1));
    let mut id = start;
    while id <= end {
        items.push_back(id);
        id += 1;
    }

    let next_cursor = if end < total { Some(end + 1) } else { None };
    Ok(Page { items, next_cursor })
}

/// Paginates tasks in ascending ID order.
pub fn get_tasks_page(env: &Env, cursor: Option<u64>, limit: u32) -> Result<Page<Task>, u32> {
    let total = get_task_counter(env);
    let id_page = paginate_ids(env, total, cursor, limit)?;
    let mut items: Vec<Task> = Vec::new(env);
    for id in id_page.items.iter() {
        items.push_back(get_task(env, id));
    }
    Ok(Page {
        items,
        next_cursor: id_page.next_cursor,
    })
}

/// Paginates submissions in ascending ID order.
pub fn get_submissions_page(
    env: &Env,
    cursor: Option<u64>,
    limit: u32,
) -> Result<Page<Submission>, u32> {
    let total = get_submission_counter(env);
    let id_page = paginate_ids(env, total, cursor, limit)?;
    let mut items: Vec<Submission> = Vec::new(env);
    for id in id_page.items.iter() {
        items.push_back(get_submission(env, id));
    }
    Ok(Page {
        items,
        next_cursor: id_page.next_cursor,
    })
}

/// Paginates disputes in ascending ID order.
pub fn get_disputes_page(env: &Env, cursor: Option<u64>, limit: u32) -> Result<Page<Dispute>, u32> {
    let total = get_dispute_counter(env);
    let id_page = paginate_ids(env, total, cursor, limit)?;
    let mut items: Vec<Dispute> = Vec::new(env);
    for id in id_page.items.iter() {
        items.push_back(get_dispute(env, id));
    }
    Ok(Page {
        items,
        next_cursor: id_page.next_cursor,
    })
}

/// Paginates the submissions belonging to a single task in ascending ID order.
pub fn get_task_submissions_page(
    env: &Env,
    task_id: u64,
    cursor: Option<u64>,
    limit: u32,
) -> Result<Page<u64>, u32> {
    let limit = validate_limit(limit)?;
    let all = get_task_submissions(env, task_id);
    let total = all.len() as u64;

    let start = match cursor {
        None => 0u64,
        Some(c) => {
            if c >= total {
                return Err(ERR_INVALID_CURSOR);
            }
            c
        }
    };

    let mut items: Vec<u64> = Vec::new(env);
    if total == 0 {
        return Ok(Page {
            items,
            next_cursor: None,
        });
    }

    let end = core::cmp::min(total, start.saturating_add(limit as u64));
    let mut idx = start;
    while idx < end {
        items.push_back(all.get(idx as u32).unwrap());
        idx += 1;
    }

    let next_cursor = if end < total { Some(end) } else { None };
    Ok(Page { items, next_cursor })
}

// Storage keys (instance-level, string slices)
const TASK_COUNTER: &str = "TASK_CNT";
const SUBMISSION_COUNTER: &str = "SUB_CNT";
const DISPUTE_COUNTER: &str = "DISP_CNT";
const API_KEY_COUNTER: &str = "API_KEY_CNT";
const DISPUTE_RESOLVER: &str = "DISP_RES";
const ADMIN: &str = "ADMIN";
const PAUSED: &str = "PAUSED";
const DISPUTE_RESOLUTION_PERIOD: &str = "DISP_PERIOD";

// Default resolution period: 7 days in seconds
pub const DEFAULT_RESOLUTION_PERIOD: u64 = 7 * 24 * 3600;

// Per-task review period: how long the poster has to review a submission.
const REVIEW_PERIOD: &str = "REV_PERIOD";
/// Review period used when the task creator has not configured one: 7 days.
pub const DEFAULT_REVIEW_PERIOD: u64 = 7 * 24 * 3600;
/// Shortest review period a task creator may configure: 1 hour.
pub const MIN_REVIEW_PERIOD: u64 = 3600;
/// Longest review period a task creator may configure: 90 days.
pub const MAX_REVIEW_PERIOD: u64 = 90 * 24 * 3600;

// Task storage
pub fn get_task(env: &Env, task_id: u64) -> Task {
    let key = (TASK_COUNTER, task_id);
    env.storage().persistent().get(&key).unwrap()
}

pub fn set_task(env: &Env, task: &Task) {
    let key = (TASK_COUNTER, task.id);
    env.storage().persistent().set(&key, task);
}

pub fn task_exists(env: &Env, task_id: u64) -> bool {
    let key = (TASK_COUNTER, task_id);
    env.storage().persistent().has(&key)
}

// Submission storage
pub fn get_submission(env: &Env, submission_id: u64) -> Submission {
    let key = (SUBMISSION_COUNTER, submission_id);
    env.storage().persistent().get(&key).unwrap()
}

pub fn set_submission(env: &Env, submission: &Submission) {
    let key = (SUBMISSION_COUNTER, submission.id);
    env.storage().persistent().set(&key, submission);
}

pub fn submission_exists(env: &Env, submission_id: u64) -> bool {
    let key = (SUBMISSION_COUNTER, submission_id);
    env.storage().persistent().has(&key)
}

// Submission acknowledgement storage
pub fn get_submission_acknowledgement(
    env: &Env,
    submission_id: u64,
) -> Option<SubmissionAcknowledgement> {
    let key = ("SUB_ACK", submission_id);
    env.storage().persistent().get(&key)
}

pub fn set_submission_acknowledgement(
    env: &Env,
    acknowledgement: &SubmissionAcknowledgement,
) {
    let key = ("SUB_ACK", acknowledgement.submission_id);
    env.storage().persistent().set(&key, acknowledgement);
}

// Task submissions mapping
pub fn get_task_submissions(env: &Env, task_id: u64) -> Vec<u64> {
    let key = ("TASK_SUBS", task_id);
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(env))
}

pub fn add_task_submission(env: &Env, task_id: u64, submission_id: u64) {
    let key = ("TASK_SUBS", task_id);
    let mut submissions = get_task_submissions(env, task_id);
    submissions.push_back(submission_id);
    env.storage().persistent().set(&key, &submissions);
}

// Contributor submission tracking
pub fn has_contributor_submitted(env: &Env, task_id: u64, contributor: &Address) -> bool {
    let key = ("HAS_SUB", task_id, contributor);
    env.storage().persistent().has(&key)
}

pub fn mark_contributor_submitted(env: &Env, task_id: u64, contributor: &Address) {
    let key = ("HAS_SUB", task_id, contributor);
    env.storage().persistent().set(&key, &true);
}

// Dispute storage
pub fn get_dispute(env: &Env, dispute_id: u64) -> Dispute {
    let key = (DISPUTE_COUNTER, dispute_id);
    env.storage().persistent().get(&key).unwrap()
}

pub fn set_dispute(env: &Env, dispute: &Dispute) {
    let key = (DISPUTE_COUNTER, dispute.id);
    env.storage().persistent().set(&key, dispute);
}

pub fn dispute_exists(env: &Env, dispute_id: u64) -> bool {
    let key = (DISPUTE_COUNTER, dispute_id);
    env.storage().persistent().has(&key)
}

pub fn get_dispute_evidence_references(
    env: &Env,
    dispute_id: u64,
) -> Vec<DisputeEvidenceReference> {
    let key = ("DISP_EVIDENCE", dispute_id);
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(env))
}

pub fn add_dispute_evidence_reference(
    env: &Env,
    evidence_reference: &DisputeEvidenceReference,
) {
    let key = ("DISP_EVIDENCE", evidence_reference.dispute_id);
    let mut references = get_dispute_evidence_references(env, evidence_reference.dispute_id);
    references.push_back(evidence_reference.clone());
    env.storage().persistent().set(&key, &references);
}

pub fn has_active_dispute(env: &Env, task_id: u64, submission_id: u64) -> bool {
    let key = ("DISP_ACT", task_id, submission_id);
    env.storage().persistent().has(&key)
}

pub fn get_active_dispute_id(env: &Env, task_id: u64, submission_id: u64) -> u64 {
    let key = ("DISP_ACT", task_id, submission_id);
    env.storage().persistent().get(&key).unwrap()
}

pub fn set_active_dispute(env: &Env, task_id: u64, submission_id: u64, dispute_id: u64) {
    let key = ("DISP_ACT", task_id, submission_id);
    env.storage().persistent().set(&key, &dispute_id);
}

// Counters
pub fn get_task_counter(env: &Env) -> u64 {
    env.storage().instance().get(&TASK_COUNTER).unwrap_or(0)
}

pub fn set_task_counter(env: &Env, count: u64) {
    env.storage().instance().set(&TASK_COUNTER, &count);
}

pub fn increment_task_counter(env: &Env) -> u64 {
    let count = get_task_counter(env) + 1;
    set_task_counter(env, count);
    count
}

pub fn get_submission_counter(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&SUBMISSION_COUNTER)
        .unwrap_or(0)
}

pub fn set_submission_counter(env: &Env, count: u64) {
    env.storage().instance().set(&SUBMISSION_COUNTER, &count);
}

pub fn increment_submission_counter(env: &Env) -> u64 {
    let count = get_submission_counter(env) + 1;
    set_submission_counter(env, count);
    count
}

pub fn get_dispute_counter(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DISPUTE_COUNTER)
        .unwrap_or(0)
}

pub fn increment_dispute_counter(env: &Env) -> u64 {
    let count = get_dispute_counter(env) + 1;
    env.storage().instance().set(&DISPUTE_COUNTER, &count);
    count
}

// Config
pub fn get_dispute_resolver(env: &Env) -> Address {
    env.storage().instance().get(&DISPUTE_RESOLVER).unwrap()
}

pub fn set_dispute_resolver(env: &Env, address: &Address) {
    env.storage().instance().set(&DISPUTE_RESOLVER, address);
}

pub fn get_admin(env: &Env) -> Address {
    env.storage().instance().get(&ADMIN).unwrap()
}

pub fn set_admin(env: &Env, address: &Address) {
    env.storage().instance().set(&ADMIN, address);
}


/// Returns the configurable dispute resolution period in seconds.
pub fn get_resolution_period(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DISPUTE_RESOLUTION_PERIOD)
        .unwrap_or(DEFAULT_RESOLUTION_PERIOD)
}

/// Sets the dispute resolution period (admin-only enforcement is in the caller).
pub fn set_resolution_period(env: &Env, period: u64) {
    env.storage()
        .instance()
        .set(&DISPUTE_RESOLUTION_PERIOD, &period);
}

/// Returns the review period (seconds) for a task, or the default if unset.
pub fn get_review_period(env: &Env, task_id: u64) -> u64 {
    let key = (REVIEW_PERIOD, task_id);
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(DEFAULT_REVIEW_PERIOD)
}

/// Sets the review period for a task (validation is in the caller).
pub fn set_review_period(env: &Env, task_id: u64, period: u64) {
    let key = (REVIEW_PERIOD, task_id);
    env.storage().persistent().set(&key, &period);
}

// Pending admin transfer
pub fn get_pending_admin(env: &Env) -> Option<Address> {
    env.storage().instance().get(&"PENDING_ADMIN")
}

pub fn set_pending_admin(env: &Env, address: &Address) {
    env.storage().instance().set(&"PENDING_ADMIN", address);
}

pub fn clear_pending_admin(env: &Env) {
    env.storage().instance().remove(&"PENDING_ADMIN");
}

// API credential storage
pub fn get_api_credentials(env: &Env, organization: &Address) -> Vec<ApiCredential> {
    let key = ("API_KEYS", organization);
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(env))
}

pub fn set_api_credentials(env: &Env, organization: &Address, credentials: &Vec<ApiCredential>) {
    let key = ("API_KEYS", organization);
    env.storage().persistent().set(&key, credentials);
}

pub fn get_api_rotation_history(env: &Env, organization: &Address) -> Vec<ApiCredentialRotation> {
    let key = ("API_ROT", organization);
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(env))
}

pub fn set_api_rotation_history(
    env: &Env,
    organization: &Address,
    history: &Vec<ApiCredentialRotation>,
) {
    let key = ("API_ROT", organization);
    env.storage().persistent().set(&key, history);
}

pub fn increment_api_key_counter(env: &Env) -> u64 {
    let count = get_api_key_counter(env) + 1;
    env.storage().instance().set(&API_KEY_COUNTER, &count);
    count
}

pub fn get_api_key_counter(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&API_KEY_COUNTER)
        .unwrap_or(0)
}

// Task cancellation acknowledgement storage (#1333)
pub fn has_cancellation_ack(env: &Env, task_id: u64, contributor: &Address) -> bool {
    let key = ("CANCEL_ACK", task_id, contributor);
    env.storage().persistent().has(&key)
}

pub fn set_cancellation_ack(env: &Env, task_id: u64, contributor: &Address, timestamp: u64) {
    let key = ("CANCEL_ACK", task_id, contributor);
    env.storage().persistent().set(&key, &timestamp);

    let list_key = ("TASK_ACKS", task_id);
    let mut acknowledgements = get_task_acknowledgements(env, task_id);
    acknowledgements.push_back(contributor.clone());
    env.storage().persistent().set(&list_key, &acknowledgements);
}

pub fn get_task_acknowledgements(env: &Env, task_id: u64) -> Vec<Address> {
    let key = ("TASK_ACKS", task_id);
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(env))
}

// Task participation eligibility storage (#1334)
pub fn get_task_eligibility(env: &Env, task_id: u64) -> TaskEligibility {
    let key = ("TASK_ELIG", task_id);
    env.storage().persistent().get(&key).unwrap()
}

pub fn set_task_eligibility(env: &Env, task_id: u64, eligibility: &TaskEligibility) {
    let key = ("TASK_ELIG", task_id);
    env.storage().persistent().set(&key, eligibility);
}

// Task reference number storage (#1348)
pub fn get_task_reference(env: &Env, task_id: u64) -> String {
    let key = ("TASK_REF", task_id);
    env.storage().persistent().get(&key).unwrap()
}

pub fn set_task_reference(env: &Env, task_id: u64, reference: &String) {
    let key = ("TASK_REF", task_id);
    env.storage().persistent().set(&key, reference);
}

pub fn get_task_id_by_reference(env: &Env, reference: &String) -> Option<u64> {
    let key = ("REF_TASK", reference);
    env.storage().persistent().get(&key)
}

pub fn set_task_id_by_reference(env: &Env, reference: &String, task_id: u64) {
    let key = ("REF_TASK", reference);
    env.storage().persistent().set(&key, &task_id);
}

pub fn reference_exists(env: &Env, reference: &String) -> bool {
    let key = ("REF_TASK", reference);
    env.storage().persistent().has(&key)
}

pub fn get_task_reference_counter(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&"TASK_REF_CNT")
        .unwrap_or(0)
}

pub fn increment_task_reference_counter(env: &Env) -> u64 {
    let count = get_task_reference_counter(env) + 1;
    env.storage().instance().set(&"TASK_REF_CNT", &count);
    count
/// Paginates an organization's API credentials in ascending order.
pub fn get_api_credentials_page(
    env: &Env,
    organization: &Address,
    cursor: Option<u64>,
    limit: u32,
) -> Result<Page<ApiCredential>, u32> {
    let limit = validate_limit(limit)?;
    let all = get_api_credentials(env, organization);
    let total = all.len() as u64;

    let start = match cursor {
        None => 0u64,
        Some(c) => {
            if c >= total {
                return Err(ERR_INVALID_CURSOR);
            }
            c
        }
    };

    let mut items: Vec<ApiCredential> = Vec::new(env);
    if total == 0 {
        return Ok(Page {
            items,
            next_cursor: None,
        });
    }

    let end = core::cmp::min(total, start.saturating_add(limit as u64));
    let mut idx = start;
    while idx < end {
        items.push_back(all.get(idx as u32).unwrap());
        idx += 1;
    }

    let next_cursor = if end < total { Some(end) } else { None };
    Ok(Page { items, next_cursor })
}

/// Paginates an organization's API credential rotation history in ascending order.
pub fn get_api_rotation_history_page(
    env: &Env,
    organization: &Address,
    cursor: Option<u64>,
    limit: u32,
) -> Result<Page<ApiCredentialRotation>, u32> {
    let limit = validate_limit(limit)?;
    let all = get_api_rotation_history(env, organization);
    let total = all.len() as u64;

    let start = match cursor {
        None => 0u64,
        Some(c) => {
            if c >= total {
                return Err(ERR_INVALID_CURSOR);
            }
            c
        }
    };

    let mut items: Vec<ApiCredentialRotation> = Vec::new(env);
    if total == 0 {
        return Ok(Page {
            items,
            next_cursor: None,
        });
    }

    let end = core::cmp::min(total, start.saturating_add(limit as u64));
    let mut idx = start;
    while idx < end {
        items.push_back(all.get(idx as u32).unwrap());
        idx += 1;
    }

    let next_cursor = if end < total { Some(end) } else { None };
    Ok(Page { items, next_cursor })
}
