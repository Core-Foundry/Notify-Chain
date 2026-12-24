//! Group configuration: membership capacity (#1342), subscription plan
//! references (#1341) and per-group operation sequence identifiers (#1343).
//!
//! All state lives under [`ConfigKey`], separate from `AutoShareDetails`, so
//! existing stored groups and legacy event consumers are unaffected.

use crate::autoshare_logic::{get_autoshare, get_paused_status, require_admin_pub};
use crate::base::constants::MAX_MEMBER_COUNT;
use crate::base::errors::Error;
use crate::base::events::{NotificationCategory, NotificationPriority};
use soroban_sdk::{contractevent, contracttype, Address, BytesN, Env, String, Symbol};

const MAX_PLAN_NAME_LEN: u32 = 64;
const MAX_PLAN_METADATA_REF_LEN: u32 = 128;

#[contracttype]
pub enum ConfigKey {
    /// Configured member capacity for a group (absent => `MAX_MEMBER_COUNT`).
    Capacity(BytesN<32>),
    /// Registered subscription plan, keyed by plan id.
    Plan(u32),
    /// Plan reference retained on a group's subscription record.
    GroupPlan(BytesN<32>),
    /// Per-group operation sequence counter.
    OpSeq(BytesN<32>),
}

/// Subscription plan metadata. `metadata_ref` is an off-chain reference
/// (e.g. URI or content hash) describing the plan.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubscriptionPlan {
    pub plan_id: u32,
    pub name: String,
    pub metadata_ref: String,
}

/// Emitted alongside the primary event of a group operation so consumers can
/// associate records with the originating operation. `sequence` starts at 1 and
/// increments by exactly 1 per sequenced operation on the group.
/// Existing events are unchanged; this is an additive companion event.
#[contractevent]
#[derive(Clone)]
pub struct OperationSequenced {
    #[topic]
    pub group_id: BytesN<32>,
    #[topic]
    pub category: NotificationCategory,
    #[topic]
    pub priority: NotificationPriority,
    pub sequence: u64,
    pub operation: Symbol,
}

/// Increments the group's sequence counter and emits [`OperationSequenced`].
pub(crate) fn record_operation(env: &Env, id: &BytesN<32>, operation: Symbol) -> u64 {
    let key = ConfigKey::OpSeq(id.clone());
    let seq: u64 = env.storage().persistent().get(&key).unwrap_or(0) + 1;
    env.storage().persistent().set(&key, &seq);
    OperationSequenced {
        group_id: id.clone(),
        category: NotificationCategory::Group,
        priority: NotificationPriority::Low,
        sequence: seq,
        operation,
    }
    .publish(env);
    seq
}

/// Last sequence issued for the group (0 if none).
pub fn get_operation_sequence(env: Env, id: BytesN<32>) -> u64 {
    env.storage().persistent().get(&ConfigKey::OpSeq(id)).unwrap_or(0)
}

/// Effective member capacity for a group.
pub fn get_member_capacity(env: Env, id: BytesN<32>) -> u32 {
    env.storage()
        .persistent()
        .get(&ConfigKey::Capacity(id))
        .unwrap_or(MAX_MEMBER_COUNT)
}

/// Fails with [`Error::MemberCapacityExceeded`] if `count` exceeds the group's capacity.
pub(crate) fn check_capacity(env: &Env, id: &BytesN<32>, count: u32) -> Result<(), Error> {
    if count > get_member_capacity(env.clone(), id.clone()) {
        return Err(Error::MemberCapacityExceeded);
    }
    Ok(())
}

/// Sets a group's member capacity. Only the group creator may call.
///
/// # Errors
/// - [`Error::InvalidMemberCapacity`] – 0 or above `MAX_MEMBER_COUNT`.
/// - [`Error::MemberCapacityExceeded`] – below the current member count.
/// - [`Error::Unauthorized`] / [`Error::NotFound`] / [`Error::ContractPaused`].
pub fn set_member_capacity(
    env: Env,
    id: BytesN<32>,
    caller: Address,
    capacity: u32,
) -> Result<(), Error> {
    caller.require_auth();
    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }
    let details = get_autoshare(env.clone(), id.clone())?;
    if details.creator != caller {
        return Err(Error::Unauthorized);
    }
    if capacity == 0 || capacity > MAX_MEMBER_COUNT {
        return Err(Error::InvalidMemberCapacity);
    }
    if details.members.len() > capacity {
        return Err(Error::MemberCapacityExceeded);
    }
    env.storage().persistent().set(&ConfigKey::Capacity(id.clone()), &capacity);
    record_operation(&env, &id, Symbol::new(&env, "set_capacity"));
    Ok(())
}

/// Registers a subscription plan (admin only). Plan ids must be non-zero and unique.
pub fn register_plan(
    env: Env,
    admin: Address,
    plan_id: u32,
    name: String,
    metadata_ref: String,
) -> Result<(), Error> {
    admin.require_auth();
    require_admin_pub(&env, &admin)?;
    if plan_id == 0
        || name.is_empty()
        || name.len() > MAX_PLAN_NAME_LEN
        || metadata_ref.len() > MAX_PLAN_METADATA_REF_LEN
    {
        return Err(Error::InvalidPlanReference);
    }
    let key = ConfigKey::Plan(plan_id);
    if env.storage().persistent().has(&key) {
        return Err(Error::AlreadyExists);
    }
    env.storage()
        .persistent()
        .set(&key, &SubscriptionPlan { plan_id, name, metadata_ref });
    Ok(())
}

/// Returns plan metadata, if registered.
pub fn get_plan(env: Env, plan_id: u32) -> Option<SubscriptionPlan> {
    env.storage().persistent().get(&ConfigKey::Plan(plan_id))
}

/// Associates a registered plan with a group's subscription (creator only).
///
/// # Errors
/// - [`Error::InvalidPlanReference`] – plan id is not registered.
pub fn set_group_plan(
    env: Env,
    id: BytesN<32>,
    caller: Address,
    plan_id: u32,
) -> Result<(), Error> {
    caller.require_auth();
    if get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }
    let details = get_autoshare(env.clone(), id.clone())?;
    if details.creator != caller {
        return Err(Error::Unauthorized);
    }
    if get_plan(env.clone(), plan_id).is_none() {
        return Err(Error::InvalidPlanReference);
    }
    env.storage().persistent().set(&ConfigKey::GroupPlan(id.clone()), &plan_id);
    record_operation(&env, &id, Symbol::new(&env, "set_plan"));
    Ok(())
}

/// Plan id retained on the group's subscription record, if any.
pub fn get_group_plan(env: Env, id: BytesN<32>) -> Option<u32> {
    env.storage().persistent().get(&ConfigKey::GroupPlan(id))
}
