#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger, LedgerInfo},
    token, Address, Env, String, Symbol, TryIntoVal,
};
use types::{DisputeOutcome, SubmissionStatus, TaskStatus};

fn create_token_contract<'a>(env: &Env, admin: &Address) -> token::Client<'a> {
    let token_address = env.register_stellar_asset_contract(admin.clone());
    token::Client::new(env, &token_address)
}

fn setup_test() -> (
    Env,
    Address,
    Address,
    Address,
    token::Client<'static>,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let poster = Address::generate(&env);
    let contributor = Address::generate(&env);
    let token_client = create_token_contract(&env, &admin);

    // Mint tokens to poster
    token_client.mint(&poster, &10_000_000_000); // 1000 XLM

    // Deploy contract
    let contract_id = env.register_contract(None, TaskBountyContract);
    let client = TaskBountyContractClient::new(&env, &contract_id);

    // Initialize
    let dispute_resolver = Address::generate(&env);
    client.initialize(&dispute_resolver, &admin);

    (env, poster, contributor, admin, token_client, contract_id)
}

#[test]
fn test_create_task() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let title = String::from_str(&env, "Build DEX Interface");
    let description = String::from_str(&env, "Create a React frontend for Stellar DEX");
    let reward = 100_000_000; // 10 XLM
    let deadline = env.ledger().timestamp() + 2_592_000; // 30 days

    let task_id = client.create_task(
        &poster,
        &title,
        &description,
        &token_client.address,
        &reward,
        &deadline,
        &3,
    );

    assert_eq!(task_id, 1);

    let task = client.get_task(&task_id);
    assert_eq!(task.poster, poster);
    assert_eq!(task.title, title);
    assert_eq!(task.reward, reward);
    assert_eq!(task.deadline, deadline);
    assert_eq!(task.max_submissions, 3);
    assert_eq!(task.status, TaskStatus::Open);
}

#[test]
#[should_panic(expected = "InsufficientReward")]
fn test_create_task_insufficient_reward() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let title = String::from_str(&env, "Task");
    let description = String::from_str(&env, "Description");
    let reward = 100_000; // Too low
    let deadline = env.ledger().timestamp() + 86400;

    client.create_task(
        &poster,
        &title,
        &description,
        &token_client.address,
        &reward,
        &deadline,
        &1,
    );
}

#[test]
#[should_panic(expected = "InvalidDeadline")]
fn test_create_task_past_deadline() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let title = String::from_str(&env, "Task");
    let description = String::from_str(&env, "Description");
    let reward = 10_000_000;
    let deadline = env.ledger().timestamp() - 1; // Past

    client.create_task(
        &poster,
        &title,
        &description,
        &token_client.address,
        &reward,
        &deadline,
        &1,
    );
}

#[test]
fn test_submit_work() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    // Create task
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &3,
    );

    // Submit work
    let work_url = String::from_str(&env, "ipfs://QmXxxx");
    let description = String::from_str(&env, "Completed work");

    let submission_id = client.submit_work(&task_id, &contributor, &work_url, &description);

    assert_eq!(submission_id, 1);

    let submission = client.get_submission(&submission_id);
    assert_eq!(submission.task_id, task_id);
    assert_eq!(submission.contributor, contributor);
    assert_eq!(submission.work_url, work_url);
    assert_eq!(submission.status, SubmissionStatus::Pending);

    // Check task updated
    let task = client.get_task(&task_id);
    assert_eq!(task.status, TaskStatus::InProgress);
    assert_eq!(task.submission_count, 1);
}

#[test]
#[should_panic(expected = "AlreadySubmitted")]
fn test_submit_work_twice() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &3,
    );

    let work_url = String::from_str(&env, "ipfs://QmXxxx");
    let description = String::from_str(&env, "Work");

    client.submit_work(&task_id, &contributor, &work_url, &description);
    client.submit_work(&task_id, &contributor, &work_url, &description); // Should panic
}

#[test]
#[should_panic(expected = "TaskExpired")]
fn test_submit_work_expired() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
    );

    // Fast forward past deadline
    env.ledger().with_mut(|li| {
        li.timestamp = li.timestamp + 86401;
    });

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://QmXxxx"),
        &String::from_str(&env, "Work"),
    );
}

#[test]
fn test_approve_submission() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let reward = 10_000_000;

    // Create task
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &reward,
        &(env.ledger().timestamp() + 86400),
        &1,
    );

    // Submit work
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://QmXxxx"),
        &String::from_str(&env, "Work"),
    );

    let contributor_balance_before = token_client.balance(&contributor);

    // Approve
    client.approve_submission(&task_id, &submission_id, &poster);

    // Check payment
    let contributor_balance_after = token_client.balance(&contributor);
    assert_eq!(
        contributor_balance_after,
        contributor_balance_before + reward
    );

    // Check statuses
    let task = client.get_task(&task_id);
    assert_eq!(task.status, TaskStatus::Completed);

    let submission = client.get_submission(&submission_id);
    assert_eq!(submission.status, SubmissionStatus::Approved);
}

#[test]
fn test_acknowledge_submission_records_receipt_without_approval() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
fn test_approve_submission_distributes_reward_among_contributors() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let second_contributor = Address::generate(&env);
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let reward = 10_000_003_i128;

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Collaborative task"),
        &String::from_str(&env, "Two contributors share the reward"),
        &token_client.address,
        &reward,
        &(env.ledger().timestamp() + 86400),
        &2,
    );
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://QmXxxx"),
        &String::from_str(&env, "Work"),
    );

    client.acknowledge_submission(&task_id, &submission_id, &poster);

    let acknowledgement = client
        .get_submission_acknowledgement(&submission_id)
        .unwrap();
    assert_eq!(acknowledgement.task_id, task_id);
    assert_eq!(acknowledgement.submission_id, submission_id);
    assert_eq!(acknowledgement.acknowledged_by, poster);
    assert_eq!(acknowledgement.acknowledged_at, env.ledger().timestamp());
    assert_eq!(
        client.get_submission(&submission_id).status,
        SubmissionStatus::Pending
    );

    let events = env.events().all();
    let (_contract, topics, data) = events.last().unwrap();
    let topic: Symbol = topics.get(0).unwrap().try_into_val(&env).unwrap();
    let action: Symbol = topics.get(1).unwrap().try_into_val(&env).unwrap();
    assert_eq!(topic, soroban_sdk::symbol_short!("sub"));
    assert_eq!(action, soroban_sdk::symbol_short!("received"));
    let (event_task_id, event_submission_id, event_poster, event_timestamp): (
        u64,
        u64,
        Address,
        u64,
    ) = data.try_into_val(&env).unwrap();
    assert_eq!(event_task_id, task_id);
    assert_eq!(event_submission_id, submission_id);
    assert_eq!(event_poster, poster);
    assert_eq!(event_timestamp, acknowledgement.acknowledged_at);
}

#[test]
#[should_panic(expected = "SubmissionAlreadyAcknowledged")]
fn test_acknowledge_submission_twice_fails() {
        &String::from_str(&env, "ipfs://first"),
        &String::from_str(&env, "First contribution"),
    );
    client.submit_work(
        &task_id,
        &second_contributor,
        &String::from_str(&env, "ipfs://second"),
        &String::from_str(&env, "Second contribution"),
    );

    let first_balance = token_client.balance(&contributor);
    let second_balance = token_client.balance(&second_contributor);
    let mut allocations = Vec::new(&env);
    allocations.push_back(types::RewardAllocation {
        recipient: contributor.clone(),
        percentage_bps: 7000,
    });
    allocations.push_back(types::RewardAllocation {
        recipient: second_contributor.clone(),
        percentage_bps: 3000,
    });

    client.approve_submission_with_distribution(&task_id, &submission_id, &poster, &allocations);

    assert_eq!(
        token_client.balance(&contributor),
        first_balance + 7_000_002
    );
    assert_eq!(
        token_client.balance(&second_contributor),
        second_balance + 3_000_001
    );
    assert_eq!(token_client.balance(&contract_id), 0);
    assert_eq!(client.get_task(&task_id).status, TaskStatus::Completed);
    assert_eq!(
        client.get_submission(&submission_id).status,
        SubmissionStatus::Approved
    );
}

#[test]
#[should_panic(expected = "InvalidRewardAllocation")]
fn test_approve_submission_rejects_allocation_not_totaling_one_hundred_percent() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
    );
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://contribution"),
        &String::from_str(&env, "Work"),
    );
    let mut allocations = Vec::new(&env);
    allocations.push_back(types::RewardAllocation {
        recipient: contributor,
        percentage_bps: 9999,
    });

    client.approve_submission_with_distribution(&task_id, &submission_id, &poster, &allocations);
}

#[test]
#[should_panic(expected = "InvalidRewardAllocation")]
fn test_approve_submission_rejects_allocation_over_one_hundred_percent() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
    );
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://QmXxxx"),
        &String::from_str(&env, "Work"),
    );

    client.acknowledge_submission(&task_id, &submission_id, &poster);
    client.acknowledge_submission(&task_id, &submission_id, &poster);
}

#[test]
#[should_panic(expected = "Unauthorized")]
fn test_acknowledge_submission_requires_task_poster() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
        &String::from_str(&env, "ipfs://contribution"),
        &String::from_str(&env, "Work"),
    );
    let mut allocations = Vec::new(&env);
    allocations.push_back(types::RewardAllocation {
        recipient: contributor.clone(),
        percentage_bps: 6000,
    });
    allocations.push_back(types::RewardAllocation {
        recipient: contributor,
        percentage_bps: 5000,
    });

    client.approve_submission_with_distribution(&task_id, &submission_id, &poster, &allocations);
}

#[test]
#[should_panic(expected = "InvalidRewardAllocation")]
fn test_approve_submission_rejects_non_contributor_recipient() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let unsubmitted_recipient = Address::generate(&env);
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
    );
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://QmXxxx"),
        &String::from_str(&env, "Work"),
    );

    client.acknowledge_submission(&task_id, &submission_id, &contributor);
        &String::from_str(&env, "ipfs://contribution"),
        &String::from_str(&env, "Work"),
    );
    let mut allocations = Vec::new(&env);
    allocations.push_back(types::RewardAllocation {
        recipient: contributor,
        percentage_bps: 5000,
    });
    allocations.push_back(types::RewardAllocation {
        recipient: unsubmitted_recipient,
        percentage_bps: 5000,
    });

    client.approve_submission_with_distribution(&task_id, &submission_id, &poster, &allocations);
}

#[test]
fn test_approve_submission_distribution_rolls_back_if_a_transfer_fails() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let second_contributor = Address::generate(&env);
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let reward = 10_000_000_i128;
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &reward,
        &(env.ledger().timestamp() + 86400),
        &2,
    );
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://first"),
        &String::from_str(&env, "First contribution"),
    );
    client.submit_work(
        &task_id,
        &second_contributor,
        &String::from_str(&env, "ipfs://second"),
        &String::from_str(&env, "Second contribution"),
    );

    token_client.transfer(&contract_id, &poster, &(reward / 2));
    let mut allocations = Vec::new(&env);
    allocations.push_back(types::RewardAllocation {
        recipient: contributor.clone(),
        percentage_bps: 5000,
    });
    allocations.push_back(types::RewardAllocation {
        recipient: second_contributor.clone(),
        percentage_bps: 5000,
    });

    let result = client.try_approve_submission_with_distribution(
        &task_id,
        &submission_id,
        &poster,
        &allocations,
    );

    assert!(result.is_err());
    assert_eq!(token_client.balance(&contributor), 0);
    assert_eq!(token_client.balance(&second_contributor), 0);
    assert_eq!(token_client.balance(&contract_id), reward / 2);
    assert_eq!(client.get_task(&task_id).status, TaskStatus::InProgress);
    assert_eq!(
        client.get_submission(&submission_id).status,
        SubmissionStatus::Pending
    );
}

#[test]
fn test_reject_submission() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
    );

    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://QmXxxx"),
        &String::from_str(&env, "Work"),
    );

    client.reject_submission(
        &task_id,
        &submission_id,
        &poster,
        &String::from_str(&env, "Incomplete"),
    );

    let submission = client.get_submission(&submission_id);
    assert_eq!(submission.status, SubmissionStatus::Rejected);
}

#[test]
fn test_cancel_task() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let reward = 10_000_000;
    let poster_balance_before = token_client.balance(&poster);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &reward,
        &(env.ledger().timestamp() + 86400),
        &1,
    );

    client.cancel_task(&task_id, &poster);

    // Check refund
    let poster_balance_after = token_client.balance(&poster);
    assert_eq!(poster_balance_after, poster_balance_before);

    // Check status
    let task = client.get_task(&task_id);
    assert_eq!(task.status, TaskStatus::Cancelled);
}

#[test]
fn test_raise_dispute() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
    );

    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://QmXxxx"),
        &String::from_str(&env, "Work"),
    );

    client.reject_submission(
        &task_id,
        &submission_id,
        &poster,
        &String::from_str(&env, "Incomplete"),
    );

    client.raise_dispute(
        &task_id,
        &submission_id,
        &contributor,
        &String::from_str(&env, "Work is complete"),
    );

    let task = client.get_task(&task_id);
    assert_eq!(task.status, TaskStatus::Disputed);
}

#[test]
fn test_multiple_submissions() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &3,
    );

    let contributor2 = Address::generate(&env);
    let contributor3 = Address::generate(&env);

    let sub1 = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://1"),
        &String::from_str(&env, "Work 1"),
    );

    let sub2 = client.submit_work(
        &task_id,
        &contributor2,
        &String::from_str(&env, "ipfs://2"),
        &String::from_str(&env, "Work 2"),
    );

    let sub3 = client.submit_work(
        &task_id,
        &contributor3,
        &String::from_str(&env, "ipfs://3"),
        &String::from_str(&env, "Work 3"),
    );

    let submissions = client.get_task_submissions(&task_id);
    assert_eq!(submissions.len(), 3);
    assert_eq!(submissions.get(0).unwrap(), sub1);
    assert_eq!(submissions.get(1).unwrap(), sub2);
    assert_eq!(submissions.get(2).unwrap(), sub3);
}

#[test]
fn test_get_total_tasks() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    assert_eq!(client.get_total_tasks(), 0);

    client.create_task(
        &poster,
        &String::from_str(&env, "Task 1"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
    );

    assert_eq!(client.get_total_tasks(), 1);

    client.create_task(
        &poster,
        &String::from_str(&env, "Task 2"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86400),
        &1,
    );

    assert_eq!(client.get_total_tasks(), 2);
}

#[test]
fn test_register_api_key() {
    let (env, _, _, admin, _, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let label = String::from_str(&env, "Primary Key");
    let fingerprint = BytesN::from_array(&env, &[1u8; 32]);

    let key_id = client.register_api_key(&admin, &label, &fingerprint);
    assert_eq!(key_id, 1);

    let keys = client.get_active_api_keys(&admin);
    assert_eq!(keys.len(), 1);

    let key = keys.get(0).unwrap();
    assert_eq!(key.id, key_id);
    assert_eq!(key.label, label);
    assert!(key.is_active);
    assert!(key.is_primary);
    assert_eq!(key.fingerprint, fingerprint);
    assert!(client.is_api_key_active(&admin, &fingerprint));
}

#[test]
fn test_rotate_api_key_keeps_old_key_active() {
    let (env, _, _, admin, _, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let initial_label = String::from_str(&env, "Primary Key");
    let initial_fingerprint = BytesN::from_array(&env, &[1u8; 32]);
    let original_key_id = client.register_api_key(&admin, &initial_label, &initial_fingerprint);

    let rotated_label = String::from_str(&env, "Rotated Key");
    let rotated_fingerprint = BytesN::from_array(&env, &[2u8; 32]);
    let reason = String::from_str(&env, "Quarterly rotation");

    let new_key_id = client.rotate_api_key(
        &admin,
        &original_key_id,
        &rotated_label,
        &rotated_fingerprint,
        &reason,
    );

    assert_eq!(new_key_id, 2);
    assert!(client.is_api_key_active(&admin, &initial_fingerprint));
    assert!(client.is_api_key_active(&admin, &rotated_fingerprint));

    let keys = client.get_active_api_keys(&admin);
    assert_eq!(keys.len(), 2);

    let old_key = keys.get(0).unwrap();
    let new_key = keys.get(1).unwrap();

    assert_eq!(old_key.id, original_key_id);
    assert!(!old_key.is_primary);
    assert!(old_key.is_active);

    assert_eq!(new_key.id, new_key_id);
    assert!(new_key.is_primary);
    assert!(new_key.is_active);
    assert_eq!(new_key.previous_credential_id, original_key_id);

    let history = client.get_api_key_rotation_history(&admin);
    assert_eq!(history.len(), 1);
    let entry = history.get(0).unwrap();
    assert_eq!(entry.old_credential_id, original_key_id);
    assert_eq!(entry.new_credential_id, new_key_id);
    assert_eq!(entry.reason, reason);
}

#[test]
#[should_panic(expected = "ApiKeyAlreadyExists")]
fn test_register_api_key_rejects_duplicate_active_fingerprint() {
    let (env, _, _, admin, _, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let label = String::from_str(&env, "Primary Key");
    let fingerprint = BytesN::from_array(&env, &[1u8; 32]);

    client.register_api_key(&admin, &label, &fingerprint);
    client.register_api_key(&admin, &String::from_str(&env, "Duplicate"), &fingerprint);
}

#[test]
fn test_revoke_api_key_promotes_remaining_primary() {
    let (env, _, _, admin, _, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let first = client.register_api_key(
        &admin,
        &String::from_str(&env, "Primary"),
        &BytesN::from_array(&env, &[1u8; 32]),
    );
    let second = client.register_api_key(
        &admin,
        &String::from_str(&env, "Backup"),
        &BytesN::from_array(&env, &[2u8; 32]),
    );

    client.revoke_api_key(&admin, &first);

    let keys = client.get_active_api_keys(&admin);
    assert_eq!(keys.len(), 1);
    let remaining = keys.get(0).unwrap();
    assert_eq!(remaining.id, second);
    assert!(remaining.is_primary);
    assert!(client.is_api_key_active(&admin, &BytesN::from_array(&env, &[2u8; 32])));
}

// ============================================================================
// Dispute resolution, expiration, and escalation tests  (#1236)
// ============================================================================

use types::{DisputeStatus};

/// Like `setup_test` but also returns the dispute_resolver address so tests
/// can call `resolve_dispute`.
fn setup_test_with_resolver() -> (
    Env,
    Address, // poster
    Address, // contributor
    Address, // admin
    Address, // dispute_resolver
    token::Client<'static>,
    Address, // contract_id
) {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let poster = Address::generate(&env);
    let contributor = Address::generate(&env);
    let dispute_resolver = Address::generate(&env);
    let token_client = create_token_contract(&env, &admin);

    token_client.mint(&poster, &10_000_000_000);

    let contract_id = env.register_contract(None, TaskBountyContract);
    let client = TaskBountyContractClient::new(&env, &contract_id);
    client.initialize(&dispute_resolver, &admin);

    (env, poster, contributor, admin, dispute_resolver, token_client, contract_id)
}

/// Creates a task, submits work, rejects the submission, and raises a dispute.
/// Returns `(client, task_id, submission_id, dispute_id)`.
fn create_disputed_task(
    env: &Env,
    client: &TaskBountyContractClient,
    poster: &Address,
    contributor: &Address,
    token: &Address,
) -> (u64, u64, u64) {
    let task_id = client.create_task(
        poster,
        &String::from_str(env, "Task"),
        &String::from_str(env, "Description"),
        token,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );
    let submission_id = client.submit_work(
        &task_id,
        contributor,
        &String::from_str(env, "ipfs://work"),
        &String::from_str(env, "Done"),
    );
    client.reject_submission(
        &task_id,
        &submission_id,
        poster,
        &String::from_str(env, "Not good enough"),
    );
    client.raise_dispute(
        &task_id,
        &submission_id,
        contributor,
        &String::from_str(env, "Work is complete"),
    );
    let dispute_id = 1u64; // first dispute counter value
    (task_id, submission_id, dispute_id)
}

// ── resolution period config ─────────────────────────────────────────────────

#[test]
fn test_default_resolution_period() {
    let (env, _, _, _, _, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    // 7 days = 604800 seconds
    assert_eq!(client.get_resolution_period(), 604_800);
}

#[test]
fn test_admin_can_set_resolution_period() {
    let (env, _, _, admin, _, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    client.set_resolution_period(&admin, &3_600u64);
    assert_eq!(client.get_resolution_period(), 3_600);
}

#[test]
#[should_panic(expected = "Unauthorized")]
fn test_non_admin_cannot_set_resolution_period() {
    let (env, poster, _, _, _, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    client.set_resolution_period(&poster, &3_600u64);
}

#[test]
#[should_panic(expected = "InvalidResolutionPeriod")]
fn test_zero_resolution_period_rejected() {
    let (env, _, _, admin, _, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    client.set_resolution_period(&admin, &0u64);
}

// ── raise_dispute stores deadline ────────────────────────────────────────────

#[test]
fn test_raise_dispute_records_deadline() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let now = env.ledger().timestamp();
    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    let dispute = client.get_dispute(&dispute_id);
    assert_eq!(dispute.status, DisputeStatus::Open);
    // deadline = now + default 7 days
    assert_eq!(dispute.resolution_deadline, now + 604_800);
}

// ── get_dispute ───────────────────────────────────────────────────────────────

#[test]
fn test_get_dispute_returns_correct_fields() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (task_id, submission_id, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    let dispute = client.get_dispute(&dispute_id);
    assert_eq!(dispute.id, dispute_id);
    assert_eq!(dispute.task_id, task_id);
    assert_eq!(dispute.submission_id, submission_id);
    assert_eq!(dispute.raiser, contributor);
    assert_eq!(dispute.status, DisputeStatus::Open);
}

#[test]
fn test_dispute_evidence_query_starts_empty() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    assert!(client
        .get_dispute_evidence_references(&dispute_id)
        .is_empty());
}

#[test]
#[should_panic(expected = "DisputeNotFound")]
fn test_dispute_evidence_query_rejects_unknown_dispute() {
    let (env, _, _, _, _, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    client.get_dispute_evidence_references(&99u64);
}

#[test]
fn test_dispute_participants_can_register_evidence() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);
    let poster_reference = String::from_str(&env, "https://example.com/evidence");
    let contributor_reference = String::from_str(&env, "ipfs://bafybeievidence");

    client.register_dispute_evidence(&dispute_id, &poster, &poster_reference);
    client.register_dispute_evidence(&dispute_id, &contributor, &contributor_reference);

    let references = client.get_dispute_evidence_references(&dispute_id);
    assert_eq!(references.len(), 2);
    let first = references.get(0).unwrap();
    assert_eq!(first.dispute_id, dispute_id);
    assert_eq!(first.submitted_by, poster);
    assert_eq!(first.reference, poster_reference);
    assert_eq!(first.submitted_at, env.ledger().timestamp());
    let second = references.get(1).unwrap();
    assert_eq!(second.submitted_by, contributor);
    assert_eq!(second.reference, contributor_reference);

    let events = env.events().all();
    let (_contract, topics, data) = events.last().unwrap();
    let topic: Symbol = topics.get(0).unwrap().try_into_val(&env).unwrap();
    let action: Symbol = topics.get(1).unwrap().try_into_val(&env).unwrap();
    assert_eq!(topic, soroban_sdk::symbol_short!("disp"));
    assert_eq!(action, soroban_sdk::symbol_short!("evidence"));
    let (event_dispute_id, event_submitter, event_reference, event_submitted_at): (
        u64,
        Address,
        String,
        u64,
    ) = data.try_into_val(&env).unwrap();
    assert_eq!(event_dispute_id, dispute_id);
    assert_eq!(event_submitter, contributor);
    assert_eq!(event_reference, second.reference);
    assert_eq!(event_submitted_at, second.submitted_at);
}

#[test]
fn test_non_participant_cannot_register_dispute_evidence() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);
    let attacker = Address::generate(&env);

    assert!(client
        .try_register_dispute_evidence(
            &dispute_id,
            &attacker,
            &String::from_str(&env, "https://example.com/evidence"),
        )
        .is_err());
    assert!(client
        .get_dispute_evidence_references(&dispute_id)
        .is_empty());
}

#[test]
fn test_invalid_evidence_reference_is_rejected() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    for reference in ["", "ftp://example.com/evidence", "https://", "ipfs://"] {
        assert!(client
            .try_register_dispute_evidence(
                &dispute_id,
                &poster,
                &String::from_str(&env, reference),
            )
            .is_err());
    }
    let oversized_reference = [b'a'; 2049];
    assert!(client
        .try_register_dispute_evidence(
            &dispute_id,
            &poster,
            &String::from_bytes(&env, &oversized_reference),
        )
        .is_err());
    assert!(client
        .get_dispute_evidence_references(&dispute_id)
        .is_empty());
}

#[test]
fn test_resolved_dispute_rejects_evidence_registration() {
    let (env, poster, contributor, _, resolver, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);
    client.resolve_dispute(
        &dispute_id,
        &resolver,
        &String::from_str(&env, "Contributor wins"),
    );

    assert!(client
        .try_register_dispute_evidence(
            &dispute_id,
            &poster,
            &String::from_str(&env, "https://example.com/evidence"),
        )
        .is_err());
}

#[test]
fn test_supported_dispute_outcomes_are_exposed() {
    let (env, _, _, _, _, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let outcomes = client.get_supported_dispute_outcomes();
    assert_eq!(outcomes.len(), 3);
    assert_eq!(outcomes.get(0), Some(DisputeOutcome::ContributorPrevails));
    assert_eq!(outcomes.get(1), Some(DisputeOutcome::TaskPosterPrevails));
    assert_eq!(outcomes.get(2), Some(DisputeOutcome::NoChange));
}

#[test]
#[should_panic(expected = "DisputeNotFound")]
fn test_get_nonexistent_dispute_panics() {
    let (env, _, _, _, _, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    client.get_dispute(&99u64);
}

// ── is_dispute_expired ────────────────────────────────────────────────────────

#[test]
fn test_dispute_not_expired_before_deadline() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    assert!(!client.is_dispute_expired(&dispute_id));
}

#[test]
fn test_dispute_expired_after_deadline() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    // Advance past the 7-day default
    env.ledger().with_mut(|li| {
        li.timestamp += 604_801;
    });

    assert!(client.is_dispute_expired(&dispute_id));
}

// ── resolve_dispute ───────────────────────────────────────────────────────────

#[test]
fn test_resolver_can_resolve_dispute() {
    let (env, poster, contributor, _, dispute_resolver, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    client.resolve_dispute(
        &dispute_id,
        &dispute_resolver,
        &String::from_str(&env, "Contributor wins"),
    );

    let dispute = client.get_dispute(&dispute_id);
    assert_eq!(dispute.status, DisputeStatus::Resolved);
}

#[test]
#[should_panic(expected = "Unauthorized")]
fn test_non_resolver_cannot_resolve_dispute() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    client.resolve_dispute(
        &dispute_id,
        &poster, // poster is not the resolver
        &String::from_str(&env, "Poster wins"),
    );
}

#[test]
#[should_panic(expected = "DisputeAlreadyResolved")]
fn test_cannot_resolve_twice() {
    let (env, poster, contributor, _, dispute_resolver, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    let ruling = String::from_str(&env, "Contributor wins");
    client.resolve_dispute(&dispute_id, &dispute_resolver, &ruling);
    client.resolve_dispute(&dispute_id, &dispute_resolver, &ruling);
}

#[test]
#[should_panic(expected = "DisputeNotFound")]
fn test_resolve_nonexistent_dispute_panics() {
    let (env, _, _, _, dispute_resolver, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    client.resolve_dispute(
        &99u64,
        &dispute_resolver,
        &String::from_str(&env, "ruling"),
    );
}

// ── escalate_dispute ──────────────────────────────────────────────────────────

#[test]
fn test_anyone_can_escalate_after_deadline() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let third_party = Address::generate(&env);

    let (task_id, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    env.ledger().with_mut(|li| {
        li.timestamp += 604_801;
    });

    client.escalate_dispute(&dispute_id, &third_party);

    let dispute = client.get_dispute(&dispute_id);
    assert_eq!(dispute.status, DisputeStatus::Escalated);

    // Task must reflect the escalated state
    let task = client.get_task(&task_id);
    assert_eq!(task.status, TaskStatus::Escalated);
}

#[test]
#[should_panic(expected = "DisputeNotExpired")]
fn test_cannot_escalate_before_deadline() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    client.escalate_dispute(&dispute_id, &poster);
}

#[test]
#[should_panic(expected = "DisputeAlreadyEscalated")]
fn test_cannot_escalate_twice() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    env.ledger().with_mut(|li| {
        li.timestamp += 604_801;
    });

    client.escalate_dispute(&dispute_id, &poster);
    client.escalate_dispute(&dispute_id, &poster);
}

#[test]
#[should_panic(expected = "DisputeAlreadyResolved")]
fn test_cannot_escalate_resolved_dispute() {
    let (env, poster, contributor, _, dispute_resolver, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let (_, _, dispute_id) =
        create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    client.resolve_dispute(
        &dispute_id,
        &dispute_resolver,
        &String::from_str(&env, "Resolved"),
    );

    // Advance past deadline — should still fail because already resolved
    env.ledger().with_mut(|li| {
        li.timestamp += 604_801;
    });

    client.escalate_dispute(&dispute_id, &poster);
}

#[test]
#[should_panic(expected = "DisputeNotFound")]
fn test_escalate_nonexistent_dispute_panics() {
    let (env, poster, _, _, _, _, contract_id) = setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    client.escalate_dispute(&99u64, &poster);
}

// ── escalation cannot release funds ──────────────────────────────────────────

#[test]
fn test_escalation_does_not_release_funds() {
    let (env, poster, contributor, _, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let third_party = Address::generate(&env);

    let reward: i128 = 10_000_000;
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &reward,
        &(env.ledger().timestamp() + 86_400),
        &1,
    );
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Done"),
    );
    client.reject_submission(
        &task_id,
        &submission_id,
        &poster,
        &String::from_str(&env, "No"),
    );
    client.raise_dispute(
        &task_id,
        &submission_id,
        &contributor,
        &String::from_str(&env, "I did the work"),
    );

    let contributor_balance_before = token_client.balance(&contributor);

    env.ledger().with_mut(|li| {
        li.timestamp += 604_801;
    });

    client.escalate_dispute(&1u64, &third_party);

    // Funds must not have moved
    assert_eq!(token_client.balance(&contributor), contributor_balance_before);
}

// ── custom resolution period applied to new disputes ─────────────────────────

#[test]
fn test_custom_resolution_period_applied_to_new_disputes() {
    let (env, poster, contributor, admin, _, token_client, contract_id) =
        setup_test_with_resolver();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    // Set 1-hour resolution period
    client.set_resolution_period(&admin, &3_600u64);

    let now = env.ledger().timestamp();
    create_disputed_task(&env, &client, &poster, &contributor, &token_client.address);

    let dispute = client.get_dispute(&1u64);
    assert_eq!(dispute.resolution_deadline, now + 3_600);
}

// ============================================================================
// Task cancellation acknowledgement tests (#1333)
// ============================================================================

#[test]
fn test_acknowledge_cancellation_by_eligible_contributor() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );

    client.cancel_task(&task_id, &poster);

    client.acknowledge_cancellation(&task_id, &contributor);

    assert!(client.has_acknowledged_cancellation(&task_id, &contributor));
}

#[test]
fn test_cancellation_acknowledgements_are_stored_per_task() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );

    client.cancel_task(&task_id, &poster);
    client.acknowledge_cancellation(&task_id, &contributor);

    let acks = client.get_cancellation_acknowledgements(&task_id);
    assert_eq!(acks.len(), 1);
    assert_eq!(acks.get(0).unwrap(), contributor);
}

#[test]
fn test_duplicate_cancellation_acknowledgement_is_consistent() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );

    client.cancel_task(&task_id, &poster);
    client.acknowledge_cancellation(&task_id, &contributor);
    client.acknowledge_cancellation(&task_id, &contributor);

    let acks = client.get_cancellation_acknowledgements(&task_id);
    assert_eq!(acks.len(), 1);
    assert!(client.has_acknowledged_cancellation(&task_id, &contributor));
}

#[test]
#[should_panic(expected = "TaskNotCancelled")]
fn test_acknowledge_cancellation_requires_cancelled_task() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );

    client.acknowledge_cancellation(&task_id, &contributor);
}

#[test]
#[should_panic(expected = "NotEligibleContributor")]
fn test_acknowledge_cancellation_rejects_ineligible_contributor() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);
    let outsider = Address::generate(&env);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    client.cancel_task(&task_id, &poster);
    client.acknowledge_cancellation(&task_id, &outsider);
}

#[test]
fn test_cancellation_acknowledgement_event_emitted() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );

    client.cancel_task(&task_id, &poster);
    client.acknowledge_cancellation(&task_id, &contributor);

    let events = env.events().all();
    let mut found = false;
    for i in 0..events.len() {
        let (_, topics, _) = events.get(i).unwrap();
        if topics.len() >= 2 {
            let topic0: soroban_sdk::Symbol = topics.get(0).unwrap().try_into().unwrap();
            if topic0 == soroban_sdk::Symbol::new(&env, "cancellation_ack") {
                found = true;
            }
        }
    }
    assert!(found, "cancellation acknowledgement event not emitted");
}

// ============================================================================
// Task participation eligibility tests (#1334)
// ============================================================================

#[test]
fn test_poster_can_configure_eligibility() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    let requirements = EligibilityRequirements {
        min_reputation: 10,
        required_skills: String::from_str(&env, "rust"),
        allowlist_only: false,
    };

    client.set_eligibility_requirements(&task_id, &poster, &requirements);

    let stored = client.get_eligibility_requirements(&task_id);
    assert_eq!(stored.min_reputation, 10);
    assert_eq!(stored.required_skills, String::from_str(&env, "rust"));
    assert!(!stored.allowlist_only);
}

#[test]
fn test_submission_meeting_eligibility_succeeds() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    let requirements = EligibilityRequirements {
        min_reputation: 0,
        required_skills: String::from_str(&env, "rust"),
        allowlist_only: false,
    };
    client.set_eligibility_requirements(&task_id, &poster, &requirements);

    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );

    assert_eq!(submission_id, 1);
}

#[test]
#[should_panic(expected = "InsufficientReputation")]
fn test_submission_rejected_for_low_reputation() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    let requirements = EligibilityRequirements {
        min_reputation: 100,
        required_skills: String::from_str(&env, ""),
        allowlist_only: false,
    };
    client.set_eligibility_requirements(&task_id, &poster, &requirements);

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );
}

#[test]
#[should_panic(expected = "MissingRequiredSkill")]
fn test_submission_rejected_for_missing_skill() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    let requirements = EligibilityRequirements {
        min_reputation: 0,
        required_skills: String::from_str(&env, "solidity"),
        allowlist_only: false,
    };
    client.set_eligibility_requirements(&task_id, &poster, &requirements);

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );
}

#[test]
#[should_panic(expected = "NotAllowlisted")]
fn test_submission_rejected_when_not_allowlisted() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    let requirements = EligibilityRequirements {
        min_reputation: 0,
        required_skills: String::from_str(&env, ""),
        allowlist_only: true,
    };
    client.set_eligibility_requirements(&task_id, &poster, &requirements);

    client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://work"),
        &String::from_str(&env, "Work"),
    );
}

#[test]
fn test_eligibility_rules_evaluated_independently() {
    let (env, poster, contributor, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );

    let requirements = EligibilityRequirements {
        min_reputation: 5,
        required_skills: String::from_str(&env, "rust"),
        allowlist_only: false,
    };
    client.set_eligibility_requirements(&task_id, &poster, &requirements);

    assert!(client.is_eligible(&task_id, &contributor));
}

// ============================================================================
// Task reference number tests (#1348)
// ============================================================================

#[test]
fn test_each_task_has_unique_reference() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task1 = client.create_task(
        &poster,
        &String::from_str(&env, "Task 1"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &1,
    );
    let task2 = client.create_task(
        &poster,
        &String::from_str(&env, "Task 2"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &1,
    );

    let ref1 = client.get_task_reference(&task1);
    let ref2 = client.get_task_reference(&task2);
    assert_ne!(ref1, ref2);
}

#[test]
fn test_reference_can_be_queried_by_task_id_and_reference() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &1,
    );

    let reference = client.get_task_reference(&task_id);
    let resolved = client.get_task_by_reference(&reference);
    assert_eq!(resolved, task_id);
}

#[test]
#[should_panic(expected = "DuplicateReference")]
fn test_duplicate_reference_creation_rejected() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &1,
    );

    let reference = client.get_task_reference(&task_id);
    client.register_task_reference(&reference, &task_id);
}

#[test]
fn test_reference_generation_is_deterministic() {
    let (env, poster, _, _, token_client, contract_id) = setup_test();
    let client = TaskBountyContractClient::new(&env, &contract_id);

    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Task"),
        &String::from_str(&env, "Description"),
        &token_client.address,
        &10_000_000,
        &(env.ledger().timestamp() + 86_400),
        &1,
    );

    let first = client.get_task_reference(&task_id);
    let second = client.get_task_reference(&task_id);
    assert_eq!(first, second);
}
