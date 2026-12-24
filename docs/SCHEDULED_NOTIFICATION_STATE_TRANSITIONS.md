# Scheduled Notification State Transitions

This document describes the state machines used by the off-chain scheduler and
the on-chain notification record. They are related, but not identical:

- The listener stores durable delivery state in SQLite
  `scheduled_notifications` rows.
- The Soroban contract stores active notification state in
  `ScheduledNotification`.
- Scheduling or cancelling a listener row does not by itself create or mutate
  a Soroban `ScheduledNotification`.

Source: `listener/src/types/scheduled-notification.ts`,
`listener/src/services/schedule-state-machine.ts`,
`listener/src/services/scheduled-notification-repository.ts`, and
`listener/src/services/notification-scheduler.ts`.

## Off-chain delivery states

| State | Meaning | Row remains eligible? |
| --- | --- | --- |
| `PENDING` | Created and waiting, or released for retry/delivery. | Yes |
| `PROCESSING` | Atomically claimed by a scheduler instance. `processor_id` and `lock_expires_at` identify the claim. | No; no second worker may claim it normally |
| `COMPLETED` | A provider returned successful delivery or acknowledgement. | No |
| `FAILED` | A legacy/explicit terminal failure state recognized by the enum and state machine. Normal exhaustion in the repository currently uses `DEAD_LETTERED`. | No |
| `DEAD_LETTERED` | Retries were exhausted or a stale lock timeout exhausted the retry budget. The row is copied to `dead_letter_queue`. | No; may be requeued by an operator |
| `CANCELLED` | An operator cancelled the schedule while it was pending. | No |
| `EXPIRED` | A schedule deadline elapsed, or the missed-schedule recovery policy expired it. | No |
| `AWAITING_INTERVENTION` | A missed schedule is held for an operator. At the API model level this is derived from `recovery_state`; the underlying SQLite row remains `PENDING`. | No until resolved |

`FAILED` exists in `NotificationStatus` and is allowed by the generic state
machine. It is not the status normally written by the current retry
implementations: exhausted delivery attempts are written as `DEAD_LETTERED`
with a corresponding `dead_letter_queue` entry. Some test fixtures and legacy
queries also recognize `FAILED`; preserve compatibility when consuming stats or
old rows.

## State transition diagram

```mermaid
stateDiagram-v2
    [*] --> PENDING: schedule created

    PENDING --> PROCESSING: due row claimed atomically
    PENDING --> CANCELLED: cancelSchedule
    PENDING --> EXPIRED: expiresAt elapsed or EXPIRE recovery
    PENDING --> AWAITING_INTERVENTION: overdue REQUIRE_INTERVENTION recovery

    PROCESSING --> PENDING: retry remains or stale claim recovers
    PROCESSING --> COMPLETED: provider success
    PROCESSING --> FAILED: legacy/explicit failure
    PROCESSING --> DEAD_LETTERED: retry budget exhausted
    PROCESSING --> EXPIRED: schedule deadline elapsed

    FAILED --> PENDING: operator requeues legacy FAILED row
    DEAD_LETTERED --> PENDING: operator requeues DLQ entry
    AWAITING_INTERVENTION --> PENDING: resolve EXECUTE
    AWAITING_INTERVENTION --> EXPIRED: resolve EXPIRE

    COMPLETED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
```

Archival is not a state in `NotificationStatus`. The archive worker copies
terminal rows with `COMPLETED`, `FAILED`, `CANCELLED`, or `EXPIRED` into
`notification_archive`, then deletes the active row after the configured archive
processing delay. `DEAD_LETTERED` is excluded from the ordinary archive status
filter and must be treated separately through the dead-letter queue.

## Permitted transitions

The repository-level state machine in `schedule-state-machine.ts` defines these
allowed transitions:

| From | Valid destinations |
| --- | --- |
| `PENDING` | `PROCESSING`, `CANCELLED`, `EXPIRED`, `AWAITING_INTERVENTION` |
| `PROCESSING` | `PENDING`, `COMPLETED`, `FAILED`, `DEAD_LETTERED`, `EXPIRED` |
| `COMPLETED` | None |
| `FAILED` | `PENDING` |
| `DEAD_LETTERED` | `PENDING` |
| `CANCELLED` | None |
| `EXPIRED` | None |
| `AWAITING_INTERVENTION` | `PENDING`, `EXPIRED` |

Invalid transitions throw `Invalid schedule status transition: <from> -> <to>`
from `assertScheduleTransition`.

The following operations are rejected:

- Cancelling `PROCESSING`, `COMPLETED`, `FAILED`, `DEAD_LETTERED`, or `EXPIRED`.
- Modifying any row except `PENDING`. An awaiting-intervention row is displayed
  as `AWAITING_INTERVENTION` and is also not modifiable.
- Moving `COMPLETED`, `CANCELLED`, or `EXPIRED` back to `PENDING`.
- Moving `COMPLETED`, `CANCELLED`, or `EXPIRED` to any state through ordinary
  scheduling operations.

## Creation and claim

1. `scheduleNotification()` or `ScheduledNotificationRepository.create()` inserts
   a row with status `PENDING`, retry count `0`, and
   `next_retry_at = NULL`.
2. The main scheduler polls at `SCHEDULER_POLL_INTERVAL_MS` and atomically
   changes due rows from `PENDING` to `PROCESSING`.
3. The claim sets `processor_id`, `lock_expires_at`, and
   `processing_started_at`. `batchSize` is capped at 100 rows.
4. Claim selection is fair across schedule groups and prioritizes rows by
   priority, then scheduled time, then id.
5. A claim lease is renewed while delivery is active. A processor that loses
   the claim does not renew or overwrite it.

Before delivery, the scheduler can stop processing a row for:

- an elapsed `expiresAt`;
- an overdue schedule according to `SCHEDULE_RECOVERY_POLICY` /
  `SCHEDULER_MISSED_POLICY`;
- a configured delivery window or quiet-hours deferral;
- payload-integrity verification failure;
- shutdown or claim loss;
- provider, network, configuration, or validation failure.

## Successful delivery

A provider success changes `PROCESSING` to `COMPLETED`, clears the processor
lock, sets `processing_completed_at`, and writes an execution-log row with
`status = SUCCESS`.

Recurring schedules are handled specially. On a successful occurrence, the
repository calculates the next run:

- if another occurrence is due, the row returns to `PENDING` and
  `retry_count` is reset;
- if the recurrence is exhausted, the row becomes `COMPLETED`;
- cancellation between occurrences is allowed while the row is `PENDING`,
  before the next run is claimed.

## Failure and retry behavior

When a delivery fails:

1. The scheduler records a delivery receipt and execution-log attempt.
2. If the retry budget remains, the row returns to `PENDING`, increments
   `retry_count`, and sets `next_retry_at`.
3. `RetryScheduler` claims due pending rows and re-executes delivery.
4. Transient failures use exponential backoff, multiplied by the configured
   multiplier and optionally jittered. The default base is 5 seconds and the
   maximum delay is 1 hour.
5. Permanent failures or exhausted retries move the row to `DEAD_LETTERED`
   and insert/update its `dead_letter_queue` entry.

Current retry inputs include `RETRY_POLICY_MAX_ATTEMPTS`,
`RETRY_POLICY_RETRYABLE_FAILURE_TYPES`, `RETRY_BASE_DELAY_MS`,
`RETRY_MULTIPLIER`, `RETRY_MAX_DELAY_MS`, `RETRY_JITTER`,
`RETRY_SCHEDULER_POLL_INTERVAL_MS`, and `RETRY_SCHEDULER_LOCK_TIMEOUT_MS`.

The result of a stale processing lock is a crash recovery, not an immediate
provider result. `recoverStaleLocks()` increments `retry_count` and either:

- returns the row to `PENDING` for another attempt, or
- moves it to `DEAD_LETTERED` when the retry budget is exhausted.

The original and retried jobs should be deduplicated where the provider supports
it. Scheduler locking prevents ordinary duplicate claims, but provider-side or
external duplicate delivery cannot be inferred from a status alone.

## Cancellation behavior

Cancelling through `NotificationAPI.cancelSchedule()` or
`ScheduledNotificationRepository.cancel()`:

- is allowed only for a `PENDING` row with no active recovery hold;
- stores an optional reason in `error_details.cancellationReason`;
- is idempotent: cancelling an already-cancelled row reports
  `already_cancelled`;
- races safely: a row that becomes processing or terminal before the atomic
  update returns `already_final` or a race-specific final status.

Cancellation does not stop a provider call that has already crossed from
`PENDING` to `PROCESSING`. Cancellation is claimed as a status transition only
before processing; `markAsCompleted()` is status-guarded so it cannot overwrite
an existing `CANCELLED` row.

The HTTP/API operation should be distinguished from on-chain Soroban
cancellation:

- an off-chain listener cancellation changes SQLite state;
- `cancel_notification` on the Soroban contract requires authentication,
  rejects paused/expired/revoked notifications, and removes the on-chain active
  entry while emitting `ScheduledNotificationCancelled`;
- neither operation automatically invokes the other.

## Missed schedule recovery

At startup, `SCHEDULE_RECOVERY_POLICY` determines what to do with overdue
pending schedules:

| Policy | Behavior |
| --- | --- |
| `EXECUTE` | Keep rows pending and catch up when polled. This is the default. |
| `EXPIRE` | Set overdue pending rows to `EXPIRED`. |
| `REQUIRE_INTERVENTION` | Set `recovery_state = AWAITING_INTERVENTION`; the API model reports `AWAITING_INTERVENTION`. |

Once a row is held for intervention:

- `EXECUTE` clears the hold and returns the row to normal `PENDING`;
- `EXPIRE` changes it to `EXPIRED`;
- the row cannot be modified while held.

The separate `SCHEDULER_MISSED_POLICY` controls a row that is claimed after its
deadline during normal polling:

- `execute` — deliver as catch-up;
- `expire` — transition to `EXPIRED`;
- `intervene` — hold for operator intervention.

## Expiration

`expiresAt` is a schedule-level deadline. If it is reached before or during
delivery:

- the notification becomes `EXPIRED`;
- an execution log entry with `FAILED` status records
  `Notification expired before delivery`;
- no provider delivery is attempted;
- the archive service may retain the terminal row in `notification_archive`.

This off-chain deadline is independent of the Soroban contract's
`ScheduledNotification.expires_at`. Soroban expiration also rejects operations
at or after the ledger timestamp, and the contract archives/removes active
records through `cleanup_expired_records`.

## Requeue and archival

An operator can requeue a dead-letter entry through
`retryDeadLetterNotification()`. This changes the associated schedule to
`PENDING`, clears `next_retry_at`, and resets `retry_count` to `0`. The current
implementation retains or updates the DLQ entry rather than guaranteeing its
removal.

The archive and cleanup workers then remove aged active records according to
their separate retention configuration. A terminal state is a lifecycle result,
not a guarantee that the row is still present in `scheduled_notifications`.

## Quick state checklist

Use this table when debugging a schedule:

| Observation | Interpretation |
| --- | --- |
| `PENDING`, future `executeAt` | Waiting for a scheduler poll |
| `PENDING`, due `executeAt`, `next_retry_at` future | Waiting for retry backoff |
| `PENDING`, `recovery_state = AWAITING_INTERVENTION` | Held for operator resolution |
| `PROCESSING`, live lease | Delivery or provider call is in progress |
| `PROCESSING`, expired lease | Crash recovery will retry or dead-letter it |
| `COMPLETED` | Provider success recorded |
| `DEAD_LETTERED` | Retry budget exhausted; inspect `dead_letter_queue` |
| `CANCELLED` | Operator cancellation won before processing |
| `EXPIRED` | Schedule deadline or recovery policy ended delivery |

Related: [Notification Lifecycle](../NOTIFICATION_LIFECYCLE.md),
[Notification Failure Recovery](../NOTIFICATION_FAILURE_RECOVERY.md),
[Notification Expiration Guide](../NOTIFICATION_EXPIRATION_GUIDE.md), and
[Database Schema](DATABASE_SCHEMA.md).
