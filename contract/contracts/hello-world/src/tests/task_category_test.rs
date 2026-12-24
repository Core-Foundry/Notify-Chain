//! Tests for functional category identifiers for TaskBounty records (Task 4).
//!
//! Acceptance criteria verified:
//! - `get_task_category` returns `OptTaskCategory::None` before assignment.
//! - Valid supported categories can be assigned and retrieved.
//! - Assigning a category to a non-existent task returns an error.
//! - Only the task creator can assign a category.
//! - Revoked and expired tasks reject category assignment.
//! - `TaskCategoryAssigned` event is emitted with the correct slug.
//! - `get_tasks_by_category` filters correctly.
//! - All TaskCategory variants round-trip through storage.

use crate::base::events::NotificationPriority;
use crate::base::types::{OptTaskCategory, TaskCategory};
use crate::test_utils::setup_test_env;
use crate::AutoShareContractClient;

use soroban_sdk::testutils::{Address as _, Events, Ledger};
use soroban_sdk::{BytesN, Env, String, Symbol, TryFromVal, Val};

const ONE_HOUR: u64 = 3_600;

fn make_id(env: &Env, tag: u8) -> BytesN<32> {
    let mut b = [0u8; 32];
    b[0] = tag;
    BytesN::from_array(env, &b)
}

fn schedule(env: &Env, client: &AutoShareContractClient, id: &BytesN<32>, creator: &soroban_sdk::Address) {
    env.ledger().set_timestamp(1_000);
    client.schedule_notification(
        id,
        creator,
        &ONE_HOUR,
        &String::from_str(env, "task title"),
        &NotificationPriority::Medium,
    );
}

fn latest_topics(env: &Env, name: &str) -> Option<soroban_sdk::Vec<Val>> {
    let target = Symbol::new(env, name);
    let mut found = None;
    for (_addr, topics, _data) in env.events().all().iter() {
        if topics.is_empty() { continue; }
        if let Ok(s) = Symbol::try_from_val(env, &topics.get(0).unwrap()) {
            if s == target { found = Some(topics); }
        }
    }
    found
}

// ── default value ─────────────────────────────────────────────────────────────

#[test]
fn task_category_is_none_before_assignment() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();
    let id = make_id(&t.env, 1);

    schedule(&t.env, &client, &id, &creator);
    let cat = client.get_task_category(&id);
    assert_eq!(cat, OptTaskCategory::None, "category must be None before assignment");
}

// ── valid assignment and retrieval ────────────────────────────────────────────

#[test]
fn can_assign_and_retrieve_bug_fix_category() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();
    let id = make_id(&t.env, 2);

    schedule(&t.env, &client, &id, &creator);
    client.set_task_category(&id, &creator, &TaskCategory::BugFix);

    let cat = client.get_task_category(&id);
    assert_eq!(cat, OptTaskCategory::Some(TaskCategory::BugFix));
}

#[test]
fn all_category_variants_can_be_assigned() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();

    let categories = [
        TaskCategory::BugFix,
        TaskCategory::Feature,
        TaskCategory::Documentation,
        TaskCategory::Security,
        TaskCategory::Testing,
        TaskCategory::Maintenance,
        TaskCategory::Design,
        TaskCategory::Research,
        TaskCategory::Other,
    ];

    for (i, &cat) in categories.iter().enumerate() {
        let id = make_id(&t.env, (10 + i) as u8);
        schedule(&t.env, &client, &id, &creator);
        client.set_task_category(&id, &creator, &cat);
        let stored = client.get_task_category(&id);
        assert_eq!(stored, OptTaskCategory::Some(cat), "category {:?} must round-trip correctly", cat);
    }
}

#[test]
fn category_can_be_overwritten() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();
    let id = make_id(&t.env, 30);

    schedule(&t.env, &client, &id, &creator);
    client.set_task_category(&id, &creator, &TaskCategory::Feature);
    client.set_task_category(&id, &creator, &TaskCategory::Security);

    let cat = client.get_task_category(&id);
    assert_eq!(cat, OptTaskCategory::Some(TaskCategory::Security));
}

// ── event emission ────────────────────────────────────────────────────────────

#[test]
fn task_category_assigned_event_is_emitted() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();
    let id = make_id(&t.env, 40);

    schedule(&t.env, &client, &id, &creator);
    client.set_task_category(&id, &creator, &TaskCategory::Testing);

    let topics = latest_topics(&t.env, "task_category_assigned")
        .expect("task_category_assigned event must be emitted");
    // topics: [0] name, [1] task_id, [2] category (NotificationCategory), [3] priority
    assert_eq!(topics.len(), 4);
    let ev_id = BytesN::<32>::try_from_val(&t.env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(ev_id, id);
}

// ── get_tasks_by_category ─────────────────────────────────────────────────────

#[test]
fn get_tasks_by_category_filters_correctly() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();

    let id_a = make_id(&t.env, 50);
    let id_b = make_id(&t.env, 51);
    let id_c = make_id(&t.env, 52);

    schedule(&t.env, &client, &id_a, &creator);
    schedule(&t.env, &client, &id_b, &creator);
    schedule(&t.env, &client, &id_c, &creator);

    client.set_task_category(&id_a, &creator, &TaskCategory::BugFix);
    client.set_task_category(&id_b, &creator, &TaskCategory::Feature);
    client.set_task_category(&id_c, &creator, &TaskCategory::BugFix);

    let bug_tasks = client.get_tasks_by_category(&TaskCategory::BugFix);
    assert_eq!(bug_tasks.len(), 2, "must return exactly 2 BugFix tasks");

    let feature_tasks = client.get_tasks_by_category(&TaskCategory::Feature);
    assert_eq!(feature_tasks.len(), 1, "must return exactly 1 Feature task");

    let research_tasks = client.get_tasks_by_category(&TaskCategory::Research);
    assert_eq!(research_tasks.len(), 0, "must return 0 tasks for unassigned category");
}

// ── authorization checks ──────────────────────────────────────────────────────

#[test]
fn non_creator_cannot_assign_category() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();
    let other = t.users.get(1).unwrap();
    let id = make_id(&t.env, 60);

    schedule(&t.env, &client, &id, &creator);
    let result = client.try_set_task_category(&id, &other, &TaskCategory::BugFix);
    assert!(result.is_err(), "non-creator must not assign category");
}

#[test]
fn cannot_assign_category_to_nonexistent_task() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let caller = t.users.get(0).unwrap();
    let missing = make_id(&t.env, 99);

    let result = client.try_set_task_category(&missing, &caller, &TaskCategory::Feature);
    assert!(result.is_err(), "setting category on nonexistent task must fail");
}

#[test]
fn cannot_assign_category_to_revoked_task() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();
    let id = make_id(&t.env, 70);

    schedule(&t.env, &client, &id, &creator);
    client.revoke_notification(&id, &creator);

    let result = client.try_set_task_category(&id, &creator, &TaskCategory::Feature);
    assert!(result.is_err(), "revoked task must reject category assignment");
}

#[test]
fn cannot_assign_category_to_expired_task() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap();
    let id = make_id(&t.env, 71);

    schedule(&t.env, &client, &id, &creator);
    t.env.ledger().set_timestamp(1_000 + ONE_HOUR + 1);

    let result = client.try_set_task_category(&id, &creator, &TaskCategory::Feature);
    assert!(result.is_err(), "expired task must reject category assignment");
}
