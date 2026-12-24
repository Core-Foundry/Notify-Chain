use crate::types::{
    ApiCredential, ApiCredentialRotation, EventSchemaId, Task, EVENT_SCHEMA_API,
    EVENT_SCHEMA_CONTRACT, EVENT_SCHEMA_DISPUTE, EVENT_SCHEMA_SUBMISSION, EVENT_SCHEMA_TASK,
};
use soroban_sdk::{symbol_short, Address, Env, String};

/// Emit TaskCreated event
///
/// Schema: `task/v1` (see [`EVENT_SCHEMA_TASK`]). The schema identifier is
/// appended as the trailing payload element so legacy consumers that decode
/// only the leading fields remain compatible.
pub fn emit_task_created(env: &Env, task: &Task) {
    env.events().publish(
        (symbol_short!("task"), symbol_short!("created")),
        (
            task.id,
            task.poster.clone(),
            task.title.clone(),
            task.reward,
            task.deadline,
            EventSchemaId::new(EVENT_SCHEMA_TASK),
        ),
    );
}

/// Emit WorkSubmitted event
pub fn emit_work_submitted(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    contributor: &Address,
    work_url: &String,
) {
    env.events().publish(
        (symbol_short!("work"), symbol_short!("submit")),
        (
            task_id,
            submission_id,
            contributor.clone(),
            work_url.clone(),
            EventSchemaId::new(EVENT_SCHEMA_SUBMISSION),
        ),
        ),
    );
}

/// Emit SubmissionAcknowledged event
pub fn emit_submission_acknowledged(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    poster: &Address,
    acknowledged_at: u64,
) {
    env.events().publish(
        (symbol_short!("sub"), symbol_short!("received")),
        (task_id, submission_id, poster.clone(), acknowledged_at),
    );
}

/// Emit SubmissionApproved event
pub fn emit_submission_approved(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    contributor: &Address,
    reward: i128,
) {
    env.events().publish(
        (symbol_short!("sub"), symbol_short!("approved")),
        (
            task_id,
            submission_id,
            contributor.clone(),
            reward,
            EventSchemaId::new(EVENT_SCHEMA_SUBMISSION),
        ),
    );
}

/// Emit SubmissionRejected event
pub fn emit_submission_rejected(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    contributor: &Address,
) {
    env.events().publish(
        (symbol_short!("sub"), symbol_short!("rejected")),
        (
            task_id,
            submission_id,
            contributor.clone(),
            EventSchemaId::new(EVENT_SCHEMA_SUBMISSION),
        ),
    );
}

/// Emit ReviewPeriodSet event: the task creator configured how long they
/// have to review each submission.
pub fn emit_review_period_set(env: &Env, task_id: u64, poster: &Address, period: u64) {
    env.events().publish(
        (symbol_short!("review"), symbol_short!("period")),
        (task_id, poster.clone(), period),
    );
}

/// Emit TaskCancelled event
pub fn emit_task_cancelled(env: &Env, task_id: u64, poster: &Address) {
    env.events().publish(
        (symbol_short!("task"), symbol_short!("cancel")),
        (
            task_id,
            poster.clone(),
            EventSchemaId::new(EVENT_SCHEMA_TASK),
        ),
    );
}

/// Emit CancellationAcknowledged event
pub fn emit_cancellation_acknowledged(env: &Env, task_id: u64, contributor: &Address) {
    env.events().publish(
        (symbol_short!("task"), symbol_short!("ack")),
        (task_id, contributor.clone()),
    );
}

/// Emit EligibilityConfigured event
pub fn emit_eligibility_configured(env: &Env, task_id: u64, eligibility: &String) {
    env.events().publish(
        (symbol_short!("task"), symbol_short!("eligcfg")),
        (task_id, eligibility.clone()),
    );
}

/// Emit ParticipationRejected event
pub fn emit_participation_rejected(
    env: &Env,
    task_id: u64,
    contributor: &Address,
    error_code: u32,
) {
    env.events().publish(
        (symbol_short!("task"), symbol_short!("reject")),
        (task_id, contributor.clone(), error_code),
    );
}

/// Emit TaskReferenceAssigned event
pub fn emit_task_reference_assigned(env: &Env, task_id: u64, reference: &String) {
    env.events().publish(
        (symbol_short!("task"), symbol_short!("ref")),
        (task_id, reference.clone()),
    );
}

/// Emit DisputeRaised event
pub fn emit_dispute_raised(
    env: &Env,
    task_id: u64,
    submission_id: u64,
    raiser: &Address,
    reason: &String,
    resolution_deadline: u64,
) {
    env.events().publish(
        (symbol_short!("disp"), symbol_short!("raised")),
        (
            task_id,
            submission_id,
            raiser.clone(),
            reason.clone(),
            resolution_deadline,
            EventSchemaId::new(EVENT_SCHEMA_DISPUTE),
        ),
    );
}

/// Emit DisputeResolved event
pub fn emit_dispute_resolved(
    env: &Env,
    dispute_id: u64,
    task_id: u64,
    submission_id: u64,
    resolver: &Address,
    ruling: &String,
) {
    env.events().publish(
        (symbol_short!("disp"), symbol_short!("resolved")),
        (
            dispute_id,
            task_id,
            submission_id,
            resolver.clone(),
            ruling.clone(),
            EventSchemaId::new(EVENT_SCHEMA_DISPUTE),
        ),
    );
}

/// Emit DisputeEvidenceRegistered event
pub fn emit_dispute_evidence_registered(
    env: &Env,
    dispute_id: u64,
    submitter: &Address,
    reference: &String,
    submitted_at: u64,
) {
    env.events().publish(
        (symbol_short!("disp"), symbol_short!("evidence")),
        (
            dispute_id,
            submitter.clone(),
            reference.clone(),
            submitted_at,
        ),
    );
}

/// Emit DisputeEscalated event — fired when the resolution deadline expires
/// and an authorized party triggers escalation.
pub fn emit_dispute_escalated(
    env: &Env,
    dispute_id: u64,
    task_id: u64,
    submission_id: u64,
    escalated_by: &Address,
    resolution_deadline: u64,
) {
    env.events().publish(
        (symbol_short!("disp"), symbol_short!("escalatd")),
        (
            dispute_id,
            task_id,
            submission_id,
            escalated_by.clone(),
            resolution_deadline,
            EventSchemaId::new(EVENT_SCHEMA_DISPUTE),
        ),
    );
}

/// Emit ApiKeyRegistered event
pub fn emit_api_key_registered(env: &Env, credential: &ApiCredential) {
    env.events().publish(
        (symbol_short!("api"), symbol_short!("register")),
        (
            credential.organization.clone(),
            credential.id,
            credential.label.clone(),
            credential.fingerprint.clone(),
            EventSchemaId::new(EVENT_SCHEMA_API),
        ),
    );
}

/// Emit ApiKeyRotated event
pub fn emit_api_key_rotated(env: &Env, rotation: &ApiCredentialRotation) {
    env.events().publish(
        (symbol_short!("api"), symbol_short!("rotate")),
        (
            rotation.organization.clone(),
            rotation.old_credential_id,
            rotation.new_credential_id,
            rotation.actor.clone(),
            rotation.reason.clone(),
            EventSchemaId::new(EVENT_SCHEMA_API),
        ),
    );
}

/// Emit ApiKeyRevoked event
pub fn emit_api_key_revoked(env: &Env, organization: &Address, credential_id: u64) {
    env.events().publish(
        (symbol_short!("api"), symbol_short!("revoke")),
        (
            organization.clone(),
            credential_id,
            EventSchemaId::new(EVENT_SCHEMA_API),
        ),
    );
}

/// Emit AdminTransferProposed event
pub fn emit_admin_transfer_proposed(env: &Env, current_admin: &Address, proposed_admin: &Address) {
    env.events().publish(
        (symbol_short!("admin"), symbol_short!("proposed")),
        (
            current_admin.clone(),
            proposed_admin.clone(),
            EventSchemaId::new(EVENT_SCHEMA_CONTRACT),
        ),
    );
}

/// Emit AdminTransferAccepted event
pub fn emit_admin_transfer_accepted(env: &Env, new_admin: &Address) {
    env.events().publish(
        (symbol_short!("admin"), symbol_short!("accepted")),
        (
            new_admin.clone(),
            EventSchemaId::new(EVENT_SCHEMA_CONTRACT),
        ),
    );
}

/// Emit AdminTransferCancelled event
pub fn emit_admin_transfer_cancelled(env: &Env, admin: &Address) {
    env.events().publish(
        (symbol_short!("admin"), symbol_short!("cancel")),
        (
            admin.clone(),
            EventSchemaId::new(EVENT_SCHEMA_CONTRACT),
        ),
    );
}
