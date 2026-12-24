# TaskBounty Contributor Workflow Handbook

This handbook explains how a contributor discovers a TaskBounty task, submits
work, tracks a decision, receives an approved reward, and uses the dispute
workflow when a submission is rejected.

The examples use the current Soroban contract API in this directory. Contract
function names use snake_case. The contract is initialized by an administrator
with a dispute resolver address; contributors do not need to initialize it.

## 1. Before You Start

You need:

- A Stellar account with a funded XLM balance for transaction fees.
- The deployed TaskBounty contract ID.
- The network passphrase and RPC configuration for the target network.
- A Stellar identity whose address is used as the contributor address.
- A durable URL for the work, such as a GitHub repository, an IPFS URI, or an
  Arweave URI.

For testnet, create and fund an identity:

```bash
stellar keys generate contributor --network testnet
stellar keys fund contributor --network testnet
export CONTRACT_ID="<TASKBOUNTY_CONTRACT_ID>"
export CONTRIBUTOR="<CONTRIBUTOR_ADDRESS>"
```

Use a separate identity for the task poster and the dispute resolver when
testing authorization rules.

## 2. Discover Available Tasks

The contract does not provide a search or pagination API. Task IDs are assigned
sequentially, starting at `1`. A client can:

1. Call `get_total_tasks()` to learn the highest assigned task ID.
2. Iterate from `1` through that count.
3. Call `get_task(task_id)` for each candidate.
4. Filter locally by status, deadline, reward, token, and requirements.

For example, inspect the task counter and task `1`:

```bash
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --network testnet \
  -- \
  get_total_tasks

stellar contract invoke \
  --id "$CONTRACT_ID" \
  --network testnet \
  -- \
  get_task \
  --task_id 1
```

The `Task` record contains:

- `id`, `poster`, `title`, and `description`
- `token` and `reward`
- `deadline`, `created_at`, `max_submissions`, and `submission_count`
- `status`

Task status values are:

| Status | Meaning for a contributor |
| --- | --- |
| `Open` | No work has been submitted yet; submissions are accepted. |
| `InProgress` | At least one submission exists; more submissions may be accepted until the limit is reached. |
| `Completed` | A submission was approved and the reward was paid. |
| `Cancelled` | The poster cancelled the task and received a refund. |
| `Disputed` | A dispute is open or resolved but not otherwise finalized. |
| `Escalated` | The dispute resolution deadline passed without resolution. |

An off-chain indexer can also follow contract events. Relevant topics include:

- `task` / `created`
- `task` / `cancel`
- `work` / `submit`
- `sub` / `approved`
- `sub` / `rejected`
- `disp` / `raised`
- `disp` / `resolved`
- `disp` / `escalatd`

Event indexing is useful for discovery, but the contract state remains the
source of truth for status and deadline checks.

### Decide Whether to Participate

Before submitting, verify that:

- `task.status` is `Open` or `InProgress`.
- The ledger timestamp is at or before `task.deadline`.
- `task.submission_count` is less than `task.max_submissions`.
- You have not already submitted to this task.
- The reward token and amount meet your expectations.
- The work URL and description can demonstrate every acceptance criterion.

Use `has_submitted()` before sending a transaction:

```bash
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --network testnet \
  -- \
  has_submitted \
  --task_id 1 \
  --contributor "$CONTRIBUTOR"
```

The contract enforces the same rules. A failed transaction is preferable to a
submission that cannot be accepted.

## 3. Submit Work

Call `submit_work(task_id, contributor, work_url, description)`.

- `task_id`: the task to participate in.
- `contributor`: the address authorizing the submission.
- `work_url`: a durable link to the deliverable.
- `description`: a concise explanation of what was delivered and how it meets
  the task requirements.

The contributor address must sign the transaction. The contract records one
submission per contributor per task.

```bash
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source contributor \
  --network testnet \
  -- \
  submit_work \
  --task_id 1 \
  --contributor "$CONTRIBUTOR" \
  --work_url "https://github.com/example/dex-interface" \
  --description "Implemented the requested responsive DEX interface"
```

The return value is the new submission ID. Save it because it is needed for
later queries and dispute actions.

The contract rejects submissions when:

- The task does not exist.
- The task is not `Open` or `InProgress`.
- The deadline has passed.
- The contributor already submitted to that task.
- The task reached `max_submissions`.
- The contract is paused.

After a successful submission:

1. The submission status is `Pending`.
2. The task status changes from `Open` to `InProgress`.
3. `task.submission_count` increases by one.
4. A `work` / `submit` event is emitted.

Query the submission and task:

```bash
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --network testnet \
  -- \
  get_submission \
  --submission_id 1

stellar contract invoke \
  --id "$CONTRACT_ID" \
  --network testnet \
  -- \
  get_task \
  --task_id 1
```

For a task with multiple submissions, `get_task_submissions(task_id)` returns
the submission IDs in creation order.

### Submission Best Practices

- Link to a stable artifact, not a temporary preview.
- Include the task ID and submission ID in your off-chain records.
- Keep evidence of the work URL and description used in the transaction.
- Do not submit a second entry for the same task; the contract does not allow
  a contributor to replace an existing submission.
- If the task is rejected, use the dispute workflow only when you have a
  specific, evidence-backed reason to challenge the decision.

## 4. Track Approval or Rejection

The task poster reviews submissions and calls one of:

- `approve_submission(task_id, submission_id, poster)`
- `reject_submission(task_id, submission_id, poster, reason)`

The poster address must authorize the transaction. Only a submission with
status `Pending` can be approved or rejected.

Approval:

1. Changes the submission status to `Approved`.
2. Changes the task status to `Completed`.
3. Transfers the full task reward from the contract to the contributor.
4. Emits `sub` / `approved`.

The reward is paid in `task.token`; it is not necessarily XLM. The amount is
the `task.reward` recorded at task creation.

Rejection:

1. Changes the submission status to `Rejected`.
2. Leaves the task available for other submissions when the task is still
   open, has not expired, and has submission capacity.
3. Emits `sub` / `rejected`.

The current contract records the rejection reason in the call but does not
store it in the `Submission` record. Keep the reason from the transaction or
index it from the transaction data.

### Verify the Result

After approval, query the submission and task:

```bash
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --network testnet \
  -- \
  get_submission \
  --submission_id 1

stellar contract invoke \
  --id "$CONTRACT_ID" \
  --network testnet \
  -- \
  get_task \
  --task_id 1
```

Expect:

- `submission.status == Approved`
- `task.status == Completed`
- A `sub` / `approved` event containing the task ID, submission ID,
  contributor, and reward

For a rejection, expect `submission.status == Rejected`. A rejected submission
cannot be re-submitted by the same contributor for the same task. The
contributor may raise a dispute if the submission is still eligible.

## 5. Raise a Dispute

The task poster or the submission contributor can raise a dispute for a
submission whose status is `Pending` or `Rejected`. The raiser must sign the
transaction.

Call:

```bash
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source contributor \
  --network testnet \
  -- \
  raise_dispute \
  --task_id 1 \
  --submission_id 1 \
  --raiser "$CONTRIBUTOR" \
  --reason "The submitted work satisfies every acceptance criterion"
```

The contract:

1. Checks that the task and submission exist and belong together.
2. Checks that the raiser is the task poster or submission contributor.
3. Checks that the submission is `Pending` or `Rejected`.
4. Checks that no active dispute already exists for the task/submission pair.
5. Creates a dispute with a resolution deadline.
6. Changes the task status to `Disputed`.
7. Emits `disp` / `raised`.

The return value is not a dispute ID; `raise_dispute` currently returns no
value. The raised event also omits the dispute ID, and the contract does not
expose a dispute counter or a lookup by task/submission pair. Therefore the
current API does not provide a reliable public way to discover the newly
assigned dispute ID after a transaction. The contract exposes
`get_dispute(dispute_id)` for later lookup only when an external process has
already obtained the ID from transaction data or another trusted source.

The default resolution period is seven days. An administrator can change it
with `set_resolution_period(period)` before a dispute is created.

### Dispute Resolution

Only the dispute resolver configured during `initialize` can call
`resolve_dispute(dispute_id, resolver, ruling)`. The resolver must sign the
transaction.

```bash
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source dispute-resolver \
  --network testnet \
  -- \
  resolve_dispute \
  --dispute_id 1 \
  --resolver "$DISPUTE_RESOLVER" \
  --ruling "The submission meets the stated requirements"
```

Resolution records the ruling in the emitted `disp` / `resolved` event and
marks the dispute as `Resolved`. It does **not** transfer the reward. The task
remains `Disputed`, and a contributor should not assume that a resolution
event means payment has occurred.

If the resolution deadline passes without resolution, anyone can call
`escalate_dispute(dispute_id, escalated_by)` after authenticating as the
caller. Escalation changes the dispute to `Escalated`, changes the task to
`Escalated`, and emits `disp` / `escalatd`.

### Dispute Limitations

- A dispute is tied to one task/submission pair.
- A second active dispute cannot be created for the same pair.
- `raise_dispute` does not return a dispute ID, and its event omits that ID.
- There is no public dispute counter or task/submission-to-dispute lookup.
- The contract does not store a separate resolution outcome such as
  "favor contributor" or "favor poster"; the ruling is present in the event.
- Resolution does not release funds.
- The current contract does not expose a function to clear an active dispute
  after resolution.

Use the dispute resolver's off-chain process and the contract events to decide
the next operational step. Do not rely on a dispute resolution alone to receive
a reward.

## 6. End-to-End Example

The following example is a contributor flow on testnet:

```bash
export CONTRACT_ID="<TASKBOUNTY_CONTRACT_ID>"
export CONTRIBUTOR="<CONTRIBUTOR_ADDRESS>"

# 1. Discover the task counter.
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_total_tasks

# 2. Read task 1.
stellar contract invoke \
  --id "$CONTRACT_ID" --network testnet -- \
  get_task --task_id 1

# 3. Confirm this contributor has not submitted.
stellar contract invoke \
  --id "$CONTRACT_ID" --network testnet -- \
  has_submitted --task_id 1 --contributor "$CONTRIBUTOR"

# 4. Submit work and save the returned submission ID.
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source contributor \
  --network testnet \
  -- \
  submit_work \
  --task_id 1 \
  --contributor "$CONTRIBUTOR" \
  --work_url "ipfs://QmExample..." \
  --description "Completed the requested implementation"

# 5. Read the submission after the poster's decision.
stellar contract invoke \
  --id "$CONTRACT_ID" --network testnet -- \
  get_submission --submission_id 1

# 6. Confirm the task state and reward destination.
stellar contract invoke \
  --id "$CONTRACT_ID" --network testnet -- \
  get_task --task_id 1
```

If the submission is approved:

- Verify `submission.status == Approved`.
- Verify `task.status == Completed`.
- Verify the `sub` / `approved` event contains your contributor address.
- Check your token balance for `task.token` and `task.reward`.

If the submission is rejected:

- Read the rejection reason from the transaction or your poster's
  communication.
- Decide whether to raise a dispute with evidence.
- Do not submit another entry for the same task; the contract allows only one
  submission from each contributor.

## 7. Rust Client Example

The contract can also be called from a Rust/Soroban test or application:

```rust
use soroban_sdk::{Address, Env, String};

// `client` is a generated TaskBountyClient for the deployed contract.
let task_id = 1_u64;
let contributor: Address = contributor_address;

let task = client.get_task(&task_id);
let already_submitted = client.has_submitted(&task_id, &contributor);

if !already_submitted
    && (task.status == TaskStatus::Open || task.status == TaskStatus::InProgress)
    && task.submission_count < task.max_submissions
{
    let submission_id = client.submit_work(
        &task_id,
        &contributor,
        &String::from_str(&env, "ipfs://QmExample..."),
        &String::from_str(&env, "Completed the requested implementation"),
    );

    let submission = client.get_submission(&submission_id);
    assert_eq!(submission.status, SubmissionStatus::Pending);
}
```

The Rust example assumes the application imports `TaskStatus` and
`SubmissionStatus` from the contract types and supplies a valid `Env`,
`contributor_address`, and generated client.

## 8. Troubleshooting

| Symptom | Likely cause | Action |
| --- | --- | --- |
| `TaskNotFound` | The task ID does not exist or the counter has not reached it. | Read `get_total_tasks()` and verify the ID. |
| `InvalidTaskStatus` | The task is completed, cancelled, disputed, or escalated. | Read the current task and choose another task. |
| `TaskExpired` | The current ledger timestamp is after the deadline. | Do not submit; the task is no longer eligible. |
| `AlreadySubmitted` | This contributor already has a submission for the task. | Query `get_task_submissions()` and your submission. |
| `MaxSubmissionsReached` | The task's submission limit is full. | Choose another task. |
| `Unauthorized` | The caller is not the poster, contributor, or configured resolver for that action. | Verify the signing identity and address. |
| `InvalidSubmissionStatus` | The submission is already approved/rejected or has an active dispute. | Query the submission and dispute state. |
| `DisputeAlreadyExists` | An active dispute already exists for the pair. | Retrieve the dispute ID from trusted transaction data or another external process that retained it. |
| No reward after resolution | Resolution only records the ruling and does not transfer funds. | Check the contract's current dispute and payment behavior before relying on the outcome. |

## 9. Contributor Checklist

Before submitting:

- [ ] I read the task title and description.
- [ ] I checked the task status and deadline.
- [ ] I checked submission capacity.
- [ ] I confirmed I have not submitted to this task.
- [ ] I have a durable work URL and evidence-backed description.
- [ ] I understand the reward token and amount.

After submitting:

- [ ] I saved the submission ID.
- [ ] I queried `get_submission()` and saw `Pending`.
- [ ] I retained the transaction hash and work URL.
- [ ] I monitor `sub` / `approved` or `sub` / `rejected`.

After approval:

- [ ] I verified `Approved` and `Completed`.
- [ ] I verified the approved event contains my address.
- [ ] I checked my balance for the task token and reward amount.

After rejection or dispute:

- [ ] I retained the rejection reason and evidence.
- [ ] I verified whether a dispute is allowed.
- [ ] I did not assume resolution alone releases a reward.
