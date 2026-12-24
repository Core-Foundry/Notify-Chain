//! Group membership invitation lifecycle.
//!
//! Invitations let a group creator nominate a future member together with the
//! payout percentage they would receive on acceptance. Every invitation carries
//! an absolute `expires_at` ledger timestamp; acceptance is validated against
//! [`crate::base::clock::current_time`] so outstanding invitations cannot be
//! redeemed after their intended validity window.

use crate::autoshare_logic::{self, DataKey};
use crate::base::clock::current_time;
use crate::base::errors::Error;
use crate::base::events::{
    AuthorizationFailure, InvitationAccepted, InvitationCreated, NotificationCategory,
    NotificationPriority,
};
use crate::base::types::{AutoShareDetails, GroupMember, Invitation};
use soroban_sdk::{contracttype, Address, BytesN, Env};

/// Persistent storage keys for the invitation subsystem.
#[contracttype]
pub enum InvitationDataKey {
    /// Invitation record keyed by its unique identifier.
    Invitation(BytesN<32>),
}

fn load_invitation(env: &Env, id: &BytesN<32>) -> Option<Invitation> {
    env.storage()
        .persistent()
        .get(&InvitationDataKey::Invitation(id.clone()))
}

fn publish_authorization_failure(env: &Env, caller: &Address, action: &str) {
    AuthorizationFailure {
        caller: caller.clone(),
        category: NotificationCategory::Group,
        priority: NotificationPriority::High,
        action: soroban_sdk::String::from_str(env, action),
    }
    .publish(env);
}

/// Issues a group membership invitation.
///
/// Only the group's creator may issue invitations. The invitation stores the
/// payout `percentage` the invitee would receive on acceptance; combined with
/// the percentages of the group's current members it must complete the group
/// total to exactly 100 (an invitation into an otherwise member-less group
/// must therefore carry a percentage of 100, while a zero percentage is
/// permitted for invitees granted membership without a payout share).
///
/// `expires_at` is an absolute ledger timestamp. Creation rejects a deadline
/// that has already been reached (`current_time >= expires_at`) so no
/// invitation is born expired.
///
/// # Errors
/// - `ContractPaused`          – the contract is paused
/// - `NotFound`                – the group does not exist
/// - `Unauthorized`             – the caller is not the group creator
/// - `GroupInactive`           – the group is deactivated
/// - `AlreadyExists`           – the invitation id, or a membership for the
///                              invitee, already exists
/// - `InvalidUsageCount`       – `percentage` exceeds 100
/// - `InvalidTotalPercentage`  – current member percentages plus
///                              `percentage` do not sum to 100
/// - `InvalidExpirationDuration` – `expires_at` is not in the future
pub fn create_invitation(
    env: Env,
    invitation_id: BytesN<32>,
    group_id: BytesN<32>,
    caller: Address,
    invitee: Address,
    percentage: u32,
    expires_at: u64,
) -> Result<(), Error> {
    caller.require_auth();

    if autoshare_logic::get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let key = InvitationDataKey::Invitation(invitation_id.clone());
    if env.storage().persistent().has(&key) {
        return Err(Error::AlreadyExists);
    }

    if percentage > 100 {
        return Err(Error::InvalidUsageCount);
    }

    let now = current_time(&env);
    if expires_at <= now {
        return Err(Error::InvalidExpirationDuration);
    }

    let details = autoshare_logic::get_autoshare(env.clone(), group_id.clone())?;

    if details.creator != caller {
        publish_authorization_failure(&env, &caller, "create_invitation");
        return Err(Error::Unauthorized);
    }

    if !details.is_active {
        return Err(Error::GroupInactive);
    }

    for member in details.members.iter() {
        if member.address == invitee {
            return Err(Error::AlreadyExists);
        }
    }

    let current_total: u32 = details.members.iter().map(|m| m.percentage).sum();
    if current_total + percentage != 100 {
        return Err(Error::InvalidTotalPercentage);
    }

    let invitation = Invitation {
        id: invitation_id.clone(),
        group_id: group_id.clone(),
        creator: caller.clone(),
        invitee: invitee.clone(),
        percentage,
        expires_at,
        created_at: now,
    };
    env.storage().persistent().set(&key, &invitation);

    InvitationCreated {
        creator: caller,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Medium,
        invitation_id,
        group_id,
        invitee,
        expires_at,
    }
    .publish(&env);

    Ok(())
}

/// Returns the stored invitation for `id`, if any. Read-only.
pub fn get_invitation(env: Env, invitation_id: BytesN<32>) -> Option<Invitation> {
    load_invitation(&env, &invitation_id)
}

/// Accepts a group membership invitation.
///
/// The invitee must authenticate. The invitation must still exist, its group
/// must exist and be active, and — critically — the invitation must not have
/// reached its `expires_at` deadline: acceptance at or after that ledger
/// timestamp is rejected with [`Error::InvitationExpired`]. On success the
/// invitee is appended to the group's member list with the invitation's
/// recorded percentage, the invitation record is consumed (removed), and an
/// [`InvitationAccepted`] event is emitted.
///
/// # Errors
/// - `ContractPaused`         – the contract is paused
/// - `NotFound`               – the invitation or its group no longer exists
/// - `Unauthorized`           – the caller is not the invitation's invitee
/// - `GroupInactive`          – the group is deactivated
/// - `InvitationExpired`      – the invitation's expiry deadline has arrived
/// - `AlreadyExists`          – the invitee is already a group member
/// - `InvalidTotalPercentage` – the resulting member percentages would not
///                             sum to 100
pub fn accept_invitation(
    env: Env,
    invitation_id: BytesN<32>,
    caller: Address,
) -> Result<(), Error> {
    caller.require_auth();

    if autoshare_logic::get_paused_status(&env) {
        return Err(Error::ContractPaused);
    }

    let invitation = load_invitation(&env, &invitation_id).ok_or(Error::NotFound)?;

    if invitation.invitee != caller {
        publish_authorization_failure(&env, &caller, "accept_invitation");
        return Err(Error::Unauthorized);
    }

    // Boundary rule: the invitation is expired once the ledger timestamp
    // reaches `expires_at`, so acceptance exactly at the deadline is rejected.
    if current_time(&env) >= invitation.expires_at {
        return Err(Error::InvitationExpired);
    }

    let group_key = DataKey::AutoShare(invitation.group_id.clone());
    let mut details: AutoShareDetails = env
        .storage()
        .persistent()
        .get(&group_key)
        .ok_or(Error::NotFound)?;

    if !details.is_active {
        return Err(Error::GroupInactive);
    }

    for member in details.members.iter() {
        if member.address == caller {
            return Err(Error::AlreadyExists);
        }
    }

    details.members.push_back(GroupMember {
        address: caller.clone(),
        percentage: invitation.percentage,
    });

    let total: u32 = details.members.iter().map(|m| m.percentage).sum();
    if total != 100 {
        return Err(Error::InvalidTotalPercentage);
    }

    env.storage().persistent().set(&group_key, &details);

    env.storage()
        .persistent()
        .remove(&InvitationDataKey::Invitation(invitation_id.clone()));

    InvitationAccepted {
        invitee: caller,
        category: NotificationCategory::Group,
        priority: NotificationPriority::Medium,
        invitation_id,
        group_id: invitation.group_id,
    }
    .publish(&env);

    Ok(())
}
