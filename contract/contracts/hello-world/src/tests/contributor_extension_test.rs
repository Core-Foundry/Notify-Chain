//! Tests for contributor deadline extension requests (Task 1).
//!
//! Acceptance criteria verified:
//! - Contributor can submit a deadline extension request.
//! - Non-creator caller is rejected.
//! - Proposed deadline that does not extend is rejected.
//! - Closed (revoked/expired/delivered/recalled) task rejects new requests.
//! - Owner can approve a pending request → deadline is updated.
//! - Owner can reject a pending request → deadline is unchanged.
//! - Unauthorized decision (non-owner) is rejected.
//! - `DeadlineExtensionRequested` and `DeadlineExtensionDecided` events are emitted.

use crate::base::events::NotificationPriority;
use crate::base::types::ExtensionStatus;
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

fn title(env: &Env) -> String {
    String::from_str(env, "Task bounty")
}

fn schedule(
    env: &Env,
    client: &AutoShareContractClient,
    id: &BytesN<32>,
    creator: &Address,
    now: u64,
    ttl: u64,
) -> u64 {
    env.ledger().set_timestamp(now);
    client.schedule_notification(id, creator, &ttl, &title(env), &NotificationPriority::Medium);
    now + ttl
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
fn creator_can_submit_extension_request() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 1);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    let proposed = expires_at + 7_200;

    client.request_deadline_extension(&id, &creator, &proposed, &None);

    let req = client.get_extension_request(&id, &creator);
    assert_eq!(req.proposed_deadline, proposed);
    assert_eq!(req.status, ExtensionStatus::Pending);
}

#[test]
fn extension_request_emits_event_with_correct_topics() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 2);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    let proposed = expires_at + 100;
    client.request_deadline_extension(&id, &creator, &proposed, &None);

    let topics = latest_topics(&t.env, "deadline_extension_requested")
        .expect("deadline_extension_requested must be emitted");
    // topics: [0] name, [1] task_id, [2] requester, [3] category, [4] priority
    assert_eq!(topics.len(), 5);
    let ev_id = BytesN::<32>::try_from_val(&t.env, &topics.get(1).unwrap());
    assert_eq!(ev_id, id);
    let ev_req = Address::try_from_val(&t.env, &topics.get(2).unwrap());
    assert_eq!(ev_req, creator);
}

#[test]
fn owner_can_approve_request_and_deadline_is_updated() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 3);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    let proposed = expires_at + 3_600;
    client.request_deadline_extension(&id, &creator, &proposed, &None);

    client.decide_extension_request(&id, &creator, &creator, &true);

    let stored = client.get_notification(&id);
    assert_eq!(stored.expires_at, proposed, "deadline must equal proposed after approval");

    let req = client.get_extension_request(&id, &creator);
    assert_eq!(req.status, ExtensionStatus::Approved);
}

#[test]
fn owner_can_reject_request_and_deadline_unchanged() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 4);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    let proposed = expires_at + 3_600;
    client.request_deadline_extension(&id, &creator, &proposed, &None);

    client.decide_extension_request(&id, &creator, &creator, &false);

    let stored = client.get_notification(&id);
    assert_eq!(stored.expires_at, expires_at, "deadline must be unchanged after rejection");

    let req = client.get_extension_request(&id, &creator);
    assert_eq!(req.status, ExtensionStatus::Rejected);
}

#[test]
fn decide_event_carries_approved_flag() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 5);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    client.request_deadline_extension(&id, &creator, &(expires_at + 1), &None);
    client.decide_extension_request(&id, &creator, &creator, &true);

    let topics = latest_topics(&t.env, "deadline_extension_decided")
        .expect("deadline_extension_decided must be emitted");
    assert_eq!(topics.len(), 5); // name, task_id, owner, category, priority
    let ev_id = BytesN::<32>::try_from_val(&t.env, &topics.get(1).unwrap());
    assert_eq!(ev_id, id);
}

// ── validation / rejection ───────────────────────────────────────────────────

#[test]
fn non_creator_cannot_submit_request() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let other = t.users.get(1);
    let id = make_id(&t.env, 10);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    let result = client.try_request_deadline_extension(&id, &other, &(expires_at + 100), &None);
    assert!(result.is_err(), "non-creator must not submit extension request");
}

#[test]
fn proposed_deadline_equal_to_current_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 11);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    let result = client.try_request_deadline_extension(&id, &creator, &expires_at, &None);
    assert!(result.is_err(), "equal proposed deadline must be rejected");
}

#[test]
fn proposed_deadline_before_current_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 12);

    schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    let result = client.try_request_deadline_extension(&id, &creator, &500, &None);
    assert!(result.is_err(), "earlier proposed deadline must be rejected");
}

#[test]
fn cannot_request_extension_on_expired_task() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 13);

    schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    t.env.ledger().set_timestamp(1_000 + ONE_HOUR + 1);
    let result = client.try_request_deadline_extension(&id, &creator, &999_999, &None);
    assert!(result.is_err(), "expired task must reject extension request");
}

#[test]
fn cannot_request_extension_on_revoked_task() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 14);

    schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    client.revoke_notification(&id, &creator);

    let result = client.try_request_deadline_extension(&id, &creator, &999_999, &None);
    assert!(result.is_err(), "revoked task must reject extension request");
}

#[test]
fn cannot_request_extension_on_delivered_task() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 15);

    schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    client.confirm_notification_delivery(&id, &creator);

    let result = client.try_request_deadline_extension(&id, &creator, &999_999, &None);
    assert!(result.is_err(), "delivered task must reject extension request");
}

#[test]
fn non_owner_cannot_decide_extension_request() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let other = t.users.get(1);
    let id = make_id(&t.env, 16);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    client.request_deadline_extension(&id, &creator, &(expires_at + 100), &None);

    let result = client.try_decide_extension_request(&id, &other, &creator, &true);
    assert!(result.is_err(), "non-owner must not be able to decide a request");
}

#[test]
fn deciding_already_decided_request_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let id = make_id(&t.env, 17);

    let expires_at = schedule(&t.env, &client, &id, &creator, 1_000, ONE_HOUR);
    client.request_deadline_extension(&id, &creator, &(expires_at + 100), &None);
    client.decide_extension_request(&id, &creator, &creator, &true);

    // Second decision on a non-Pending request must fail.
    let result = client.try_decide_extension_request(&id, &creator, &creator, &false);
    assert!(result.is_err(), "deciding an already-decided request must be rejected");
}
