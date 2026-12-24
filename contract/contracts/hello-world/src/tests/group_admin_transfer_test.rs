use crate::base::types::GroupMember;
use crate::tests::test_utils::{create_test_group, setup_test_env};
use crate::AutoShareContractClient;
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    Address, Env, Symbol, TryFromVal, Vec,
};

fn has_event(env: &Env, expected_name: &str) -> bool {
    let expected = Symbol::new(env, expected_name);
    env.events().all().iter().any(|(_, topics, _)| {
        !topics.is_empty()
            && Symbol::try_from_val(env, &topics.get(0).unwrap())
                .map(|name| name == expected)
                .unwrap_or(false)
    })
}

fn create_group(
    test_env: &crate::tests::test_utils::TestEnv,
) -> (Address, soroban_sdk::BytesN<32>) {
    let current_admin = test_env.users.get(0).unwrap();
    let members = Vec::<GroupMember>::new(&test_env.env);
    let token = test_env.mock_tokens.get(0).unwrap();
    let id = create_test_group(
        &test_env.env,
        &test_env.autoshare_contract,
        &current_admin,
        &members,
        1,
        &token,
    );
    (current_admin, id)
}

#[test]
fn test_group_admin_transfer_requires_acceptance_and_updates_permissions() {
    let test_env = setup_test_env();
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);
    let (current_admin, id) = create_group(&test_env);
    let new_admin = Address::generate(&test_env.env);

    assert_eq!(client.get_pending_group_admin(&id), None);
    client.initiate_group_admin_transfer(&id, &current_admin, &new_admin);

    assert_eq!(client.get_pending_group_admin(&id), Some(new_admin.clone()));
    assert_eq!(client.get(&id).creator, current_admin);
    assert!(has_event(&test_env.env, "group_admin_transfer_initiated"));

    client.accept_group_admin_transfer(&id, &new_admin);

    assert_eq!(client.get_pending_group_admin(&id), None);
    assert_eq!(client.get(&id).creator, new_admin);
    assert!(has_event(&test_env.env, "group_admin_transferred"));

    let member = Address::generate(&test_env.env);
    assert!(client
        .try_add_group_member(&id, &new_admin, &member, &100u32)
        .is_ok());

    let former_admin_member = Address::generate(&test_env.env);
    assert!(client
        .try_add_group_member(&id, &current_admin, &former_admin_member, &100u32)
        .is_err());
}

#[test]
fn test_group_admin_transfer_rejects_non_admin_initiation() {
    let test_env = setup_test_env();
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);
    let (current_admin, id) = create_group(&test_env);
    let attacker = Address::generate(&test_env.env);
    let candidate = Address::generate(&test_env.env);

    assert!(client
        .try_initiate_group_admin_transfer(&id, &attacker, &candidate)
        .is_err());
    assert_eq!(client.get_pending_group_admin(&id), None);
}

#[test]
fn test_only_nominated_group_admin_can_accept_transfer() {
    let test_env = setup_test_env();
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);
    let (current_admin, id) = create_group(&test_env);
    let nominee = Address::generate(&test_env.env);
    let other = Address::generate(&test_env.env);
    client.initiate_group_admin_transfer(&id, &current_admin, &nominee);

    assert!(client.try_accept_group_admin_transfer(&id, &other).is_err());
    assert_eq!(client.get_pending_group_admin(&id), Some(nominee.clone()));
    assert_ne!(client.get(&id).creator, nominee);
}

#[test]
fn test_group_admin_transfer_rejects_self_nomination() {
    let test_env = setup_test_env();
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);
    let (current_admin, id) = create_group(&test_env);

    assert!(client
        .try_initiate_group_admin_transfer(&id, &current_admin, &current_admin)
        .is_err());
    assert_eq!(client.get_pending_group_admin(&id), None);
}
