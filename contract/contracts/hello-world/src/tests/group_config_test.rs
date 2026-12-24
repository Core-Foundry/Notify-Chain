//! Tests for #1341 (plan references), #1342 (member capacity),
//! #1343 (operation sequences) and #1344 (state schema version).
use crate::base::errors::Error;
use crate::base::types::GroupMember;
use crate::test_utils::setup_test_env;
use crate::AutoShareContractClient;
use soroban_sdk::{testutils::Address as _, Address, BytesN, String, Vec};

struct Ctx {
    test_env: crate::test_utils::TestEnv,
    id: BytesN<32>,
    creator: Address,
}

fn setup() -> Ctx {
    let test_env = setup_test_env();
    let client = AutoShareContractClient::new(&test_env.env, &test_env.autoshare_contract);
    client.initialize_admin(&test_env.admin);
    let creator = test_env.users.get(0).unwrap().clone();
    let token = test_env.mock_tokens.get(0).unwrap().clone();
    crate::test_utils::mint_tokens(&test_env.env, &token, &creator, 10_000_000);
    let id = BytesN::from_array(&test_env.env, &[7u8; 32]);
    client.create(&id, &String::from_str(&test_env.env, "G"), &creator, &1u32, &token);
    Ctx { test_env, id, creator }
}

fn members(ctx: &Ctx, n: u32) -> Vec<GroupMember> {
    let mut v = Vec::new(&ctx.test_env.env);
    for i in 0..n {
        let pct = if i == 0 { 100 - (n - 1) * 1 } else { 1 };
        v.push_back(GroupMember { address: Address::generate(&ctx.test_env.env), percentage: pct });
    }
    v
}

fn client(ctx: &Ctx) -> AutoShareContractClient<'_> {
    AutoShareContractClient::new(&ctx.test_env.env, &ctx.test_env.autoshare_contract)
}

#[test]
fn capacity_defaults_to_max_and_is_configurable() {
    let ctx = setup();
    let c = client(&ctx);
    assert_eq!(c.get_member_capacity(&ctx.id), 50);
    c.set_member_capacity(&ctx.id, &ctx.creator, &3);
    assert_eq!(c.get_member_capacity(&ctx.id), 3);
}

#[test]
fn capacity_is_enforced_on_update_and_add() {
    let ctx = setup();
    let c = client(&ctx);
    c.set_member_capacity(&ctx.id, &ctx.creator, &2);
    assert_eq!(
        c.try_update_members(&ctx.id, &ctx.creator, &members(&ctx, 3)),
        Err(Ok(Error::MemberCapacityExceeded))
    );
    c.update_members(&ctx.id, &ctx.creator, &members(&ctx, 2));
    let extra = Address::generate(&ctx.test_env.env);
    assert_eq!(
        c.try_add_group_member(&ctx.id, &ctx.creator, &extra, &1),
        Err(Ok(Error::MemberCapacityExceeded))
    );
}

#[test]
fn capacity_validation_and_authorization() {
    let ctx = setup();
    let c = client(&ctx);
    assert_eq!(c.try_set_member_capacity(&ctx.id, &ctx.creator, &0), Err(Ok(Error::InvalidMemberCapacity)));
    assert_eq!(c.try_set_member_capacity(&ctx.id, &ctx.creator, &51), Err(Ok(Error::InvalidMemberCapacity)));
    let other = Address::generate(&ctx.test_env.env);
    assert_eq!(c.try_set_member_capacity(&ctx.id, &other, &5), Err(Ok(Error::Unauthorized)));
    c.update_members(&ctx.id, &ctx.creator, &members(&ctx, 4));
    assert_eq!(c.try_set_member_capacity(&ctx.id, &ctx.creator, &3), Err(Ok(Error::MemberCapacityExceeded)));
    let missing = BytesN::from_array(&ctx.test_env.env, &[9u8; 32]);
    assert_eq!(c.try_set_member_capacity(&missing, &ctx.creator, &3), Err(Ok(Error::NotFound)));
}

#[test]
fn plans_register_query_and_assign() {
    let ctx = setup();
    let c = client(&ctx);
    let e = &ctx.test_env.env;
    let name = String::from_str(e, "Pro");
    let meta = String::from_str(e, "ipfs://plan-pro");
    c.register_plan(&ctx.test_env.admin, &1, &name, &meta);
    let plan = c.get_plan(&1).unwrap();
    assert_eq!(plan.plan_id, 1);
    assert_eq!(plan.metadata_ref, meta);
    assert!(c.get_plan(&2).is_none());
    assert_eq!(c.get_group_plan(&ctx.id), None);
    c.set_group_plan(&ctx.id, &ctx.creator, &1);
    assert_eq!(c.get_group_plan(&ctx.id), Some(1));
}

#[test]
fn invalid_plan_references_are_rejected() {
    let ctx = setup();
    let c = client(&ctx);
    let e = &ctx.test_env.env;
    let name = String::from_str(e, "Pro");
    let meta = String::from_str(e, "m");
    assert_eq!(c.try_set_group_plan(&ctx.id, &ctx.creator, &99), Err(Ok(Error::InvalidPlanReference)));
    assert_eq!(c.try_register_plan(&ctx.test_env.admin, &0, &name, &meta), Err(Ok(Error::InvalidPlanReference)));
    assert_eq!(
        c.try_register_plan(&ctx.test_env.admin, &1, &String::from_str(e, ""), &meta),
        Err(Ok(Error::InvalidPlanReference))
    );
    c.register_plan(&ctx.test_env.admin, &1, &name, &meta);
    assert_eq!(c.try_register_plan(&ctx.test_env.admin, &1, &name, &meta), Err(Ok(Error::AlreadyExists)));
    let other = Address::generate(e);
    assert_eq!(c.try_register_plan(&other, &2, &name, &meta), Err(Ok(Error::Unauthorized)));
    assert_eq!(c.try_set_group_plan(&ctx.id, &other, &1), Err(Ok(Error::Unauthorized)));
}

#[test]
fn operation_sequence_is_deterministic_and_monotonic() {
    let ctx = setup();
    let c = client(&ctx);
    assert_eq!(c.get_operation_sequence(&ctx.id), 0);
    c.update_members(&ctx.id, &ctx.creator, &members(&ctx, 2));
    assert_eq!(c.get_operation_sequence(&ctx.id), 1);
    c.set_member_capacity(&ctx.id, &ctx.creator, &10);
    assert_eq!(c.get_operation_sequence(&ctx.id), 2);
    // Failed operations do not consume a sequence number.
    let _ = c.try_set_member_capacity(&ctx.id, &ctx.creator, &0);
    assert_eq!(c.get_operation_sequence(&ctx.id), 2);
}

#[test]
fn state_schema_version_is_exposed() {
    let ctx = setup();
    let c = client(&ctx);
    assert_eq!(c.get_current_schema_version(), 1);
    // Stored version is independent until set; snapshot reports it consistently.
    assert_eq!(c.get_schema_version(), 0);
    c.set_schema_version(&ctx.test_env.admin, &c.get_current_schema_version());
    assert_eq!(c.get_schema_version(), c.get_current_schema_version());
    assert!(c.is_version_supported(&c.get_current_schema_version()));
}
