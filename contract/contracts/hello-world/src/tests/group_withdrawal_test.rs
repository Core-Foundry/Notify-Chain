//! Tests for authorized group membership withdrawal.
//!
//! Acceptance criteria verified:
//! - An eligible member can withdraw from a group once its subscription
//!   obligations are settled (remaining usage credits are zero).
//! - Membership records, member counts, and payout percentages are updated
//!   cleanly: the withdrawn share is redistributed so percentages still sum
//!   to exactly 100.
//! - Withdrawal is blocked while active subscription obligations exist
//!   (`usage_count > 0`).
//! - Non-members and unknown groups are rejected.
//! - A `GroupMemberWithdrawn` event is emitted on success.

use crate::base::types::GroupMember;
use crate::test_utils::{create_test_group, setup_test_env};
use crate::AutoShareContractClient;

use soroban_sdk::testutils::{Address as _, Events};
use soroban_sdk::{Address, BytesN, Env, Symbol, TryFromVal, Val, Vec};

fn make_id(env: &Env, tag: u8) -> BytesN<32> {
    let mut bytes = [0u8; 32];
    bytes[0] = tag;
    BytesN::from_array(env, &bytes)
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

/// Creates a group with `percentages.len()` members at the given shares and
/// returns (group_id, member addresses in list order).
fn group_with_members(
    env: &Env,
    contract: &Address,
    creator: &Address,
    token: &Address,
    percentages: &[u32],
) -> (BytesN<32>, Vec<Address>) {
    let mut members = Vec::new(env);
    let mut addresses = Vec::new(env);
    for &percentage in percentages {
        let address = Address::generate(env);
        members.push_back(GroupMember {
            address: address.clone(),
            percentage,
        });
        addresses.push_back(address);
    }
    let group = create_test_group(env, contract, creator, &members, 1, token);
    (group, addresses)
}

// ============================================================================
// Eligible withdrawal and storage updates
// ============================================================================

#[test]
fn member_can_withdraw_after_subscription_credits_are_settled() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, members) = group_with_members(
        &t.env,
        &t.autoshare_contract,
        &creator,
        &token,
        &[50, 30, 20],
    );
    let withdrawing = members.get(1).unwrap();

    // Settle the group's single prepaid usage credit first.
    client.reduce_usage(&group, &creator);
    assert_eq!(client.get_remaining_usages(&group), 0);

    client.withdraw_from_group(&group, &withdrawing);

    assert!(
        !client.is_group_member(&group, &withdrawing),
        "withdrawn member must no longer be a member"
    );

    let stored = client.get_group_members(&group);
    assert_eq!(stored.len(), 2, "member list must shrink by one");

    // The withdrawn 30% share is redistributed across the two survivors:
    // 15% each, restoring the total to exactly 100.
    let total: u32 = stored.iter().map(|m| m.percentage).sum();
    assert_eq!(total, 100, "percentages must still sum to 100");
    let first = stored.get(0).unwrap().percentage;
    let second = stored.get(1).unwrap().percentage;
    assert_eq!(first, 65, "survivor one receives 50 + 15");
    assert_eq!(second, 35, "survivor two receives 20 + 15");
}

#[test]
fn last_member_withdrawal_leaves_empty_member_list() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, members) =
        group_with_members(&t.env, &t.autoshare_contract, &creator, &token, &[100]);
    let only_member = members.get(0).unwrap();

    client.reduce_usage(&group, &creator);
    client.withdraw_from_group(&group, &only_member);

    assert!(!client.is_group_member(&group, &only_member));
    let stored = client.get_group_members(&group);
    assert_eq!(stored.len(), 0, "group may hold an empty member list");
}

#[test]
fn withdrawal_does_not_touch_unrelated_group_state() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, members) =
        group_with_members(&t.env, &t.autoshare_contract, &creator, &token, &[50, 50]);
    let withdrawing = members.get(0).unwrap();
    let survivor = members.get(1).unwrap();

    let before = client.get(&group);
    client.reduce_usage(&group, &creator);
    client.withdraw_from_group(&group, &withdrawing);
    let after = client.get(&group);

    assert_eq!(after.id, before.id);
    assert_eq!(after.creator, before.creator);
    assert_eq!(after.name, before.name);
    assert_eq!(
        after.is_active, before.is_active,
        "activation state must not change"
    );
    assert_eq!(
        after.usage_count,
        before.usage_count - 1,
        "only the settled credit changed"
    );
    assert_eq!(after.total_usages_paid, before.total_usages_paid);

    // The other member is unaffected apart from their redistributed share.
    assert!(client.is_group_member(&group, &survivor));
}

// ============================================================================
// Active subscription restriction
// ============================================================================

#[test]
fn withdrawal_is_blocked_while_subscription_credits_remain() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, members) =
        group_with_members(&t.env, &t.autoshare_contract, &creator, &token, &[50, 50]);
    let member = members.get(0).unwrap();

    // Freshly funded group still holds its prepaid usage credit.
    assert!(client.get_remaining_usages(&group) > 0);

    let result = client.try_withdraw_from_group(&group, &member);
    assert!(
        result.is_err(),
        "withdrawal must be blocked while active subscription credits remain"
    );

    assert!(
        client.is_group_member(&group, &member),
        "blocked withdrawal must not change membership"
    );
    let stored = client.get_group_members(&group);
    assert_eq!(stored.len(), 2, "member list must be untouched");
}

#[test]
fn subscription_cancellation_releases_the_withdrawal_block() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, members) =
        group_with_members(&t.env, &t.autoshare_contract, &creator, &token, &[50, 50]);
    let member = members.get(0).unwrap();

    // Cancelling the subscription zeroes the remaining credits, settling the
    // obligation that previously blocked withdrawal.
    client.cancel_subscription(&group, &creator);
    client.withdraw_from_group(&group, &member);

    assert!(!client.is_group_member(&group, &member));
    let stored = client.get_group_members(&group);
    assert_eq!(stored.len(), 1);
    assert_eq!(stored.get(0).unwrap().percentage, 100);
}

// ============================================================================
// Authorization / eligibility
// ============================================================================

#[test]
fn non_member_cannot_withdraw() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, _members) =
        group_with_members(&t.env, &t.autoshare_contract, &creator, &token, &[100]);

    client.reduce_usage(&group, &creator);

    let outsider = t.users.get(1).unwrap().clone();
    let result = client.try_withdraw_from_group(&group, &outsider);
    assert!(result.is_err(), "non-members must not be able to withdraw");

    let creator_result = client.try_withdraw_from_group(&group, &creator);
    assert!(
        creator_result.is_err(),
        "the group creator is not a member and must not withdraw either"
    );
}

#[test]
fn unknown_group_cannot_be_withdrawn_from() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let caller = t.users.get(0).unwrap().clone();

    let missing = make_id(&t.env, 203);
    let result = client.try_withdraw_from_group(&missing, &caller);
    assert!(result.is_err(), "unknown groups must be rejected");
}

#[test]
fn withdrawn_member_cannot_withdraw_twice() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, members) =
        group_with_members(&t.env, &t.autoshare_contract, &creator, &token, &[60, 40]);
    let member = members.get(0).unwrap();

    client.reduce_usage(&group, &creator);
    client.withdraw_from_group(&group, &member);

    let result = client.try_withdraw_from_group(&group, &member);
    assert!(result.is_err(), "a withdrawn member is no longer eligible");
}

// ============================================================================
// Events
// ============================================================================

#[test]
fn group_member_withdrawn_event_carries_group_and_member() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, members) =
        group_with_members(&t.env, &t.autoshare_contract, &creator, &token, &[50, 50]);
    let member = members.get(0).unwrap();

    client.reduce_usage(&group, &creator);
    client.withdraw_from_group(&group, &member);

    // Topics: [0] name, [1] group_id, [2] member, [3] category, [4] priority.
    let topics = topics_of(&t.env, "group_member_withdrawn")
        .expect("group_member_withdrawn event must be emitted");
    assert_eq!(topics.len(), 5);

    let topic_group = BytesN::<32>::try_from_val(&t.env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(topic_group, group, "topic[1] must be the group id");

    let topic_member = Address::try_from_val(&t.env, &topics.get(2).unwrap()).unwrap();
    assert_eq!(
        topic_member, member,
        "topic[2] must be the withdrawing member"
    );
}
