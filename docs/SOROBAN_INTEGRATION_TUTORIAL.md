# Tutorial: Integrating a Soroban Contract with NotifyChain

> **Audience**: Developers who have a Soroban contract and want NotifyChain to
> turn its events into notifications.
>
> **Status**: Part 1 — contract registration. The other stages are outlined
> below and will be filled in by follow-up changes.
>
> For the concepts behind each stage, see
> [EVENT_TO_NOTIFICATION_QUICKSTART.md](../EVENT_TO_NOTIFICATION_QUICKSTART.md).

## The four stages

| Stage | What you do | Status |
|-------|-------------|--------|
| 1. Deploy | Build and deploy a contract that emits events | Planned |
| 2. Register | Tell the listener which contract and events to watch | **This guide** |
| 3. Monitor | Watch the listener pick up and process events | Planned |
| 4. Deliver | Route processed events to a notification channel | Planned |

Each stage ends with the output you should expect, so you can tell whether a
step worked before moving on.

## Prerequisites

- A deployed contract ID (56 characters, starting with `C`). Stage 1 will
  cover deployment; until then, any contract you have deployed to testnet works.
- Node.js 22 or 24 (see `engines` in `listener/package.json`).
- A copy of this repository.

---

## Stage 2: Register your contract with the listener

### 2.1 What registration means

There is no on-chain registration call. The listener watches every contract
listed in the `CONTRACT_ADDRESSES` environment variable. On each poll it calls
Soroban RPC `getEvents` with a filter for that contract ID, then keeps only
the events whose names you allowed.

- RPC endpoint: `STELLAR_RPC_URL` (default `https://soroban-testnet.stellar.org:443`)
- Poll interval: `POLL_INTERVAL_MS` (default `30000`, i.e. 30 seconds)

### 2.2 Add your contract

Create the listener's environment file from the template:

```bash
cd listener
cp .env.example .env
```

Then set `CONTRACT_ADDRESSES` to a JSON array with one entry per contract:

```bash
CONTRACT_ADDRESSES=[{"address":"<YOUR_CONTRACT_ID>","events":["*"]}]
```

| Field | Required | Meaning |
|-------|----------|---------|
| `address` | Yes | Contract ID: exactly 56 characters, starting with `C`. |
| `events` | Yes | Event names to process. `["*"]` processes every event. |
| `userId` | No | User whose notification preferences gate this contract's notifications. |
| `retentionDays` | No | How long to keep this contract's events, in days (positive integer). |
| `retentionPeriodMs` | No | Same, in milliseconds. Takes precedence over `retentionDays`. |

Start with `["*"]` while you integrate, then narrow it down once you have seen
the event names your contract actually emits (see 2.3).

### 2.3 Choose event names

The listener names an event after **its first topic that is a Symbol or a
String** (`getEventName` in `listener/src/utils/event-utils.ts`). An event is
kept when that name is in `events`, or when `events` contains `"*"`.

This means the name depends on how your contract publishes the event:

| How the contract emits | Topics | Name to put in `events` |
|------------------------|--------|-------------------------|
| `env.events().publish((symbol_short!("task"), symbol_short!("created")), data)` | `task`, `created` | `task` |
| A `#[contractevent]` struct such as `SubscriptionCancelled` | `subscription_cancelled`, … | `subscription_cancelled` |

Names from the contracts in this repository:

| Contract | Events | Names to use |
|----------|--------|--------------|
| TaskBounty (`Documents/Task Bounty/`) | task created / cancelled | `task` |
| | work submitted | `work` |
| | submission approved / rejected | `sub` |
| | dispute raised / resolved / escalated | `disp` |
| | API key registered / rotated / revoked | `api` |
| | admin transfer proposed / accepted / cancelled | `admin` |
| AutoShare (`contract/contracts/hello-world/`) | `#[contractevent]` structs | snake_case struct name, e.g. `autoshare_created`, `subscription_cancelled` |

> **Watch out:** the example in `listener/.env.example`,
> `["TaskCreated","WorkSubmitted"]`, does not match what TaskBounty emits.
> Its first topics are `task` and `work`, so that filter drops every event. Use
> `["task","work"]` instead.
>
> Because only the first matching topic counts, a filter cannot tell
> `("sub", "approved")` from `("sub", "rejected")`. To handle them
> differently, allow `sub` and branch on the second topic further down the
> pipeline.

### 2.4 Check the registration

Start the listener:

```bash
cd listener
npm install
npm run dev
```

**Expected output when registration is valid.** The listener starts and logs
these messages, among others:

```text
Initializing database
Starting event subscriber service
Poll cycle complete        (repeats every POLL_INTERVAL_MS)
```

Once your contract emits an event that passes the filter, you also see:

```text
Received events   { contractAddress: "<YOUR_CONTRACT_ID>", count: 1, processed: 1 }
```

`count` is how many events RPC returned for the contract; `processed` is how
many passed the filter. If `count` is above 0 but `processed` stays at 0, your
`events` names do not match. Go back to 2.3, or switch to `["*"]` to see
everything.

The layout of each line depends on `LOG_FORMAT`: `pretty` by default, `json`
when `NODE_ENV=production`. The message text is the same in both.

**Expected output when registration is invalid.** The listener refuses to
start and tells you what is wrong. These are the messages for the most common
mistakes:

| Mistake | Message |
|---------|---------|
| `CONTRACT_ADDRESSES` not set | `Missing required environment variable(s): CONTRACT_ADDRESSES. Copy .env.example to .env and set them before starting the listener.` |
| Set to `[]` | `CONTRACT_ADDRESSES is empty. The listener requires at least one contract to monitor. Add contract configurations or the service will not process any events.` |
| Entry is not an object | `CONTRACT_ADDRESSES[0] must be an object with address and events.` |
| `address` missing | `CONTRACT_ADDRESSES[0].address must be a non-empty string.` |
| `events` not an array of strings | `CONTRACT_ADDRESSES[0].events must be an array of string event names.` |

The address format is checked next, and every problem is reported at once.
For example, with `"address":"GABC123"`:

```text
Configuration validation failed with 2 error(s):
  1. CONTRACT_ADDRESSES[0].address must be exactly 56 characters (received: 7 characters).
  2. CONTRACT_ADDRESSES[0].address must start with 'C' for Stellar contracts (received: "G").
```

(If other settings are also invalid, they are listed in the same message and
the numbering changes.)

An empty `events` array (`"events":[]`) also fails at this step, with
`CONTRACT_ADDRESSES[0].events must be a non-empty array of event names.`

---

## Coming next

- **Stage 1 — Deploy**: build a minimal contract that emits an event, deploy it
  to testnet, and get its contract ID.
- **Stage 3 — Monitor**: trigger the event and follow it through the listener's
  processing, deduplication and storage.
- **Stage 4 — Deliver**: route the processed event to a notification channel
  and check that it arrives.
