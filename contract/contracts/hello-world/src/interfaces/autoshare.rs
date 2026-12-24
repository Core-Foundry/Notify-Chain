use soroban_sdk::{Address, BytesN, Env, String, Vec};

use crate::base::types::{AutoShareDetails, GroupMember, PaymentHistory, SubscriptionState};

/// AutoShareTrait defines the interface for the AutoShare contract.
/// This trait serves as a formal specification that the AutoShareContract implementation
/// must adhere to, enabling compile-time verification and serving as documentation
/// for external integrators.
pub trait AutoShareTrait {
    // ============================================================================
    // Admin Management
    // ============================================================================

    /// Initializes the contract admin. Can only be called once.
    fn initialize_admin(env: Env, admin: Address);

    /// Pauses the contract. Only admin can call.
    fn pause(env: Env, admin: Address);

    /// Unpauses the contract. Only admin can call.
    fn unpause(env: Env, admin: Address);

    /// Returns the current pause status.
    fn get_paused_status(env: Env) -> bool;

    /// Registers a notification category in the on-chain registry.
    fn register_category(
        env: Env,
        admin: Address,
        category: crate::base::events::NotificationCategory,
    );

    /// Returns all registered notification categories.
    fn get_registered_categories(env: Env) -> Vec<crate::base::events::NotificationCategory>;

    /// Returns whether a notification category is registered.
    fn is_category_registered(
        env: Env,
        category: crate::base::events::NotificationCategory,
    ) -> bool;

    /// Returns the current admin address.
    fn get_admin(env: Env) -> Address;

    /// Transfers admin rights to a new address. Only current admin can call.
    fn transfer_admin(env: Env, current_admin: Address, new_admin: Address);

    /// Withdraws tokens from the contract. Only admin can call.
    fn withdraw(env: Env, admin: Address, token: Address, amount: i128, recipient: Address);

    /// Returns the contract's balance for a specified token.
    fn get_contract_balance(env: Env, token: Address) -> i128;

    // ============================================================================
    // AutoShare Group Management
    // ============================================================================

    /// Creates a new AutoShare plan with payment.
    fn create(
        env: Env,
        id: BytesN<32>,
        name: String,
        creator: Address,
        usage_count: u32,
        payment_token: Address,
    );

    /// Update members of an existing AutoShare plan.
    /// Only creator can update. Validates percentages.
    fn update_members(env: Env, id: BytesN<32>, caller: Address, new_members: Vec<GroupMember>);

    /// Retrieves an existing AutoShare plan.
    fn get(env: Env, id: BytesN<32>) -> AutoShareDetails;

    /// Retrieves all AutoShare groups.
    fn get_all_groups(env: Env) -> Vec<AutoShareDetails>;

    /// Returns the nominated administrator for a group, if a transfer is pending.
    fn get_pending_group_admin(
        env: Env,
        id: BytesN<32>,
    ) -> Result<Option<Address>, crate::base::errors::Error>;

    /// Nominates a new group administrator. The current administrator retains
    /// control until the nominee accepts.
    fn initiate_group_admin_transfer(
        env: Env,
        id: BytesN<32>,
        current_admin: Address,
        new_admin: Address,
    ) -> Result<(), crate::base::errors::Error>;

    /// Accepts a pending group-administrator transfer.
    fn accept_group_admin_transfer(
        env: Env,
        id: BytesN<32>,
        new_admin: Address,
    ) -> Result<(), crate::base::errors::Error>;

    /// Retrieves all AutoShare groups currently administered by a specific address.
    fn get_groups_by_creator(env: Env, creator: Address) -> Vec<AutoShareDetails>;

    /// Checks if an address is a member of a specific group.
    fn is_group_member(env: Env, id: BytesN<32>, address: Address) -> bool;

    /// Returns all members of a group.
    fn get_group_members(env: Env, id: BytesN<32>) -> Vec<GroupMember>;

    /// Adds a member to a group with specified percentage.
    fn add_group_member(
        env: Env,
        id: BytesN<32>,
        caller: Address,
        address: Address,
        percentage: u32,
    );

    /// Deactivates a group. Only the creator can deactivate.
    fn deactivate_group(env: Env, id: BytesN<32>, caller: Address);

    /// Activates a group. Only the creator can activate.
    fn activate_group(env: Env, id: BytesN<32>, caller: Address);

    /// Returns whether a group is active.
    fn is_group_active(env: Env, id: BytesN<32>) -> bool;

    // ============================================================================
    // Token Management
    // ============================================================================

    /// Adds a supported payment token (admin only).
    fn add_supported_token(env: Env, token: Address, admin: Address);

    /// Removes a supported payment token (admin only).
    fn remove_supported_token(env: Env, token: Address, admin: Address);

    /// Returns all supported payment tokens.
    fn get_supported_tokens(env: Env) -> Vec<Address>;

    /// Checks if a token is supported.
    fn is_token_supported(env: Env, token: Address) -> bool;

    // ============================================================================
    // Payment Configuration
    // ============================================================================

    /// Sets the usage fee (admin only).
    fn set_usage_fee(env: Env, fee: u32, admin: Address);

    /// Returns the current usage fee.
    fn get_usage_fee(env: Env) -> u32;

    // ============================================================================
    // Subscription Management
    // ============================================================================

    /// Tops up a group's subscription with additional usages.
    fn topup_subscription(
        env: Env,
        id: BytesN<32>,
        additional_usages: u32,
        payment_token: Address,
        payer: Address,
    );

    /// Sets the configurable subscription renewal grace period duration in seconds (admin only).
    fn set_grace_period(env: Env, grace_period_seconds: u64, admin: Address);

    /// Returns the configured subscription renewal grace period duration in seconds.
    fn get_grace_period(env: Env) -> u64;

    /// Returns the current subscription state for a group.
    ///
    /// The state is derived deterministically from the stored subscription timestamps
    /// and the configured grace period:
    /// - `Active`: the subscription is within its paid period.
    /// - `GracePeriod`: the paid period has elapsed but the grace window has not.
    /// - `Expired`: the grace window has elapsed.
    fn get_subscription_state(env: Env, id: BytesN<32>) -> SubscriptionState;

    /// Renews a group's subscription, transitioning it back to `Active`.
    /// Emits a state transition event when the subscription was in `GracePeriod` or `Expired`.
    fn renew_subscription(env: Env, id: BytesN<32>, payment_token: Address, payer: Address);

    /// Deterministically moves a subscription from `GracePeriod` to `Expired`
    /// once the configured grace window has elapsed. Emits a state transition event.
    fn expire_subscription(env: Env, id: BytesN<32>);

    // ============================================================================
    // Payment History
    // ============================================================================

    /// Returns all payment history for a user.
    fn get_user_payment_history(env: Env, user: Address) -> Vec<PaymentHistory>;

    /// Returns all payment history for a group.
    fn get_group_payment_history(env: Env, id: BytesN<32>) -> Vec<PaymentHistory>;

    // ============================================================================
    // Usage Tracking
    // ============================================================================

    /// Returns the remaining usages for a group.
    fn get_remaining_usages(env: Env, id: BytesN<32>) -> u32;

    /// Returns the total usages paid for a group.
    fn get_total_usages_paid(env: Env, id: BytesN<32>) -> u32;

    /// Reduces the usage count by 1.
    /// Only the creator can call this.
    fn reduce_usage(env: Env, id: BytesN<32>, caller: Address);
}
