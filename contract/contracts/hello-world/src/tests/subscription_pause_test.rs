//! Tests for pausing and resuming AutoShare subscriptions.
//!
//! Verified here:
//! 1. A subscription can be paused and resumed, and each step emits an event.
//! 2. Billing while paused: remaining usages are kept, cannot be consumed,
//!    and become consumable again after resume.
//! 3. Pausing leaves group details and payment history untouched.
//! 4. Edge cases: double pause, resume when not paused, non-member caller,
//!    cancelled group, paused contract, cancel while paused.

use crate::base::errors::Error;
use crate::test_utils::{create_test_group, setup_test_env, TestEnv};
use crate::AutoShareContractClient;

use soroban_sdk::testutils::{Address as _, Events};
use soroban_sdk::{Address, BytesN, Symbol, TryFromVal, Vec};

fn event_emitted(env: &soroban_sdk::Env, event_name: &str) -> bool {
    let target = Symbol::new(env, event_name);
    env.events().all().iter().any(|(_addr, topics, _data)| {
        !topics.is_empty()
            && Symbol::try_from_val(env, &topics.get(0).unwrap())
                .map(|name| name == target)
                .unwrap_or(false)
    })
}

fn setup_group(usages: u32) -> (TestEnv, Address, BytesN<32>) {
    let test_env = setup_test_env();
    let creator = test_env.users.get(0).unwrap().clone();
    let token = test_env.mock_tokens.get(0).unwrap().clone();
    let id = create_test_group(
        &test_env.env,
        &test_env.autoshare_contract,
        &creator,
        &Vec::new(&test_env.env),
        usages,
        &token,
    );
    (test_env, creator, id)
}

#[test]
fn test_pause_and_resume_emit_events() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    client.pause_subscription(&id, &creator);
    assert!(client.is_subscription_paused(&id));
    assert!(event_emitted(&test_env.env, "subscription_paused"));

    client.resume_subscription(&id, &creator);
    assert!(!client.is_subscription_paused(&id));
    assert!(event_emitted(&test_env.env, "subscription_resumed"));
}

#[test]
fn test_pause_keeps_usages_and_history() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    let usages_before = client.get_remaining_usages(&id);
    let paid_before = client.get_total_usages_paid(&id);
    let history_before = client.get_group_payment_history(&id).len();

    client.pause_subscription(&id, &creator);

    assert_eq!(client.get_remaining_usages(&id), usages_before);
    assert_eq!(client.get_total_usages_paid(&id), paid_before);
    assert_eq!(client.get_group_payment_history(&id).len(), history_before);
    assert!(client.get(&id).is_active);
}

#[test]
fn test_paused_subscription_is_not_active_subscribed() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    assert!(client.is_subscribed(&id, &creator));
    client.pause_subscription(&id, &creator);
    assert!(!client.is_subscribed(&id, &creator));
    client.resume_subscription(&id, &creator);
    assert!(client.is_subscribed(&id, &creator));
}

#[test]
#[should_panic]
fn test_usage_cannot_be_consumed_while_paused() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    client.pause_subscription(&id, &creator);
    client.reduce_usage(&id, &creator);
}

#[test]
fn test_usage_consumable_again_after_resume() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    client.pause_subscription(&id, &creator);
    client.resume_subscription(&id, &creator);
    client.reduce_usage(&id, &creator);

    assert_eq!(client.get_remaining_usages(&id), 4);
}

#[test]
fn test_double_pause_rejected() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    client.pause_subscription(&id, &creator);
    assert_eq!(
        client.try_pause_subscription(&id, &creator),
        Err(Ok(Error::SubscriptionPaused))
    );
}

#[test]
fn test_resume_when_not_paused_rejected() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    assert_eq!(
        client.try_resume_subscription(&id, &creator),
        Err(Ok(Error::SubscriptionNotPaused))
    );
}

#[test]
fn test_non_member_cannot_pause() {
    let (test_env, _creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);
    let outsider = Address::generate(&test_env.env);

    assert_eq!(
        client.try_pause_subscription(&id, &outsider),
        Err(Ok(Error::Unauthorized))
    );
}

#[test]
fn test_cancelled_subscription_cannot_be_paused() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    client.cancel_subscription(&id, &creator);
    assert_eq!(
        client.try_pause_subscription(&id, &creator),
        Err(Ok(Error::GroupInactive))
    );
}

#[test]
fn test_pause_blocked_while_contract_paused() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    client.pause(&test_env.admin);
    assert_eq!(
        client.try_pause_subscription(&id, &creator),
        Err(Ok(Error::ContractPaused))
    );
}

#[test]
fn test_cancel_while_paused_clears_pause() {
    let (test_env, creator, id) = setup_group(5);
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);

    client.pause_subscription(&id, &creator);
    client.cancel_subscription(&id, &creator);

    assert!(!client.is_subscription_paused(&id));
    assert!(!client.get(&id).is_active);
}
