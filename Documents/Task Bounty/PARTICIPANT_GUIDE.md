# TaskBounty Participant Guide

This guide is for contributors (participants) who want to discover tasks, submit work, and follow a submission through review on TaskBounty.

For contract deployment and local development, see [README.md](README.md). For scenario diagrams, see [WORKFLOWS.md](WORKFLOWS.md).

## Contributor lifecycle

A typical participant moves through these stages:

1. **Discover** an open task that matches your skills and reward expectations.
2. **Evaluate** the task details (reward, deadline, max submissions, token, description).
3. **Participate** by preparing work that meets the acceptance criteria.
4. **Submit** your work on-chain with a verifiable work URL and description.
5. **Track review** as the poster approves, rejects, or disputes the submission.
6. **Resolve outcome**: receive payout on approval, revise and resubmit after rejection (if the task is still open), or participate in dispute resolution if needed.

```
Discover task -> Check eligibility/details -> Build work -> submit_work()
     -> Pending review -> Approved (payout) / Rejected (revise) / Disputed
```

## 1. Discover tasks

TaskBounty tasks are stored on-chain. Participants can discover work by enumerating tasks and filtering for open opportunities.

### Relevant contract operations

| Operation | Purpose |
|---|---|
| `get_total_tasks()` | Returns the total number of tasks created. Use this to bound enumeration. |
| `get_task(task_id)` | Returns full task details for a specific task ID. |
| `get_task_submissions(task_id)` | Returns submission IDs associated with a task. Useful to gauge competition/activity. |
| `has_submitted(task_id, contributor)` | Checks whether your address has already submitted to a task. |

### What to check before participating

- **Status**: only `Open` (or the contract's active status) tasks accept new work.
- **Deadline**: confirm `deadline` has not passed.
- **Max submissions**: if `max_submissions` has been reached, the task cannot accept more entries.
- **Reward/token**: confirm the escrowed reward and token address.
- **Work requirements**: read `title` and `description` carefully; ask the poster for clarification off-chain if needed.

### Discovery example (conceptual)

```rust
// Pseudocode / client-side flow
let total = client.get_total_tasks();
for task_id in 1..=total {
    let task = client.get_task(&task_id);
    if task.status == TaskStatus::Open && task.deadline > now {
        // Display task to contributor
    }
}
```

## 2. Participate and prepare your submission

Before calling the contract:

- Confirm you can meet the task description and deadline.
- Prepare a public, durable work artifact (for example a GitHub PR/repo, IPFS/Arweave link, or demo URL).
- Write a clear submission description explaining what was delivered and how to verify it.
- Make sure you are using the same wallet address you intend to receive payment on.

## 3. Submit work

Submissions are recorded on-chain via `submit_work`.

### Contract operation

```rust
pub fn submit_work(
    env: Env,
    task_id: u64,
    contributor: Address,
    work_url: String,
    description: String,
) -> u64
```

Parameters:
- `task_id`: the task you are submitting to.
- `contributor`: your wallet address (must authorize the transaction).
- `work_url`: link to the delivered work (repo, PR, IPFS hash/URL, deployment).
- `description`: short explanation of what you delivered and any verification notes.

Returns:
- `submission_id` (`u64`) for tracking the submission.

### Submission example

```rust
let submission_id = client.submit_work(
    &task_id,
    &contributor,
    &String::from_str(&env, "https://github.com/example-org/example-repo/pull/42"),
    &String::from_str(
        &env,
        "Implemented the requested dashboard export filter, added tests, and updated docs."
    ),
);

assert!(submission_id > 0);
```

### After submitting

- Record the `submission_id`.
- Monitor status with `get_submission(submission_id)`.
- Check task-level view with `get_task_submissions(task_id)`.

## 4. Review and outcomes

The task poster reviews submissions. As a participant, you should understand the possible outcomes.

### Relevant contract operations

| Operation | Actor | Effect |
|---|---|---|
| `approve_submission(task_id, submission_id, poster)` | Poster | Marks the winning submission approved and triggers payout to the contributor. |
| `reject_submission(task_id, submission_id, poster, reason)` | Poster | Rejects the submission with a reason; contributor may submit again if task rules allow. |
| `raise_dispute(task_id, submission_id, caller, reason)` | Poster or contributor | Opens a dispute for resolver review (when the submission is eligible). |
| `resolve_dispute(task_id, submission_id, resolver, winner)` | Dispute resolver | Resolves the dispute and directs payout according to contract rules. |
| `get_submission(submission_id)` | Anyone | Reads submission status, work URL, description, and contributor. |

### Review lifecycle

| Status | Meaning | What you should do |
|---|---|---|
| Pending | Submitted and awaiting poster review. | Wait for review; be available for clarifications. |
| Approved | Poster accepted the work. | Confirm payout receipt. |
| Rejected | Poster did not accept the work. | Read rejection reason, fix issues, resubmit if allowed. |
| Disputed | Submission is under dispute resolution. | Provide evidence/work links to the resolver process. |

### Rejection/resubmission example

```rust
// Poster rejects with a reason
client.reject_submission(
    &task_id,
    &submission_id,
    &poster,
    &String::from_str(&env, "Missing tests for the export filter edge cases"),
);

// Contributor submits an improved revision (new submission)
let new_submission_id = client.submit_work(
    &task_id,
    &contributor,
    &String::from_str(&env, "https://github.com/example-org/example-repo/pull/42"),
    &String::from_str(&env, "Added edge-case tests and fixed empty-range handling."),
);
```

## Common participant questions

### How do I know if a task is still open?
Fetch it with `get_task(task_id)` and check its status and `deadline`. Also confirm the number of existing submissions from `get_task_submissions(task_id)` is below `max_submissions`.

### Can I submit more than once?
A contributor can only have one active/pending submission at a time for a task (`has_submitted` helps check this). If your submission is rejected and the task is still open, you may submit a new revision.

### What should I put in `work_url`?
Use a stable, reviewer-accessible link to the work product (GitHub PR, commit, repository, IPFS CID/URL, or deployed demo). Avoid links that can disappear or change without notice.

### What happens after approval?
The contract releases the escrowed reward to the contributor address on the approved submission. No separate manual payout step is required when approval succeeds.

### What if the poster is unresponsive or disagrees?
If the task/submission is eligible, a dispute can be raised with `raise_dispute`. The configured dispute resolver decides the outcome via `resolve_dispute`.

### How do I avoid losing a submission on a technicality?
- Submit before the deadline.
- Verify the task ID and your contributor address.
- Ensure the work URL is accessible.
- Include a description that maps deliverables to the task requirements.
- Keep evidence of the delivered work (commit hash, archive, or IPFS pin).

## Related references

- [README.md](README.md) - contract overview and usage
- [WORKFLOWS.md](WORKFLOWS.md) - end-to-end workflow diagrams
- [API.md](API.md) - API reference
- [EXPIRY_AND_REFUND.md](EXPIRY_AND_REFUND.md) - deadline/expiry behavior
