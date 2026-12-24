//! Tests for role classifications for AutoShare group membership (Task 3).
//!
//! Acceptance criteria verified:
//! - Creator gets Admin role by default on group creation.
//! - Members added via update_members default to Member role.
//! - `get_member_role` returns correct role.
//! - Admin can promote a Member to Admin.
//! - Admin can demote another Admin to Member (unless last admin).
//! - Non-admin member cannot change roles.
//! - Non-member address cannot change roles.
//! - Last-admin demotion is rejected.
//! - `MemberRoleUpdated` event is emitted.

use crate::base::types::{GroupMember, MemberRole};
use crate::test_utils::{mint_tokens, setup_test_env};
use crate::AutoShareContractClient;

use soroban_sdk::testutils::{Address as _, Events, Ledger};
use soroban_sdk::{Address, BytesN, Env, String, Symbol, TryFromVal, Val, Vec};

fn make_id(env: &Env, tag: u8) -> BytesN<32> {
    let mut b = [0u8; 32];
    b[0] = tag;
    BytesN::from_array(env, &b)
}

fn create_group_with_member(
    env: &Env,
    client: &AutoShareContractClient,
    id: &BytesN<32>,
    creator: &Address,
    member: &Address,
    token: &Address,
) {
    mint_tokens(env, token, creator, 100_000);
    client.create(
        id,
        &String::from_str(env, "Role Test Group"),
        creator,
        &1u32,
        token,
    );

    let mut members: Vec<GroupMember> = Vec::new(env);
    members.push_back(GroupMember {
        address: member.clone(),
        percentage: 100,
    });
    client.update_members(id, creator, &members);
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

// ── default role assignment ───────────────────────────────────────────────────

#[test]
fn creator_gets_admin_role_by_default() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 1);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);

    let role = client.get_member_role(&id, &creator);
    assert_eq!(role, MemberRole::Admin, "creator must have Admin role");
}

#[test]
fn added_member_gets_member_role_by_default() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 2);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);

    // Members added via update_members have no stored role → default Member.
    let role = client.get_member_role(&id, &member);
    assert_eq!(role, MemberRole::Member, "added member must default to Member");
}

// ── role updates ─────────────────────────────────────────────────────────────

#[test]
fn admin_can_promote_member_to_admin() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 3);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);

    client.change_member_role(&id, &creator, &member, &MemberRole::Admin);

    let role = client.get_member_role(&id, &member);
    assert_eq!(role, MemberRole::Admin);
}

#[test]
fn admin_can_demote_other_admin_when_not_last() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 4);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);

    // Promote member to admin first so there are 2 admins.
    client.change_member_role(&id, &creator, &member, &MemberRole::Admin);

    // Now demote member back to Member — creator is still an admin.
    client.change_member_role(&id, &creator, &member, &MemberRole::Member);

    let role = client.get_member_role(&id, &member);
    assert_eq!(role, MemberRole::Member);
}

#[test]
fn role_updated_event_is_emitted() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 5);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);
    client.change_member_role(&id, &creator, &member, &MemberRole::Admin);

    let topics = latest_topics(&t.env, "member_role_updated")
        .expect("member_role_updated must be emitted");
    // topics: [0] name, [1] group_id, [2] changed_by, [3] category, [4] priority
    assert_eq!(topics.len(), 5);
    let ev_id = BytesN::<32>::try_from_val(&t.env, &topics.get(1).unwrap());
    assert_eq!(ev_id, id);
    let ev_changer = Address::try_from_val(&t.env, &topics.get(2).unwrap());
    assert_eq!(ev_changer, creator);
}

// ── permission enforcement ────────────────────────────────────────────────────

#[test]
fn ordinary_member_cannot_change_roles() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 10);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);

    // `member` has Member role; must not change `creator`'s role.
    let result = client.try_change_member_role(&id, &member, &creator, &MemberRole::Member);
    assert!(result.is_err(), "ordinary member must not change roles");
}

#[test]
fn non_member_cannot_change_roles() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let outsider = Address::generate(&t.env);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 11);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);

    let result = client.try_change_member_role(&id, &outsider, &member, &MemberRole::Admin);
    assert!(result.is_err(), "non-member must not change roles");
}

// ── last-admin protection ─────────────────────────────────────────────────────

#[test]
fn demoting_last_admin_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 20);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);

    // creator is the only admin; self-demotion must be blocked.
    let result = client.try_change_member_role(&id, &creator, &creator, &MemberRole::Member);
    assert!(result.is_err(), "demoting last admin must be rejected");
}

// ── retrieval ─────────────────────────────────────────────────────────────────

#[test]
fn get_member_role_returns_error_for_non_member() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0);
    let member = t.users.get(1);
    let outsider = Address::generate(&t.env);
    let token = t.mock_tokens.get(0);
    let id = make_id(&t.env, 30);

    create_group_with_member(&t.env, &client, &id, &creator, &member, &token);

    let result = client.try_get_member_role(&id, &outsider);
    assert!(result.is_err(), "get_member_role for non-member must return error");
}
