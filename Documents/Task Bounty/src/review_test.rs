#![cfg(test)]
//! Multiple-reviewer approval (#1233).

use super::*;
use soroban_sdk::{testutils::Address as _, token, vec, Address, Env, String};
use types::{SubmissionStatus, TaskStatus};

struct Fx {
    env: Env,
    client: TaskBountyContractClient<'static>,
    token: token::Client<'static>,
    poster: Address,
    contributor: Address,
    reviewers: [Address; 3],
    task_id: u64,
    submission_id: u64,
}

const REWARD: i128 = 100_000_000;

fn setup() -> Fx {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let poster = Address::generate(&env);
    let contributor = Address::generate(&env);
    let token_address = env.register_stellar_asset_contract(admin.clone());
    let token = token::Client::new(&env, &token_address);
    token::StellarAssetClient::new(&env, &token_address).mint(&poster, &10_000_000_000);
    let contract_id = env.register_contract(None, TaskBountyContract);
    let client = TaskBountyContractClient::new(&env, &contract_id);
    client.initialize(&Address::generate(&env), &admin);
    let task_id = client.create_task(
        &poster,
        &String::from_str(&env, "Audit"),
        &String::from_str(&env, "Review the contract"),
        &token_address,
        &REWARD,
        &(env.ledger().timestamp() + 86_400),
        &3,
    );
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "https://example.com/pr/1"),
        &String::from_str(&env, "Done"),
    );
    let reviewers = [Address::generate(&env), Address::generate(&env), Address::generate(&env)];
    Fx { env, client, token, poster, contributor, reviewers, task_id, submission_id }
}

fn configure(fx: &Fx, threshold: u32) {
    let [a, b, c] = fx.reviewers.clone();
    fx.client
        .configure_reviewers(&fx.task_id, &fx.poster, &vec![&fx.env, a, b, c], &threshold);
}

#[test]
fn reward_is_released_only_when_the_threshold_is_reached() {
    let fx = setup();
    configure(&fx, 2);
    let before = fx.token.balance(&fx.contributor);

    let first = fx.client.review_submission(&fx.task_id, &fx.submission_id, &fx.reviewers[0], &true);
    assert_eq!(first, review::ReviewOutcome::Pending);
    assert_eq!(fx.token.balance(&fx.contributor), before, "no payout below threshold");

    let second = fx.client.review_submission(&fx.task_id, &fx.submission_id, &fx.reviewers[1], &true);
    assert_eq!(second, review::ReviewOutcome::Approved);
    assert_eq!(fx.token.balance(&fx.contributor), before + REWARD);
    assert_eq!(fx.client.get_task(&fx.task_id).status, TaskStatus::Completed);
    assert_eq!(fx.client.get_submission(&fx.submission_id).status, SubmissionStatus::Approved);
}

#[test]
fn duplicate_and_unauthorized_reviews_are_rejected() {
    let fx = setup();
    configure(&fx, 2);
    fx.client.review_submission(&fx.task_id, &fx.submission_id, &fx.reviewers[0], &true);
    assert!(fx
        .client
        .try_review_submission(&fx.task_id, &fx.submission_id, &fx.reviewers[0], &true)
        .is_err(), "AlreadyReviewed");
    let outsider = Address::generate(&fx.env);
    assert!(fx
        .client
        .try_review_submission(&fx.task_id, &fx.submission_id, &outsider, &true)
        .is_err(), "NotReviewer");
}

#[test]
fn poster_cannot_bypass_reviewers() {
    let fx = setup();
    configure(&fx, 2);
    assert!(fx
        .client
        .try_approve_submission(&fx.task_id, &fx.submission_id, &fx.poster)
        .is_err(), "ReviewRequired");
}

#[test]
fn submission_is_rejected_once_the_threshold_is_unreachable() {
    let fx = setup();
    configure(&fx, 2);
    assert_eq!(
        fx.client.review_submission(&fx.task_id, &fx.submission_id, &fx.reviewers[0], &false),
        review::ReviewOutcome::Pending
    );
    assert_eq!(
        fx.client.review_submission(&fx.task_id, &fx.submission_id, &fx.reviewers[1], &false),
        review::ReviewOutcome::Rejected
    );
    assert_eq!(fx.client.get_submission(&fx.submission_id).status, SubmissionStatus::Rejected);
}

#[test]
fn reviewer_config_is_validated_and_poster_only() {
    let fx = setup();
    let [a, b, _] = fx.reviewers.clone();
    let list = vec![&fx.env, a.clone(), b.clone()];
    assert!(fx.client.try_configure_reviewers(&fx.task_id, &fx.poster, &list, &0).is_err());
    assert!(fx.client.try_configure_reviewers(&fx.task_id, &fx.poster, &list, &3).is_err());
    let dup = vec![&fx.env, a.clone(), a.clone()];
    assert!(fx.client.try_configure_reviewers(&fx.task_id, &fx.poster, &dup, &1).is_err());
    let stranger = Address::generate(&fx.env);
    assert!(fx.client.try_configure_reviewers(&fx.task_id, &stranger, &list, &1).is_err());
    fx.client.configure_reviewers(&fx.task_id, &fx.poster, &list, &2);
    assert_eq!(fx.client.get_reviewer_config(&fx.task_id).unwrap().threshold, 2);
}

#[test]
fn tasks_without_reviewers_keep_poster_approval() {
    let fx = setup();
    fx.client.approve_submission(&fx.task_id, &fx.submission_id, &fx.poster);
    assert_eq!(fx.client.get_task(&fx.task_id).status, TaskStatus::Completed);
}
