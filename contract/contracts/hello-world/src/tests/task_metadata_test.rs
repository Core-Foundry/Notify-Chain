//! Tests for authorized bounty-task metadata updates.
//!
//! Acceptance criteria verified:
//! - The task owner can update description and supporting custom fields.
//! - Updated metadata is persisted and retrievable via `get_task_metadata`.
//! - Unauthorized callers (admin, third parties, submitter-like outsiders)
//!   are rejected.
//! - Immutable task properties (id, creator, priority, deadlines, lifecycle
//!   state) are untouched by metadata updates.
//! - A `TaskMetadataUpdated` event is emitted on success.
//! - Unknown tasks fail both update and lookup.

use crate::base::events::NotificationPriority;
use crate::test_utils::setup_test_env;
use crate::AutoShareContractClient;

use soroban_sdk::testutils::{Events, Ledger};
use soroban_sdk::{Address, BytesN, Env, Map, String, Symbol, TryFromVal, Val, Vec};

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
// Owner updates and retrieval
// ============================================================================

#[test]
fn owner_can_update_and_retrieve_metadata() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();

    let task = make_id(&t.env, 1);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    let mut fields = Map::new(&t.env);
    fields.set(
        String::from_str(&t.env, "repo"),
        String::from_str(&t.env, "notify-chain"),
    );

    t.env.ledger().set_timestamp(2_000);
    client.update_task_metadata(
        &task,
        &creator,
        &String::from_str(&t.env, "Corrected spec"),
        &fields,
    );

    let stored = client.get_task_metadata(&task);
    assert_eq!(stored.task_id, task);
    assert_eq!(
        stored.description,
        String::from_str(&t.env, "Corrected spec")
    );
    assert_eq!(
        stored.custom_fields.get(String::from_str(&t.env, "repo")),
        Some(String::from_str(&t.env, "notify-chain"))
    );
    assert_eq!(stored.updated_at, 2_000);
}

#[test]
fn owner_can_replace_metadata_with_a_second_update() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();

    let task = make_id(&t.env, 2);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    client.update_task_metadata(
        &task,
        &creator,
        &String::from_str(&t.env, "first"),
        &Map::new(&t.env),
    );
    client.update_task_metadata(
        &task,
        &creator,
        &String::from_str(&t.env, "second"),
        &Map::new(&t.env),
    );

    let stored = client.get_task_metadata(&task);
    assert_eq!(stored.description, String::from_str(&t.env, "second"));
}

#[test]
fn unset_metadata_returns_a_default_record() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();

    let task = make_id(&t.env, 3);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    let stored = client.get_task_metadata(&task);
    assert_eq!(stored.task_id, task);
    assert_eq!(stored.description, String::from_str(&t.env, ""));
    assert_eq!(stored.custom_fields.len(), 0);
    assert_eq!(stored.updated_at, 0);
}

// ============================================================================
// Authorization
// ============================================================================

#[test]
fn admin_cannot_update_task_metadata() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();

    let task = make_id(&t.env, 4);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    let result = client.try_update_task_metadata(
        &task,
        &t.admin,
        &String::from_str(&t.env, "admin edit"),
        &Map::new(&t.env),
    );
    assert!(
        result.is_err(),
        "admin must not be able to edit task metadata"
    );
}

#[test]
fn third_party_cannot_update_task_metadata() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let other = t.users.get(1).unwrap().clone();

    let task = make_id(&t.env, 5);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    let result = client.try_update_task_metadata(
        &task,
        &other,
        &String::from_str(&t.env, "outsider edit"),
        &Map::new(&t.env),
    );
    assert!(result.is_err(), "only the task owner may edit metadata");

    // Nothing was persisted by the rejected call.
    let stored = client.get_task_metadata(&task);
    assert_eq!(stored.updated_at, 0, "rejected updates must not persist");
}

// ============================================================================
// Immutability of task properties
// ============================================================================

#[test]
fn metadata_update_never_touches_immutable_task_properties() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();

    let task = make_id(&t.env, 6);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    let before = client.get_notification(&task);

    client.update_task_metadata(
        &task,
        &creator,
        &String::from_str(&t.env, "corrected description"),
        &Map::new(&t.env),
    );

    let after = client.get_notification(&task);
    assert_eq!(after.id, before.id, "task id is immutable");
    assert_eq!(after.creator, before.creator, "task creator is immutable");
    assert_eq!(
        after.priority, before.priority,
        "task priority is immutable"
    );
    assert_eq!(
        after.created_at, before.created_at,
        "created_at is immutable"
    );
    assert_eq!(
        after.expires_at, before.expires_at,
        "deadlines are immutable"
    );
    assert_eq!(
        after.title, before.title,
        "scheduled title is immutable here"
    );
    assert_eq!(
        after.delivered, before.delivered,
        "lifecycle flags are immutable"
    );
    assert_eq!(
        after.revoked_by, before.revoked_by,
        "revocation state is immutable"
    );
    assert_eq!(
        after.recalled_at, before.recalled_at,
        "recall state is immutable"
    );
}

#[test]
fn closed_tasks_reject_metadata_updates() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();

    let task = make_id(&t.env, 7);
    schedule_task(&t.env, &client, &task, &creator, 1_000);
    client.confirm_notification_delivery(&task, &creator);

    let result = client.try_update_task_metadata(
        &task,
        &creator,
        &String::from_str(&t.env, "late edit"),
        &Map::new(&t.env),
    );
    assert!(
        result.is_err(),
        "delivered (closed) tasks reject metadata edits"
    );
}

#[test]
fn unknown_task_fails_update_and_lookup() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let caller = t.users.get(0).unwrap().clone();

    let missing = make_id(&t.env, 202);
    let result = client.try_update_task_metadata(
        &missing,
        &caller,
        &String::from_str(&t.env, "edit"),
        &Map::new(&t.env),
    );
    assert!(
        result.is_err(),
        "unknown tasks must reject metadata updates"
    );

    let lookup = client.try_get_task_metadata(&missing);
    assert!(lookup.is_err(), "unknown tasks must fail metadata lookup");
}

// ============================================================================
// Events
// ============================================================================

#[test]
fn task_metadata_updated_event_carries_task_and_updater() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();

    let task = make_id(&t.env, 8);
    schedule_task(&t.env, &client, &task, &creator, 1_000);

    client.update_task_metadata(
        &task,
        &creator,
        &String::from_str(&t.env, "event check"),
        &Map::new(&t.env),
    );

    // Topics: [0] name, [1] task_id, [2] updater, [3] category, [4] priority.
    let topics = topics_of(&t.env, "task_metadata_updated")
        .expect("task_metadata_updated event must be emitted");
    assert_eq!(topics.len(), 5);

    let topic_task = BytesN::<32>::try_from_val(&t.env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(topic_task, task, "topic[1] must be the task id");

    let topic_updater = Address::try_from_val(&t.env, &topics.get(2).unwrap()).unwrap();
    assert_eq!(
        topic_updater, creator,
        "topic[2] must be the updating owner"
    );
}
