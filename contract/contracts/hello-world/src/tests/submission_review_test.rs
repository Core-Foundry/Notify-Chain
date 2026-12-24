//! Tests for submission records and explicit review status transitions.
//!
//! Acceptance criteria verified:
//! - Submissions start in `Pending` and store their task and submitter.
//! - Only the task owner may advance review status; admin and third parties
//!   are rejected.
//! - Permitted transitions (Pending → UnderReview, Pending → Rejected,
//!   UnderReview → Approved, UnderReview → Rejected) succeed and persist.
//! - Invalid transitions — self-transitions, terminal restarts, and skipping
//!   UnderReview on the approval path — fail with an error.
//! - A `SubmissionReviewStatusChanged` event is emitted for every change.
//! - Submissions cannot be created against closed tasks, duplicate ids are
//!   rejected, and unknown submissions fail lookup/update.

use crate::base::events::NotificationPriority;
use crate::base::types::ReviewStatus;
use crate::test_utils::setup_test_env;
use crate::AutoShareContractClient;

use soroban_sdk::testutils::{Events, Ledger};
use soroban_sdk::{Address, BytesN, Env, String, Symbol, TryFromVal, Val, Vec};

const ONE_HOUR: u64 = 3_600;

fn make_id(env: &Env, tag: u8) -> BytesN<32> {
    let mut bytes = [0u8; 32];
    bytes[0] = tag;
    BytesN::from_array(env, &bytes)
}

fn title(env: &Env) -> String {
    String::from_str(env, "Bounty task")
}

/// Schedules a bounty task at `now` and returns its id.
fn schedule_task(
    env: &Env,
    client: &AutoShareContractClient,
    id: &BytesN<32>,
    creator: &Address,
    now: u64,
) {
    env.ledger().set_timestamp(now);
    client.schedule_notification(
        id,
        creator,
        &ONE_HOUR,
        &title(env),
        &NotificationPriority::Medium,
    );
}

/// Returns the topics of the most recently emitted event matching `event_name`.
fn topics_of(env: &Env, event_name: &str) -> Option<Vec<Val>> {
    let target = Symbol::new(env, event_name);
    let mut found = None;
    for (_addr, topics, _data) in env.events().all().iter() {
        if topics.is_empty() {
            continue;
        }
        if let Ok(name) = Symbol::try_from_val(env, &topics.get(0).unwrap()) {
            if name == target {
                found = Some(topics);
            }
        }
    }
    found
}

// ============================================================================
// Creation and initial status
// ============================================================================

#[test]
fn submission_starts_pending_and_is_retrievable() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 1);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    let submission = make_id(&t.env, 1);
    client.create_submission(&submission, &task, &submitter);

    let record = client.get_submission(&submission);
    assert_eq!(record.task_id, task);
    assert_eq!(record.submitter, submitter);
    assert_eq!(record.status, ReviewStatus::Pending);
    assert_eq!(record.created_at, 1_000);
}

#[test]
fn duplicate_submission_id_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 2);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    let submission = make_id(&t.env, 2);
    client.create_submission(&submission, &task, &submitter);

    let result = client.try_create_submission(&submission, &task, &submitter);
    assert!(result.is_err(), "duplicate submission ids must be rejected");
}

#[test]
fn submission_against_missing_task_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let submitter = t.users.get(0).unwrap().clone();

    let missing_task = make_id(&t.env, 200);
    let submission = make_id(&t.env, 3);

    let result = client.try_create_submission(&submission, &missing_task, &submitter);
    assert!(result.is_err(), "submissions require an existing task");
}

#[test]
fn submission_against_closed_task_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 3);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    // Close the task by confirming delivery, then attempt to submit.
    client.confirm_notification_delivery(&task, &creator);
    let submission = make_id(&t.env, 4);
    let result = client.try_create_submission(&submission, &task, &submitter);
    assert!(result.is_err(), "closed tasks must not accept submissions");
}

// ============================================================================
// Valid transitions
// ============================================================================

#[test]
fn task_owner_can_advance_review_through_permitted_transitions() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 5);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 5);
    client.create_submission(&submission, &task, &submitter);

    client.update_submission_review_status(&submission, &creator, &ReviewStatus::UnderReview);
    let record = client.get_submission(&submission);
    assert_eq!(record.status, ReviewStatus::UnderReview);

    client.update_submission_review_status(&submission, &creator, &ReviewStatus::Approved);
    let record = client.get_submission(&submission);
    assert_eq!(record.status, ReviewStatus::Approved);
}

#[test]
fn early_rejection_from_pending_is_permitted() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 6);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 6);
    client.create_submission(&submission, &task, &submitter);

    client.update_submission_review_status(&submission, &creator, &ReviewStatus::Rejected);
    let record = client.get_submission(&submission);
    assert_eq!(record.status, ReviewStatus::Rejected);
}

#[test]
fn under_review_to_rejected_is_permitted() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(2).unwrap().clone();

    let task = make_id(&t.env, 7);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 7);
    client.create_submission(&submission, &task, &submitter);

    client.update_submission_review_status(&submission, &creator, &ReviewStatus::UnderReview);
    client.update_submission_review_status(&submission, &creator, &ReviewStatus::Rejected);
    let record = client.get_submission(&submission);
    assert_eq!(record.status, ReviewStatus::Rejected);
}

#[test]
fn updated_at_advances_on_status_change() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 8);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 8);
    client.create_submission(&submission, &task, &submitter);

    let before = client.get_submission(&submission);

    t.env.ledger().set_timestamp(2_000);
    client.update_submission_review_status(&submission, &creator, &ReviewStatus::UnderReview);

    let after = client.get_submission(&submission);
    assert!(
        after.updated_at > before.updated_at,
        "updated_at must advance"
    );
}

// ============================================================================
// Invalid transitions
// ============================================================================

#[test]
fn pending_cannot_skip_directly_to_approved() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 9);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 9);
    client.create_submission(&submission, &task, &submitter);

    let result =
        client.try_update_submission_review_status(&submission, &creator, &ReviewStatus::Approved);
    assert!(result.is_err(), "Pending → Approved must be rejected");

    let record = client.get_submission(&submission);
    assert_eq!(
        record.status,
        ReviewStatus::Pending,
        "status must be unchanged"
    );
}

#[test]
fn self_transition_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 10);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 10);
    client.create_submission(&submission, &task, &submitter);

    let result =
        client.try_update_submission_review_status(&submission, &creator, &ReviewStatus::Pending);
    assert!(result.is_err(), "self-transitions must be rejected");
}

#[test]
fn terminal_states_cannot_be_reopened() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(2).unwrap().clone();

    let task = make_id(&t.env, 11);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let approved = make_id(&t.env, 11);
    client.create_submission(&approved, &task, &submitter);
    client.update_submission_review_status(&approved, &creator, &ReviewStatus::UnderReview);
    client.update_submission_review_status(&approved, &creator, &ReviewStatus::Approved);

    let result =
        client.try_update_submission_review_status(&approved, &creator, &ReviewStatus::UnderReview);
    assert!(
        result.is_err(),
        "Approved is terminal and cannot be reopened"
    );

    let rejected = make_id(&t.env, 12);
    client.create_submission(&rejected, &task, &submitter);
    client.update_submission_review_status(&rejected, &creator, &ReviewStatus::Rejected);

    let result =
        client.try_update_submission_review_status(&rejected, &creator, &ReviewStatus::UnderReview);
    assert!(
        result.is_err(),
        "Rejected is terminal and cannot be reopened"
    );
}

#[test]
fn under_review_cannot_return_to_pending() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 13);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 13);
    client.create_submission(&submission, &task, &submitter);
    client.update_submission_review_status(&submission, &creator, &ReviewStatus::UnderReview);

    let result =
        client.try_update_submission_review_status(&submission, &creator, &ReviewStatus::Pending);
    assert!(result.is_err(), "UnderReview → Pending must be rejected");
}

// ============================================================================
// Authorization
// ============================================================================

#[test]
fn admin_cannot_update_review_status() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 14);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 14);
    client.create_submission(&submission, &task, &submitter);

    let result = client.try_update_submission_review_status(
        &submission,
        &t.admin,
        &ReviewStatus::UnderReview,
    );
    assert!(result.is_err(), "admin must not override review status");
}

#[test]
fn submitter_cannot_update_own_review_status() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 15);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 15);
    client.create_submission(&submission, &task, &submitter);

    let result = client.try_update_submission_review_status(
        &submission,
        &submitter,
        &ReviewStatus::Approved,
    );
    assert!(
        result.is_err(),
        "submitter must not review their own submission"
    );
}

#[test]
fn unknown_submission_cannot_be_updated() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let caller = t.users.get(0).unwrap().clone();

    let missing = make_id(&t.env, 201);
    let result =
        client.try_update_submission_review_status(&missing, &caller, &ReviewStatus::UnderReview);
    assert!(result.is_err(), "unknown submissions must fail updates");

    let lookup = client.try_get_submission(&missing);
    assert!(lookup.is_err(), "unknown submissions must fail lookup");
}

// ============================================================================
// Events
// ============================================================================

#[test]
fn submission_created_event_is_emitted() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 16);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 16);
    client.create_submission(&submission, &task, &submitter);

    // Topics: [0] name, [1] submitter, [2] category, [3] priority.
    let topics =
        topics_of(&t.env, "submission_created").expect("submission_created event must be emitted");
    assert_eq!(topics.len(), 4);

    let topic_submitter = Address::try_from_val(&t.env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(topic_submitter, submitter, "topic[1] must be the submitter");
}

#[test]
fn review_status_change_event_carries_submission_and_reviewer() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let submitter = t.users.get(2).unwrap().clone();

    let task = make_id(&t.env, 17);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let submission = make_id(&t.env, 17);
    client.create_submission(&submission, &task, &submitter);

    client.update_submission_review_status(&submission, &creator, &ReviewStatus::UnderReview);

    // Topics: [0] name, [1] submission_id, [2] reviewer, [3] category, [4] priority.
    let topics = topics_of(&t.env, "submission_review_status_changed")
        .expect("submission_review_status_changed event must be emitted");
    assert_eq!(topics.len(), 5);

    let topic_submission = BytesN::<32>::try_from_val(&t.env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(
        topic_submission, submission,
        "topic[1] must be the submission id"
    );

    let topic_reviewer = Address::try_from_val(&t.env, &topics.get(2).unwrap()).unwrap();
    assert_eq!(
        topic_reviewer, creator,
        "topic[2] must be the reviewing owner"
    );
}
