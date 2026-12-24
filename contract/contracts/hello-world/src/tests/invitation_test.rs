//! Tests for group membership invitations with expiration timestamps.
//!
//! Acceptance criteria verified:
//! - Invitations carry an absolute `expires_at` validated against ledger time.
//! - Valid (unexpired) acceptance adds the invitee to the group's member list.
//! - Boundary acceptance (ledger time exactly at `expires_at`) is rejected.
//! - Fully expired invitations are rejected.
//! - Only the group creator may issue invitations; duplicate ids and
//!   already-member invitees are rejected; percentage totals are enforced.
//! - The invitation record is consumed after acceptance, and
//!   `InvitationCreated` / `InvitationAccepted` events are emitted.

use crate::base::types::GroupMember;
use crate::test_utils::{create_test_group, setup_test_env};
use crate::AutoShareContractClient;

use soroban_sdk::testutils::{Address as _, Events, Ledger};
use soroban_sdk::{Address, BytesN, Env, Symbol, TryFromVal, Val, Vec};

const ONE_HOUR: u64 = 3_600;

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

/// Creates a group with two 50/50 members and returns (group_id, members).
fn two_member_group(
    env: &Env,
    contract: &Address,
    creator: &Address,
    token: &Address,
    tag: u8,
) -> (BytesN<32>, Vec<Address>) {
    let member_a = Address::generate(env);
    let member_b = Address::generate(env);
    let mut members = Vec::new(env);
    members.push_back(GroupMember {
        address: member_a.clone(),
        percentage: 50,
    });
    members.push_back(GroupMember {
        address: member_b.clone(),
        percentage: 50,
    });
    let group_id = create_test_group(env, contract, creator, &members, 1, token);
    // Namespace invitation ids per group tag is handled by callers via make_id(tag).
    let _ = tag;
    let mut addresses = Vec::new(env);
    addresses.push_back(member_a);
    addresses.push_back(member_b);
    (group_id, addresses)
}

// ============================================================================
// Valid (unexpired) acceptance
// ============================================================================

#[test]
fn unexpired_invitation_can_be_accepted_and_adds_member() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(1).unwrap().clone();

    let mut members = Vec::new(&t.env);
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    let group = create_test_group(&t.env, &t.autoshare_contract, &creator, &members, 1, &token);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 1);
    client.create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &(1_000 + ONE_HOUR),
    );

    // Advance time but stay strictly before the deadline.
    t.env.ledger().set_timestamp(1_000 + ONE_HOUR - 1);
    client.accept_invitation(&invitation, &invitee);

    // The invitee is now a member with the recorded percentage (0 here), and
    // percentages continue to sum to 100.
    assert!(client.is_group_member(&group, &invitee));
    let stored = client.get_group_members(&group);
    let total: u32 = stored.iter().map(|m| m.percentage).sum();
    assert_eq!(total, 100, "member percentages must still sum to 100");
}

#[test]
fn accepted_invitation_record_is_consumed() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(2).unwrap().clone();

    let mut members = Vec::new(&t.env);
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    let group = create_test_group(&t.env, &t.autoshare_contract, &creator, &members, 1, &token);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 2);
    client.create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &(1_000 + ONE_HOUR),
    );
    assert!(
        client.get_invitation(&invitation).is_some(),
        "invitation must be stored"
    );

    client.accept_invitation(&invitation, &invitee);

    assert!(
        client.get_invitation(&invitation).is_none(),
        "accepted invitation must be removed from storage"
    );
}

// ============================================================================
// Boundary / expired rejection
// ============================================================================

#[test]
fn acceptance_exactly_at_deadline_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(1).unwrap().clone();

    let mut members = Vec::new(&t.env);
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    let group = create_test_group(&t.env, &t.autoshare_contract, &creator, &members, 1, &token);

    let deadline = 5_000;
    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 3);
    client.create_invitation(&invitation, &group, &creator, &invitee, &0u32, &deadline);

    // Boundary: ledger time == expires_at must be treated as expired.
    t.env.ledger().set_timestamp(deadline);
    let result = client.try_accept_invitation(&invitation, &invitee);
    assert!(
        result.is_err(),
        "acceptance at the deadline must be rejected"
    );

    assert!(
        !client.is_group_member(&group, &invitee),
        "expired acceptance must not grant membership"
    );
}

#[test]
fn acceptance_after_deadline_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(2).unwrap().clone();

    let mut members = Vec::new(&t.env);
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    let group = create_test_group(&t.env, &t.autoshare_contract, &creator, &members, 1, &token);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 4);
    client.create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &(1_000 + ONE_HOUR),
    );

    t.env.ledger().set_timestamp(1_000 + ONE_HOUR + 1);
    let result = client.try_accept_invitation(&invitation, &invitee);
    assert!(result.is_err(), "expired invitation must be rejected");

    assert!(
        !client.is_group_member(&group, &invitee),
        "expired acceptance must not grant membership"
    );
}

#[test]
fn invitation_cannot_be_created_already_expired() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(1).unwrap().clone();

    let (group, _members) = two_member_group(&t.env, &t.autoshare_contract, &creator, &token, 5);

    t.env.ledger().set_timestamp(2_000);
    let invitation = make_id(&t.env, 5);
    let result = client.try_create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &2_000, // not in the future
    );
    assert!(
        result.is_err(),
        "creating an already-expired invitation must be rejected"
    );
}

// ============================================================================
// Authorization and validation
// ============================================================================

#[test]
fn non_creator_cannot_create_invitation() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let other = t.users.get(1).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(2).unwrap().clone();

    let (group, _members) = two_member_group(&t.env, &t.autoshare_contract, &creator, &token, 6);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 6);
    let result = client.try_create_invitation(
        &invitation,
        &group,
        &other,
        &invitee,
        &0u32,
        &(1_000 + ONE_HOUR),
    );
    assert!(result.is_err(), "non-creators must not be able to invite");
}

#[test]
fn non_invitee_cannot_accept_invitation() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(1).unwrap().clone();
    let other = t.users.get(2).unwrap().clone();

    let (group, _members) = two_member_group(&t.env, &t.autoshare_contract, &creator, &token, 7);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 7);
    client.create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &(1_000 + ONE_HOUR),
    );

    let result = client.try_accept_invitation(&invitation, &other);
    assert!(result.is_err(), "only the invitee may accept an invitation");
}

#[test]
fn duplicate_invitation_id_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(1).unwrap().clone();

    let (group, _members) = two_member_group(&t.env, &t.autoshare_contract, &creator, &token, 8);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 8);
    client.create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &(1_000 + ONE_HOUR),
    );

    let result = client.try_create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &(1_000 + 2 * ONE_HOUR),
    );
    assert!(result.is_err(), "duplicate invitation ids must be rejected");
}

#[test]
fn invitation_for_existing_member_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();

    let (group, members) = two_member_group(&t.env, &t.autoshare_contract, &creator, &token, 9);
    let existing = members.get(0).unwrap();

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 9);
    let result = client.try_create_invitation(
        &invitation,
        &group,
        &creator,
        &existing,
        &0u32,
        &(1_000 + ONE_HOUR),
    );
    assert!(
        result.is_err(),
        "inviting an existing member must be rejected"
    );
}

#[test]
fn invitation_percentage_must_complete_total() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(1).unwrap().clone();

    let (group, _members) = two_member_group(&t.env, &t.autoshare_contract, &creator, &token, 10);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 10);
    // Existing members already total 100, so any positive percentage breaks
    // the invariant.
    let result = client.try_create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &10u32,
        &(1_000 + ONE_HOUR),
    );
    assert!(
        result.is_err(),
        "percentage totals must stay at exactly 100"
    );
}

#[test]
fn unknown_group_or_invitation_is_rejected() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let invitee = t.users.get(1).unwrap().clone();

    let missing_group = make_id(&t.env, 200);
    let invitation = make_id(&t.env, 11);

    t.env.ledger().set_timestamp(1_000);
    let result = client.try_create_invitation(
        &invitation,
        &missing_group,
        &creator,
        &invitee,
        &100u32,
        &(1_000 + ONE_HOUR),
    );
    assert!(
        result.is_err(),
        "inviting into an unknown group must be rejected"
    );

    let result = client.try_accept_invitation(&invitation, &invitee);
    assert!(
        result.is_err(),
        "accepting an unknown invitation must be rejected"
    );
}

// ============================================================================
// Events
// ============================================================================

#[test]
fn invitation_created_event_topics_follow_conventions() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(1).unwrap().clone();

    let (group, _members) = two_member_group(&t.env, &t.autoshare_contract, &creator, &token, 12);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 12);
    client.create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &(1_000 + ONE_HOUR),
    );

    // Topics: [0] name, [1] creator, [2] category, [3] priority.
    let topics =
        topics_of(&t.env, "invitation_created").expect("invitation_created event must be emitted");
    assert_eq!(topics.len(), 4);

    let topic_creator = Address::try_from_val(&t.env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(
        topic_creator, creator,
        "topic[1] must be the inviting creator"
    );
}

#[test]
fn invitation_accepted_event_topics_follow_conventions() {
    let t = setup_test_env();
    let client = AutoShareContractClient::new(&t.env, &t.autoshare_contract);
    let creator = t.users.get(0).unwrap().clone();
    let token = t.mock_tokens.get(0).unwrap().clone();
    let invitee = t.users.get(2).unwrap().clone();

    let mut members = Vec::new(&t.env);
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    members.push_back(GroupMember {
        address: Address::generate(&t.env),
        percentage: 50,
    });
    let group = create_test_group(&t.env, &t.autoshare_contract, &creator, &members, 1, &token);

    t.env.ledger().set_timestamp(1_000);
    let invitation = make_id(&t.env, 13);
    client.create_invitation(
        &invitation,
        &group,
        &creator,
        &invitee,
        &0u32,
        &(1_000 + ONE_HOUR),
    );

    client.accept_invitation(&invitation, &invitee);

    // Topics: [0] name, [1] invitee, [2] category, [3] priority.
    let topics = topics_of(&t.env, "invitation_accepted")
        .expect("invitation_accepted event must be emitted");
    assert_eq!(topics.len(), 4);

    let topic_invitee = Address::try_from_val(&t.env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(
        topic_invitee, invitee,
        "topic[1] must be the accepting invitee"
    );
}
