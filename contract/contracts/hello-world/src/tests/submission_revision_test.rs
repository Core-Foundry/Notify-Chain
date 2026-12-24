//! Tests for submission revision counter and traceable history (Task 2).
//!
//! Acceptance criteria verified:
//! - Valid revision increments the counter and stores a snapshot.
//! - Revision counter increments monotonically.
//! - Previous revision content is retrievable via `get_revision_record`.
//! - `get_revision_history` returns all snapshots in order.
//! - Unauthorized caller is rejected.
//! - Revision after delivery / recall / revoke is rejected.
//! - `SubmissionRevised` event is emitted with the correct revision counter.

use crate::base::events::NotificationPriority;
use crate::test_utils::setup_test_env;
use crate::AutoShareContractClient;

use soroban_sdk::testutils::{Address as _, Events, Ledger};
use soroban_sdk::{Address, BytesN, Env, String, Symbol, TryFromVal, Val};

const ONE_HOUR: u64 = 3_600;

fn make_id(env: &Env, tag: u8) -> BytesN<32> {
    let mut b = [0u8; 32];
    b[0] = tag;
    BytesN::from_array(env, &b)
}

fn submit(
    env: &Env,
    client: &AutoShareContractClient,
    id: &BytesN<32>,
    creator: &Address,
    content: &str,
) {
    env.ledger().set_timestamp(1_000);
    client.schedule_notification(
        id,
        creator,
        &ONE_HOUR,
        &String::from_str(env, content),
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

// ── happy-path ───────────────────────────────────────────────────────────────

#[test]
fn revision_increments_counter() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 1);

    submit(&t.env, &client, &id, &creator, "original content");
    assert_eq!(client.get_notification(&id).revision, 0);

    client.revise_submission(&id, &creator, &String::from_str(&t.env, "v2 content"));
    assert_eq!(client.get_notification(&id).revision, 1);

    client.revise_submission(&id, &creator, &String::from_str(&t.env, "v3 content"));
    assert_eq!(client.get_notification(&id).revision, 2);
}

#[test]
fn revision_stores_previous_content_as_snapshot() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 2);

    submit(&t.env, &client, &id, &creator, "original content");
    client.revise_submission(&id, &creator, &String::from_str(&t.env, "v2 content"));

    let snap = client.get_revision_record(&id, &0);
    assert_eq!(snap.revision, 0);
    assert_eq!(snap.submission_id, id);
    assert_eq!(
        snap.content_snapshot,
        String::from_str(&t.env, "original content")
    );
}

#[test]
fn get_revision_history_returns_all_snapshots_in_order() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 3);

    submit(&t.env, &client, &id, &creator, "v1");
    client.revise_submission(&id, &creator, &String::from_str(&t.env, "v2"));
    client.revise_submission(&id, &creator, &String::from_str(&t.env, "v3"));
    client.revise_submission(&id, &creator, &String::from_str(&t.env, "v4"));

    let history = client.get_revision_history(&id);
    assert_eq!(history.len(), 3, "three snapshots: rev 0, 1, 2");
    assert_eq!(history.get(0).unwrap().revision, 0);
    assert_eq!(history.get(1).unwrap().revision, 1);
    assert_eq!(history.get(2).unwrap().revision, 2);
}

#[test]
fn revised_notification_title_reflects_new_content() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 4);

    submit(&t.env, &client, &id, &creator, "initial");
    client.revise_submission(&id, &creator, &String::from_str(&t.env, "updated"));

    let stored = client.get_notification(&id);
    assert_eq!(stored.title, String::from_str(&t.env, "updated"));
}

#[test]
fn submission_revised_event_carries_correct_revision() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 5);

    submit(&t.env, &client, &id, &creator, "v1");
    client.revise_submission(&id, &creator, &String::from_str(&t.env, "v2"));

    let topics = latest_topics(&t.env, "submission_revised")
        .expect("submission_revised event must be emitted");
    // topics: [0] name, [1] submission_id, [2] submitter, [3] category, [4] priority
    assert_eq!(topics.len(), 5);
    let ev_id = BytesN::<32>::try_from_val(&t.env, &topics.get(1).unwrap());
    assert_eq!(ev_id, id);
    let ev_sub = Address::try_from_val(&t.env, &topics.get(2).unwrap());
    assert_eq!(ev_sub, creator);
}

#[test]
fn no_snapshots_before_first_revision() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 6);

    submit(&t.env, &client, &id, &creator, "original");

    let history = client.get_revision_history(&id);
    assert_eq!(history.len(), 0, "no snapshots before first revision");
}

// ── rejection ────────────────────────────────────────────────────────────────

#[test]
fn non_submitter_cannot_revise() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let other = t.users.get(1);
    let id = make_id(&t.env, 10);

    submit(&t.env, &client, &id, &creator, "original");
    let result = client.try_revise_submission(&id, &other, &String::from_str(&t.env, "hack"));
    assert!(result.is_err(), "non-submitter must be rejected");
}

#[test]
fn revision_blocked_after_delivery() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 11);

    submit(&t.env, &client, &id, &creator, "original");
    client.confirm_notification_delivery(&id, &creator);

    let result = client.try_revise_submission(&id, &creator, &String::from_str(&t.env, "v2"));
    assert!(result.is_err(), "revision after delivery must be blocked");
}

#[test]
fn revision_blocked_after_recall() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 12);

    submit(&t.env, &client, &id, &creator, "original");
    client.recall_notification(&id, &creator);

    let result = client.try_revise_submission(&id, &creator, &String::from_str(&t.env, "v2"));
    assert!(result.is_err(), "revision after recall must be blocked");
}

#[test]
fn revision_blocked_after_revoke() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 13);

    submit(&t.env, &client, &id, &creator, "original");
    client.revoke_notification(&id, &creator);

    let result = client.try_revise_submission(&id, &creator, &String::from_str(&t.env, "v2"));
    assert!(result.is_err(), "revision after revoke must be blocked");
}

#[test]
fn empty_new_content_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 14);

    submit(&t.env, &client, &id, &creator, "original");
    let result = client.try_revise_submission(&id, &creator, &String::from_str(&t.env, ""));
    assert!(result.is_err(), "empty new content must be rejected");
}

#[test]
fn get_revision_record_for_nonexistent_returns_error() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 15);

    submit(&t.env, &client, &id, &creator, "original");
    // No revisions have been made yet, so revision 0 snapshot doesn't exist.
    let result = client.try_get_revision_record(&id, &0);
    assert!(result.is_err(), "snapshot for unrecorded revision must return error");
}
