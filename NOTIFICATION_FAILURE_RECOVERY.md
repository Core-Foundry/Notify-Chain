# Notification Failure Recovery

A complete guide to how NotifyChain detects, retries, and monitors failed notifications in the off-chain listener service.

## Table of Contents

1. [Overview](#overview)
2. [Failure Types](#failure-types)
3. [Retry Lifecycle](#retry-lifecycle)
4. [Architecture Diagram](#architecture-diagram)
5. [Configuration Options](#configuration-options)
6. [Monitoring and Logs](#monitoring-and-logs)
7. [Troubleshooting](#troubleshooting)

---

## Overview

The NotifyChain listener service continuously polls the Stellar/Soroban RPC for contract events.
Three distinct failure scenarios each have their own recovery behaviour:

| Failure Type | Effect on Event Processing | Recovery Strategy |
|---|---|---|
| RPC polling error (all contracts fail) | Events cannot be fetched | Linear-delay reconnection up to `MAX_RECONNECT_ATTEMPTS` |
| Discord webhook error | Notification not sent | Event is stored; a failed send is queued for in-memory retry |
| Scheduled notification delivery error | A scheduled delivery remains pending | Database-backed retry scheduler applies policy and backoff |

These paths are intentionally independent: a broken Discord webhook never prevents
events from being indexed, and an RPC failure triggers a full reconnection cycle
before any notification is attempted.

---

## Failure Types

### 1. RPC / Polling Failure

Occurs when `EventSubscriber` cannot reach the Stellar RPC endpoint or when every configured contract address fails to return events in a single poll cycle.

**Detection** — `checkForEvents()` tracks a `failureCount` per poll. If every contract request fails, the method throws:

```
Failed to fetch events for all N configured contract(s)
```

This exception propagates to `poll()`, which then invokes `handleReconnection()`.

**Partial failures** (some contracts succeed, some fail) are logged as warnings but do **not** trigger reconnection — polling continues normally on the next tick.

### 2. Discord Notification Failure

Occurs when `DiscordNotificationService.sendEventNotification()` receives a non-`2xx`
HTTP response or throws a network error.

**Detection** — `sendWebhook()` inspects `response.ok`. On failure it logs the HTTP status and response body, then returns `false`.

`processEvent()` in the subscriber checks this return value. A `false` result is
handed to `NotificationRetryQueue`, while the event remains stored in
`eventRegistry`:

The subscriber logs the failure and passes the event to the retry queue:

```typescript
if (!success && this.retryQueue) {
  logger.warn('Discord notification failed, adding to retry queue', {
    eventId: event.id,
  });
  this.retryQueue.enqueue(event, contractConfig, requestId);
}
```

The event is already stored in `eventRegistry` before the notification is attempted,
so **no event data is lost** when a webhook fails. The retry queue is in-memory and
is not durable across listener restarts.

### 3. Scheduled Notification Delivery Failure

Scheduled notifications use the database-backed `RetryScheduler`. Its due-retry
query claims pending rows with a distributed lock, attempts delivery, and then:

- marks the row completed after a successful delivery;
- writes the next retry timestamp and returns it to `PENDING` when the failure is
  retryable and attempts remain; or
- marks the row failed when the attempt budget is exhausted or the failure is
  classified as permanent.

The scheduler records each attempt in `notification_execution_log` and persists
delivery receipts where the receipt repository is configured.

---

## Retry Lifecycle

### RPC Reconnection

```
poll() catches error
       │
       ▼
handleReconnection()
       │
       ├─ reconnectAttempts >= MAX_RECONNECT_ATTEMPTS?
       │       │
       │       YES → log error, call stop(), exit loop
       │       │
       │      NO
       │       │
       ▼       ▼
  increment reconnectAttempts
       │
       ▼
delay = RECONNECT_DELAY_MS × reconnectAttempts   (linear backoff)
       │
       ▼
  await delay
       │
       ▼
  loop resumes → attempt checkForEvents() again
```

**Backoff schedule** with default settings (`RECONNECT_DELAY_MS=5000`, `MAX_RECONNECT_ATTEMPTS=5`):

| Attempt | Wait Before Retry |
|---------|-------------------|
| 1 | 5 s |
| 2 | 10 s |
| 3 | 15 s |
| 4 | 20 s |
| 5 | 25 s |
| — | Service stops |

After a **successful** poll, `reconnectAttempts` resets to `0` so the backoff counter is fresh for the next outage.

### Discord Retry

`DiscordNotificationService.sendEventNotification()` first performs its own
in-process retry loop with exponential backoff. If the loop exhausts its attempt
budget, `EventSubscriber.processEvent()` adds the event to
`NotificationRetryQueue`. The queue:

1. deduplicates entries by contract address, event ID, event name, and transaction hash;
2. computes an initial exponential-backoff delay;
3. processes due entries at `RETRY_QUEUE_PROCESS_INTERVAL_MS`;
4. evaluates the failure against `RetryPolicy`; and
5. removes the entry after success, permanent failure, or attempt exhaustion.

The queue is process-local. A listener restart clears queued retry items, so
restart recovery does not automatically replay a failed Discord event.

### Scheduled Notification Retry

`RetryScheduler` polls persisted due retries at
`RETRY_SCHEDULER_POLL_INTERVAL_MS`. It claims a bounded batch, prevents concurrent
workers from processing the same row, and applies the shared `RetryPolicy`.

The policy uses `RETRY_BASE_DELAY_MS`, `RETRY_MULTIPLIER`,
`RETRY_MAX_DELAY_MS`, and `RETRY_JITTER` for exponential backoff. By default,
network errors, timeouts, rate limits, server errors, and unknown failures are
retryable. Authentication, not-found, client, and configuration errors are
permanent and fail immediately.

`RETRY_POLICY_MAX_ATTEMPTS` is an optional process-wide attempt ceiling. Setting
it to `1` disables retries. If unset, each notification's own `max_retries`
budget remains authoritative.

---

## Architecture Diagram

The diagram below shows where failures can occur and how they propagate.

```
Stellar RPC
    │
    ▼
EventSubscriber.poll()
    ├─ all contracts fail ──► handleReconnection() ──► stop or retry
    └─ success ──► processEvent()
                       │
                       ├─ eventRegistry.update() ──► Events API
                       │
                       └─ DiscordNotificationService
                              ├─ success ──► Discord channel
                              └─ failure after internal retries
                                   └─ NotificationRetryQueue
                                        └─ process-local retry

Scheduled notification rows
    │
    ▼
RetryScheduler
    ├─ claim due row with distributed lock
    ├─ deliver
    └─ COMPLETED / PENDING + next_retry_at / FAILED
```

**Key invariant**: `eventRegistry` is updated *before* any Discord call. A webhook failure never causes an event to be dropped from the API.

---

## Configuration Options

All values are set via environment variables (see `listener/.env.example`).

| Variable | Default | Description |
|---|---|---|
| `POLL_INTERVAL_MS` | `30000` | Milliseconds between poll cycles when healthy |
| `MAX_RECONNECT_ATTEMPTS` | `5` | Maximum consecutive RPC failures before the service stops |
| `RECONNECT_DELAY_MS` | `5000` | Base delay for the backoff calculation (`delay = RECONNECT_DELAY_MS × attempt`) |
| `STELLAR_RPC_URL` | `https://soroban-testnet.stellar.org:443` | Stellar RPC endpoint |
| `DISCORD_WEBHOOK_URL` | *(unset)* | Full Discord webhook URL; Discord integration is disabled if omitted |
| `DISCORD_WEBHOOK_ID` | *(unset)* | Webhook ID used for log correlation; required alongside `DISCORD_WEBHOOK_URL` |
| `RETRY_QUEUE_PROCESS_INTERVAL_MS` | `5000` | How often the in-memory Discord retry queue runs |
| `RETRY_MAX_RETRIES` | `5` | Maximum in-memory retry attempts |
| `RETRY_SCHEDULER_ENABLED` | `true` | Enables database-backed retry scheduling |
| `RETRY_SCHEDULER_POLL_INTERVAL_MS` | `15000` | How often persisted due retries are checked |
| `RETRY_SCHEDULER_LOCK_TIMEOUT_MS` | `60000` | Distributed-lock lease before a retry is considered stale |
| `RETRY_SCHEDULER_BATCH_SIZE` | `10` | Maximum persisted retries processed per scheduler tick |
| `RETRY_BASE_DELAY_MS` | `5000` | Base exponential-backoff delay in milliseconds |
| `RETRY_MULTIPLIER` | `2` | Exponential-backoff growth factor |
| `RETRY_MAX_DELAY_MS` | `3600000` | Maximum backoff delay in milliseconds |
| `RETRY_JITTER` | `true` | Adds ±25% jitter to retry delays |
| `RETRY_POLICY_MAX_ATTEMPTS` | *(unset)* | Optional hard ceiling on total delivery attempts |
| `RETRY_POLICY_RETRYABLE_FAILURE_TYPES` | *(default transient set)* | Comma-separated failure types eligible for retry |

### Example `.env` for high-availability

```env
POLL_INTERVAL_MS=10000
MAX_RECONNECT_ATTEMPTS=10
RECONNECT_DELAY_MS=3000
STELLAR_RPC_URL=https://soroban-testnet.stellar.org:443
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/<id>/<token>
DISCORD_WEBHOOK_ID=<id>
```

This retries up to 10 times with a shorter base delay (3 s, 6 s, … 30 s) and polls every 10 s when healthy.

### Disabling Discord

If both `DISCORD_WEBHOOK_URL` and `DISCORD_WEBHOOK_ID` are absent, the Discord service is not instantiated and no webhook calls are made. Events are still indexed and served from the Events API.

---

## Monitoring and Logs

The listener uses structured JSON logging (`logger` from `utils/logger.ts`). All log entries include relevant context fields for filtering.

### Key log messages

| Situation | Level | Message |
|---|---|---|
| Successful poll | `info` | `Received events` |
| Discord notification sent | `info` | `Discord notification sent successfully` |
| Discord send queued for retry | `warn` | `Discord notification failed, adding to retry queue` |
| Retry queue item exhausted | `error` | `Notification permanently failed after max retries` |
| Retry scheduler started | `info` | `RetryScheduler started` |
| Persisted retry succeeded | `info` | `Retry succeeded` |
| Persisted retry permanently failed | `error` | `Notification failed permanently, not retried` |
| Partial contract failure | `error` | `Error fetching events for contract` |
| All contracts failed | `error` | `Error polling for events` |
| Reconnection scheduled | `warn` | `Attempting to reconnect` |
| Max retries exceeded | `error` | `Max reconnection attempts exceeded, stopping service` |
| Discord webhook failed | `error` | `Discord webhook failed` |
| Invalid event payload skipped | `warn` | `Skipping invalid event payload` |

### Watching reconnection attempts

```bash
# Stream reconnect warnings live
node dist/index.js 2>&1 | grep -i reconnect

# Count failed attempts in a log file
grep "Attempting to reconnect" listener.log | wc -l
```

### Verifying Discord delivery

```bash
# Check for any webhook errors in the last hour
grep "Discord webhook failed" listener.log | tail -20
```

---

## Troubleshooting

### Service stopped after max reconnection attempts

**Symptom**: Log shows `Max reconnection attempts exceeded, stopping service`. The process exits.

**Causes**:
- Stellar RPC node is unreachable or rate-limiting requests
- `STELLAR_RPC_URL` is wrong or the endpoint changed
- Network issue between the listener host and the RPC node

**Steps**:
1. Verify the RPC endpoint is reachable:
   ```bash
   curl -s https://soroban-testnet.stellar.org:443 | head -c 200
   ```
2. Check `STELLAR_RPC_URL` in your `.env` matches the correct network.
3. Consider increasing `MAX_RECONNECT_ATTEMPTS` or using a fallback RPC URL.
4. Restart the service once the network issue is resolved:
   ```bash
   npm run start
   ```

---

### Discord notifications not arriving

**Symptom**: Events appear in the Events API but no messages appear in Discord.

**Causes**:
- Webhook URL or ID is incorrect
- Webhook was deleted in Discord
- Discord API is rate-limiting or returning non-`2xx` responses

**Steps**:
1. Confirm the environment variables are set:
   ```bash
   echo $DISCORD_WEBHOOK_URL
   echo $DISCORD_WEBHOOK_ID
   ```
2. Send a test message manually:
   ```bash
   curl -H "Content-Type: application/json" \
     -d '{"content": "Test from NotifyChain"}' \
     $DISCORD_WEBHOOK_URL
   ```
3. Search logs for the error details:
   ```bash
   grep "Discord webhook failed" listener.log
   # Output includes: status, statusText, error body, webhookId
   ```
4. If the webhook was deleted, create a new one in Discord, update `.env`, and restart.
5. Check `NotificationRetryQueue` logs for `Notification queued for retry`,
   `Retrying failed notification`, and terminal failure messages. The queue is
   process-local; restart it only to resume new event delivery, not to replay
   previously queued items.

### Scheduled notification remains pending or failed

**Symptom**: A database-backed scheduled notification does not reach `COMPLETED`.

**Steps**:
1. Confirm `RETRY_SCHEDULER_ENABLED=true`.
2. Inspect the row's `status`, `retry_count`, `max_retries`, `next_retry_at`,
   and `last_error`.
3. Check `notification_execution_log` for the latest attempt and error.
4. Verify that `RETRY_POLICY_RETRYABLE_FAILURE_TYPES` includes the failure class.
   Permanent classes such as `auth_error`, `not_found`, `client_error`, and
   `configuration_error` are intentionally not retried by default.
5. If a transient outage caused the failure, re-enable the scheduler and allow
   the next due-retry poll to claim the row. Do not manually alter retry state
   unless the operator has reviewed the row and its execution history.

---

### Events are not being detected

**Symptom**: No `Received events` log lines appear even though contracts are active.

**Causes**:
- `CONTRACT_ADDRESSES` is empty or contains wrong addresses
- `POLL_INTERVAL_MS` is very large
- The cursor has advanced past available ledger history on the RPC node

**Steps**:
1. Confirm contract addresses in `.env`:
   ```bash
   echo $CONTRACT_ADDRESSES
   # Should be valid JSON: [{"address":"C...","events":["*"]}]
   ```
2. Verify the event filter. `"*"` matches all events; named filters (e.g. `["TaskCreated"]`) must match the exact event name from the contract.
3. Check that `POLL_INTERVAL_MS` is not accidentally set to a very high value.
4. If cursor drift is suspected, stop the service, delete any persisted cursor state, and restart so polling begins from `startLedger: 1`.

---

### Partial contract failures on every poll

**Symptom**: Logs show repeated `Error fetching events for contract` for one address but others succeed.

**Cause**: That specific contract address may be invalid, may not exist on the configured network, or may have been removed.

**Steps**:
1. Validate the address against the network using the Stellar CLI:
   ```bash
   stellar contract invoke \
     --id <CONTRACT_ADDRESS> \
     --network testnet \
     -- \
     --help
   ```
2. Remove or correct the address in `CONTRACT_ADDRESSES`.

---

## Related Documentation

- [README.md](README.md) — Project overview and architecture
- [listener/.env.example](listener/.env.example) — Full list of environment variables
- `listener/src/services/event-subscriber.ts` — Polling and reconnection logic
- `listener/src/services/discord-notification.ts` — Discord webhook implementation
- [Documents/Task Bounty/ARCHITECTURE.md](Documents/Task%20Bounty/ARCHITECTURE.md) — Contract architecture
- [Documents/Task Bounty/WORKFLOWS.md](Documents/Task%20Bounty/WORKFLOWS.md) — On-chain event workflows
