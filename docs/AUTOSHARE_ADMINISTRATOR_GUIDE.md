# AutoShare Administrator Guide

This guide explains how administrators manage AutoShare groups and subscriptions in the Notify-Chain Soroban contract (`contract/contracts/hello-world`).

It covers two admin roles:

- **Contract admin**: manages contract-wide configuration (pause state, supported tokens, usage fees, withdrawals).
- **Group admin (creator)**: manages a specific AutoShare group (members, activation, usage/subscription lifecycle).

## Administrator responsibilities

### Contract admin responsibilities

- Initialize contract ownership (`initialize_admin`).
- Pause/unpause the contract during incidents or maintenance.
- Configure supported payment tokens and usage fees.
- Withdraw contract-held tokens when required.
- Register/maintain notification categories used by contract events.

### Group admin (creator) responsibilities

- Create groups with the correct name, creator address, initial usage count, and payment token.
- Keep member lists and split percentages accurate.
- Activate/deactivate groups based on operational status.
- Monitor remaining usages and top up subscriptions before they run out.
- Ensure only authorized addresses perform group management actions.

## Core concepts

- **AutoShare group**: a configured split/payment group identified by a `BytesN<32>` group `id`.
- **Member**: an address plus a percentage share (`GroupMember { address, percentage }`).
- **Usage/subscription**: groups consume usages; creators can purchase/top up usages and reduce usage as operations occur.
- **Active state**: inactive groups cannot be used for active operations until reactivated.

## Supported operations

### Contract administration

| Operation | Who | Purpose |
|---|---|---|
| `initialize_admin(admin)` | Deployer/initial caller | Sets the contract admin (one-time initialization). |
| `pause(admin)` / `unpause(admin)` | Contract admin | Stops/resumes mutating operations during maintenance or incidents. |
| `get_paused_status()` | Anyone | Reads current pause state. |
| `transfer_admin(current_admin, new_admin)` | Contract admin | Transfers admin rights. |
| `add_supported_token(token, admin)` | Contract admin | Allows a token to be used for payments. |
| `remove_supported_token(token, admin)` | Contract admin | Disables a token for new payments. |
| `get_supported_tokens()` / `is_token_supported(token)` | Anyone | Lists/checks accepted payment tokens. |
| `set_usage_fee(fee, admin)` / `get_usage_fee()` | Admin / Anyone | Sets or reads the per-usage fee. |
| `withdraw(admin, token, amount, recipient)` | Contract admin | Withdraws contract token balance. |
| `get_contract_balance(token)` | Anyone | Reads contract-held token balance. |
| `register_category(admin, category)` | Contract admin | Registers a notification category. |
| `get_registered_categories()` / `is_category_registered(category)` | Anyone | Reads category registry. |

### Group creation and management

| Operation | Who | Purpose |
|---|---|---|
| `create(id, name, creator, usage_count, payment_token)` | Group creator | Creates a new AutoShare group and pays for initial usages. |
| `get(id)` / `get_all_groups()` | Anyone | Reads one group or all groups. |
| `get_groups_by_creator(creator)` | Anyone | Lists groups owned by a creator. |
| `is_group_member(id, address)` / `get_group_members(id)` | Anyone | Checks membership / lists members. |
| `add_group_member(id, caller, address, percentage)` | Group creator | Adds a member with a split percentage. |
| `update_members(id, caller, new_members)` | Group creator | Replaces the member list (validates percentages). |
| `deactivate_group(id, caller)` / `activate_group(id, caller)` | Group creator | Toggles group active state. |
| `is_group_active(id)` | Anyone | Reads active state. |

### Subscription and usage operations

| Operation | Who | Purpose |
|---|---|---|
| `topup_subscription(id, additional_usages, payment_token, payer)` | Payer (authorized caller per contract rules) | Purchases additional usages for a group. |
| `get_remaining_usages(id)` | Anyone | Returns remaining usage balance. |
| `get_total_usages_paid(id)` | Anyone | Returns total usages purchased. |
| `reduce_usage(id, caller)` | Group creator | Consumes one usage (fails if inactive or none remaining). |
| `get_user_payment_history(user)` | Anyone | Reads payment history for a user. |
| `get_group_payment_history(id)` | Anyone | Reads payment history for a group. |

## Example workflows

### 1. Contract admin initial setup

```rust
// 1) Initialize admin (once)
client.initialize_admin(&admin);

// 2) Configure payment token and fee
client.add_supported_token(&payment_token, &admin);
client.set_usage_fee(&100, &admin);

// 3) Confirm configuration
let supported = client.is_token_supported(&payment_token);
let fee = client.get_usage_fee();
```

### 2. Create a group and configure members

```rust
// Creator creates a group with initial usages
client.create(
    &group_id,
    &String::from_str(&env, "Operations Split"),
    &creator,
    &50,            // initial usage_count
    &payment_token,
);

// Add members (percentages must satisfy contract validation)
client.add_group_member(&group_id, &creator, &member_a, &60);
client.add_group_member(&group_id, &creator, &member_b, &40);

// Verify
let members = client.get_group_members(&group_id);
let active = client.is_group_active(&group_id);
```

### 3. Update members safely

```rust
let new_members = vec![
    &env,
    GroupMember { address: member_a.clone(), percentage: 50 },
    GroupMember { address: member_b.clone(), percentage: 30 },
    GroupMember { address: member_c.clone(), percentage: 20 },
];

client.update_members(&group_id, &creator, &new_members);
```

Before updating members:
- confirm total percentages meet contract rules;
- confirm the caller is the group creator;
- communicate the change to affected members.

### 4. Top up subscription usages

```rust
client.topup_subscription(
    &group_id,
    &25,            // additional_usages
    &payment_token,
    &payer,
);

let remaining = client.get_remaining_usages(&group_id);
let total_paid = client.get_total_usages_paid(&group_id);
```

### 5. Pause/unpause during an incident

```rust
// Contract admin pauses mutating operations
client.pause(&admin);

// ...investigate/mitigate...

client.unpause(&admin);
```

## Relevant contract events

AutoShare and admin operations emit contract events for off-chain indexing and audit trails. Key events include:

| Event | When it is emitted | Key fields (representative) |
|---|---|---|
| `AutoshareCreated` | A group is created. | `creator` (topic), `category`/`priority` (topics), `id` |
| `AutoshareUpdated` | A group's member configuration is updated. | `updater` (topic), `category`/`priority` (topics), `id` |
| `GroupActivated` | A group is reactivated. | `creator` (topic), `category`/`priority` (topics), `id` |
| `GroupDeactivated` | A group is deactivated. | `creator` (topic), `category`/`priority` (topics), `id` |
| `SubscriptionCancelled` | A subscription/group is cancelled (deactivated and usages cleared). | `group_id` (topic), `subscriber` (topic), `cancelled_at` |
| `ContractPaused` | Contract is paused by admin. | `admin`, pause metadata |
| `ContractUnpaused` | Contract is unpaused by admin. | `admin`, unpause metadata |
| `AdminTransferred` | Admin rights are transferred. | previous/new admin metadata |
| `CategoryRegistered` | A notification category is registered. | admin/category metadata |

Event definitions live in `contract/contracts/hello-world/src/base/events.rs`. When integrating indexers, treat the event schema as the source of truth and handle unknown/additive fields defensively.

## Operational checks

- Verify `get_paused_status()` before troubleshooting failed mutations.
- Verify token support with `is_token_supported()` before create/top-up.
- Check `get_remaining_usages()` before operations that consume usage.
- Use `get_group_payment_history()` and `get_user_payment_history()` for subscription/payment audits.
- Subscribe to group lifecycle events (`AutoshareCreated`/`AutoshareUpdated`/`GroupActivated`/`GroupDeactivated`) for admin dashboards.

## Troubleshooting

| Symptom | Likely cause | Check |
|---|---|---|
| Create/top-up fails | Token not supported or insufficient approval/balance | `is_token_supported`, token allowance/balance, fee config |
| Member update fails | Invalid percentages or non-creator caller | Member percentage totals, caller is group creator |
| Usage reduction fails | Group inactive or no usages remaining | `is_group_active`, `get_remaining_usages` |
| Mutating call fails unexpectedly | Contract paused | `get_paused_status` |
| Admin action rejected | Wrong admin address | `get_admin()` |
