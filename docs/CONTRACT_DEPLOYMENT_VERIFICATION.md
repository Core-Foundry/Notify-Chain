# Contract Deployment Verification Guide

Issue: #1266

> **Audience**: developers and operators deploying or auditing NotifyChain Soroban
> contracts on Stellar Testnet or Mainnet. This guide focuses exclusively on
> *verification* — confirming that a deployed contract address corresponds to the
> expected binary, configuration, and version. For the deployment steps
> themselves, see [DEPLOYMENT_PLAYBOOK.md](../DEPLOYMENT_PLAYBOOK.md).

---

## Table of Contents

1. [Overview](#1-overview)
2. [Prerequisites](#2-prerequisites)
3. [Pre-deployment: verify the WASM binary](#3-pre-deployment-verify-the-wasm-binary)
4. [Post-deployment: verify contract state](#4-post-deployment-verify-contract-state)
   - [4.1 Check contract version](#41-check-contract-version)
   - [4.2 Check admin initialization](#42-check-admin-initialization)
   - [4.3 Check pause status](#43-check-pause-status)
   - [4.4 Check network binding](#44-check-network-binding)
   - [4.5 Check schema and storage versions](#45-check-schema-and-storage-versions)
   - [4.6 Full state snapshot](#46-full-state-snapshot)
5. [Network-specific procedures](#5-network-specific-procedures)
   - [5.1 Testnet](#51-testnet)
   - [5.2 Mainnet](#52-mainnet)
6. [Verifying the deployment manifest](#6-verifying-the-deployment-manifest)
7. [Verifying off-chain listener alignment](#7-verifying-off-chain-listener-alignment)
8. [Deployment readiness checklist](#8-deployment-readiness-checklist)
9. [Common verification failures and fixes](#9-common-verification-failures-and-fixes)
10. [Reference: view functions and expected values](#10-reference-view-functions-and-expected-values)

---

## 1. Overview

A NotifyChain deployment is fully verified when you can confirm three things:

1. **Binary integrity** — the uploaded WASM matches what was built from the
   committed source (SHA-256 of the local binary matches the deployment
   manifest).
2. **Contract state** — the on-chain contract returns the expected values from
   its view functions: correct version, initialized admin, correct network
   binding, not paused.
3. **Off-chain alignment** — the listener and dashboard environment variables
   point to the same contract ID and network passphrase.

This guide covers all three. Each section can be run independently if you are
auditing an already-deployed contract rather than performing a fresh deployment.

---

## 2. Prerequisites

Install and configure the Stellar CLI before running any commands below:

```bash
# Install Stellar CLI
cargo install --locked stellar-cli --features opt

# Verify version (should be >= 21.x)
stellar --version

# Register the testnet profile (once per machine)
stellar network add \
  --rpc-url "https://soroban-testnet.stellar.org" \
  --network-passphrase "Test SDF Network ; September 2015" \
  testnet

# Register the mainnet profile (once per machine)
stellar network add \
  --rpc-url "https://soroban-rpc.stellar.org" \
  --network-passphrase "Public Global Stellar Network ; September 2015" \
  mainnet
```

Export the contract address you want to verify:

```bash
export CONTRACT_ID=<your-56-character-C-address>
# Example: export CONTRACT_ID=CDFGTX4...
```

The commands throughout this guide use `--network testnet`. Replace with
`--network mainnet` where indicated in [Section 5](#5-network-specific-procedures).

You do not need a funded identity for read-only verification calls. Any valid
key name works as the `--source` argument:

```bash
# Generate a read-only identity if you don't have one
stellar keys generate verifier --network testnet
```

---

## 3. Pre-deployment: verify the WASM binary

Run these checks **before** calling `make deploy-testnet` or
`make deploy-mainnet`. They confirm the local binary is correct and that you
know its hash.

### 3.1 Confirm the build artifact exists

```bash
cd contract/contracts/hello-world

# The primary release target
ls -lh target/wasm32v1-none/release/hello_world.wasm

# Legacy target may also be present
ls -lh target/wasm32-unknown-unknown/release/hello_world.wasm 2>/dev/null || true
```

If the file is absent, build first:

```bash
stellar contract build
```

### 3.2 Record the SHA-256 of the binary

```bash
sha256sum target/wasm32v1-none/release/hello_world.wasm
```

Write this hash down. You will compare it against the deployment manifest after
the deploy completes (see [Section 6](#6-verifying-the-deployment-manifest)).

For reproducible builds across machines, see
[docs/CONTRACT_BUILD_REPRODUCIBILITY.md](CONTRACT_BUILD_REPRODUCIBILITY.md).

### 3.3 Inspect the WASM interface

Confirm the expected public functions are present before deploying:

```bash
stellar contract inspect \
  --wasm target/wasm32v1-none/release/hello_world.wasm
```

The output should include these entry points at minimum:

```
version
initialize_admin
initialize_with_network
get_admin
get_paused_status
get_network_id
get_schema_version
get_event_schema_version
get_storage_version
get_state_snapshot
```

If any of these are missing, the binary is from a different build or was
corrupted.

---

## 4. Post-deployment: verify contract state

Run these checks after the contract has been deployed and initialized. The
commands query on-chain state without writing anything.

### 4.1 Check contract version

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source verifier \
  --network testnet \
  -- \
  version
```

**Expected output:** `1`

The `VERSION` constant is defined in `contract/contracts/hello-world/src/lib.rs`
and must equal `1` for the current release. Any other value means you are
pointing at a different contract binary than expected.

### 4.2 Check admin initialization

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source verifier \
  --network testnet \
  -- \
  get_admin
```

**Expected output:** The Stellar public key (`G…`) of the account that called
`initialize_admin`.

If this call fails with error code `3` (`NotFound`), the contract has not been
initialized. Run `initialize_admin` before proceeding:

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source deployer \
  --network testnet \
  -- \
  initialize_admin \
  --admin <ADMIN_G_ADDRESS>
```

`initialize_admin` can only be called once. A second call returns error
code `47` (`AlreadyInitialized`).

### 4.3 Check pause status

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source verifier \
  --network testnet \
  -- \
  get_paused_status
```

**Expected output:** `false`

A freshly deployed contract is not paused. If this returns `true`, all
mutating operations will fail with error code `11` (`ContractPaused`). To
unpause (admin-only):

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source admin-identity \
  --network testnet \
  -- \
  unpause \
  --admin <ADMIN_G_ADDRESS>
```

### 4.4 Check network binding

The contract stores the SHA-256 hash of the network passphrase so it can reject
calls that arrive on the wrong network. Verify this is set correctly.

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source verifier \
  --network testnet \
  -- \
  get_network_id
```

**Expected output for Testnet:** a 32-byte hex value that equals the SHA-256 of
`"Test SDF Network ; September 2015"`.

**Expected output for Mainnet:** the SHA-256 of
`"Public Global Stellar Network ; September 2015"`.

If this returns empty (`None`), the network was not locked in during
initialization. You can lock it now using `initialize_with_network` (admin-only):

```bash
# Compute the expected network ID for testnet
# (SHA-256 of the network passphrase — the CLI handles this automatically
#  via env.ledger().network_id())
stellar contract invoke \
  --id $CONTRACT_ID \
  --source admin-identity \
  --network testnet \
  -- \
  initialize_with_network \
  --admin <ADMIN_G_ADDRESS> \
  --expected_network_id <SHA256_OF_TESTNET_PASSPHRASE_AS_HEX>
```

If `get_network_id` returns a value that does not match the current network,
any subsequent mutating call will fail with error code `47` (`NetworkMismatch`).
This protects against using a Testnet contract on Mainnet or vice versa.

#### Computing the expected network ID

The network ID is `SHA-256(passphrase_bytes)`. To compute it offline:

```bash
# Testnet
echo -n "Test SDF Network ; September 2015" | sha256sum

# Mainnet
echo -n "Public Global Stellar Network ; September 2015" | sha256sum
```

Alternatively, Horizon exposes it on any network:

```bash
# Testnet
curl -s https://horizon-testnet.stellar.org/ | python3 -c \
  "import sys,json; d=json.load(sys.stdin); print(d.get('network_passphrase',''))"
```

### 4.5 Check schema and storage versions

```bash
# Notification payload schema version (0 = never set, 1 = current)
stellar contract invoke \
  --id $CONTRACT_ID \
  --source verifier \
  --network testnet \
  -- \
  get_schema_version

# Event schema version (always 1 — no storage read needed)
stellar contract invoke \
  --id $CONTRACT_ID \
  --source verifier \
  --network testnet \
  -- \
  get_event_schema_version

# Storage migration version (0 = pre-migration, 1 = migrated)
stellar contract invoke \
  --id $CONTRACT_ID \
  --source verifier \
  --network testnet \
  -- \
  get_storage_version
```

| Function | Pre-migration expected | Post-migration expected |
|---|---|---|
| `get_schema_version` | `0` | `1` |
| `get_event_schema_version` | `1` | `1` (constant) |
| `get_storage_version` | `0` | `1` |

A `get_schema_version` of `0` means `set_schema_version` has not been called.
The contract functions correctly without it, but off-chain consumers that check
`payload_version` on notification events expect `1`. Set it now if needed:

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source admin-identity \
  --network testnet \
  -- \
  set_schema_version \
  --admin <ADMIN_G_ADDRESS> \
  --schema_version 1
```

### 4.6 Full state snapshot

This single call returns all of the above in one round trip. Use it for a
quick sanity check or to record state before and after an upgrade:

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source verifier \
  --network testnet \
  -- \
  get_state_snapshot
```

**Example output on a correctly initialized contract:**

```json
{
  "admin": "GDKZXR2MHKPZAJQXOYHKWJNRPEZKMGKGLLXGFMRQVEFWLXOHZN7XQPLA",
  "pending_owner": null,
  "paused": false,
  "schema_version": 1,
  "notification_version": 1,
  "limits": {
    "max_payload_size": 10000,
    "max_expiration_seconds": 31536000,
    "min_expiration_seconds": 60,
    "max_batch_size": 1000
  }
}
```

If `admin` is `null`, the contract is uninitialized. If `paused` is `true`,
operations are blocked.

---

## 5. Network-specific procedures

### 5.1 Testnet

Replace `--network testnet` with the network name. All commands from
[Section 4](#4-post-deployment-verify-contract-state) apply directly.

The testnet RPC endpoint used by the Makefile and `.env.example`:

```
https://soroban-testnet.stellar.org
```

Network passphrase (exact string, used to compute the network ID):

```
Test SDF Network ; September 2015
```

To confirm you are querying the testnet:

```bash
curl -s https://soroban-testnet.stellar.org \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getNetwork","params":[]}' \
  | python3 -m json.tool
```

Expected: `"network": "Test SDF Network ; September 2015"` in the response.

**Testnet deployment quick-verify (all checks in sequence):**

```bash
export CONTRACT_ID=<your-contract-id>
export NETWORK=testnet

echo "--- version ---"
stellar contract invoke --id $CONTRACT_ID --source verifier \
  --network $NETWORK -- version

echo "--- admin ---"
stellar contract invoke --id $CONTRACT_ID --source verifier \
  --network $NETWORK -- get_admin

echo "--- paused ---"
stellar contract invoke --id $CONTRACT_ID --source verifier \
  --network $NETWORK -- get_paused_status

echo "--- network id ---"
stellar contract invoke --id $CONTRACT_ID --source verifier \
  --network $NETWORK -- get_network_id

echo "--- schema version ---"
stellar contract invoke --id $CONTRACT_ID --source verifier \
  --network $NETWORK -- get_schema_version

echo "--- event schema version ---"
stellar contract invoke --id $CONTRACT_ID --source verifier \
  --network $NETWORK -- get_event_schema_version

echo "--- storage version ---"
stellar contract invoke --id $CONTRACT_ID --source verifier \
  --network $NETWORK -- get_storage_version
```

### 5.2 Mainnet

Replace `--network testnet` with `--network mainnet` in every command. All the
checks are identical; only the expected network ID changes.

The mainnet RPC endpoint used by the Makefile:

```
https://soroban-rpc.stellar.org
```

Network passphrase:

```
Public Global Stellar Network ; September 2015
```

**Additional mainnet precautions:**

- Use a dedicated read-only identity for verification. Never use the deployer
  key for routine checks.
- Confirm the RPC endpoint returns healthy status before invoking:

```bash
curl -s https://soroban-rpc.stellar.org \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth","params":[]}' \
  | python3 -m json.tool
# Expected: {"status": "healthy", ...}
```

- Cross-check the contract ID against the deployment manifest:

```bash
jq -r '.contract.id' contract/contracts/hello-world/deployment-manifest.json
```

The value must exactly match `$CONTRACT_ID` before running any mainnet
state-change calls.

**Mainnet deployment quick-verify:**

```bash
export CONTRACT_ID=$(jq -r '.contract.id' \
  contract/contracts/hello-world/deployment-manifest.json)
export NETWORK=mainnet

echo "Contract: $CONTRACT_ID on $NETWORK"

stellar contract invoke --id $CONTRACT_ID --source mainnet-verifier \
  --network $NETWORK -- get_state_snapshot
```

---

## 6. Verifying the deployment manifest

Every run of `make deploy-testnet` or `make deploy-mainnet` writes
`contract/contracts/hello-world/deployment-manifest.json`. Verify it
immediately after deployment.

### 6.1 Confirm the contract ID

```bash
jq -r '.contract.id' contract/contracts/hello-world/deployment-manifest.json
```

The value must be a 56-character string starting with `C`.

### 6.2 Confirm the WASM hash

```bash
# Hash recorded in the manifest
jq -r '.contract.wasmSha256' contract/contracts/hello-world/deployment-manifest.json

# Hash of the local binary you built
sha256sum target/wasm32v1-none/release/hello_world.wasm | awk '{print $1}'
```

Both values must match. A mismatch means either:
- The manifest was written from a different binary than the one you built.
- The local binary was recompiled after deployment.
- The manifest was manually edited.

If they differ, rebuild with `stellar contract build`, confirm the hash, and
redeploy if necessary. See [docs/CONTRACT_BUILD_REPRODUCIBILITY.md](CONTRACT_BUILD_REPRODUCIBILITY.md)
for deterministic build verification.

### 6.3 Confirm network fields

```bash
jq '{network: .network.name, passphrase: .network.passphrase, rpcUrl: .network.rpcUrl}' \
  contract/contracts/hello-world/deployment-manifest.json
```

| Field | Testnet expected | Mainnet expected |
|---|---|---|
| `network.name` | `testnet` | `mainnet` |
| `network.passphrase` | `Test SDF Network ; September 2015` | `Public Global Stellar Network ; September 2015` |
| `network.rpcUrl` | `https://soroban-testnet.stellar.org` | `https://soroban-rpc.stellar.org` |

### 6.4 Confirm deployment timestamp

```bash
jq -r '.deployedAt' contract/contracts/hello-world/deployment-manifest.json
```

The ISO-8601 timestamp should be within your expected deployment window. An
unexpectedly old timestamp means you may be looking at a stale manifest from a
previous deployment.

---

## 7. Verifying off-chain listener alignment

The listener and dashboard must point at the same contract and network. Check
them against the manifest values.

### 7.1 Listener (`listener/.env` or `.env`)

```bash
# CONTRACT_ADDRESSES must contain the same ID as the manifest
grep CONTRACT_ADDRESSES .env

# Expected shape (from .env.example):
# CONTRACT_ADDRESSES=[{"address":"C...your-id...","events":["*"]}]

# STELLAR_NETWORK_PASSPHRASE must match the deployed network
grep STELLAR_NETWORK_PASSPHRASE .env
```

Compare manually:

```bash
MANIFEST_ID=$(jq -r '.contract.id' \
  contract/contracts/hello-world/deployment-manifest.json)
MANIFEST_PASSPHRASE=$(jq -r '.network.passphrase' \
  contract/contracts/hello-world/deployment-manifest.json)

echo "Manifest contract : $MANIFEST_ID"
echo "Manifest passphrase: $MANIFEST_PASSPHRASE"
echo ""
echo "--- .env entries ---"
grep -E 'CONTRACT_ADDRESSES|STELLAR_NETWORK_PASSPHRASE' .env
```

Both the contract ID and passphrase must appear in `CONTRACT_ADDRESSES` and
`STELLAR_NETWORK_PASSPHRASE` respectively.

### 7.2 Dashboard (`dashboard/.env` or `VITE_` vars)

```bash
grep VITE_STELLAR_NETWORK .env
```

| Deployment network | Expected `VITE_STELLAR_NETWORK` |
|---|---|
| Testnet | `TESTNET` |
| Mainnet | `PUBLIC` |

---

## 8. Deployment readiness checklist

Copy this checklist into your deployment issue or PR. Mark every item before
going to production.

### Before deployment

- [ ] `stellar contract build` completes without errors
- [ ] `sha256sum target/wasm32v1-none/release/hello_world.wasm` recorded
- [ ] `stellar contract inspect --wasm ...` shows all required entry points
- [ ] `DEPLOYER_SECRET_KEY` set in environment (not committed to repo)
- [ ] `RPC_URL` and `NETWORK_PASSPHRASE` match target network
- [ ] Deployer account is funded on target network

### After deployment

- [ ] `deployment-manifest.json` written and WASM SHA-256 matches local binary
- [ ] `version` returns `1`
- [ ] `get_admin` returns the expected admin address
- [ ] `get_paused_status` returns `false`
- [ ] `get_network_id` returns the hash for the correct network
- [ ] `get_schema_version` returns `1` (or `0` noted as a pending follow-up)
- [ ] `get_event_schema_version` returns `1`
- [ ] `get_storage_version` returns `0` or `1` as expected for this release
- [ ] `get_state_snapshot` output looks correct (no unexpected `null` admin)

### Off-chain alignment

- [ ] `CONTRACT_ADDRESSES` in `.env` / `listener/.env` matches manifest contract ID
- [ ] `STELLAR_NETWORK_PASSPHRASE` in `.env` matches manifest passphrase
- [ ] `STELLAR_RPC_URL` in `.env` is reachable and returns `{"status":"healthy"}`
- [ ] `VITE_STELLAR_NETWORK` in dashboard env matches deployment network
- [ ] Listener health endpoint responds after restart: `GET /health`

---

## 9. Common verification failures and fixes

### ❌ `get_admin` fails with error code 3 (NotFound)

**Cause:** `initialize_admin` was never called.

**Fix:**
```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source deployer \
  --network testnet \
  -- \
  initialize_admin \
  --admin <ADMIN_G_ADDRESS>
```

---

### ❌ `initialize_admin` fails with error code 47 (AlreadyInitialized)

**Cause:** Someone already called `initialize_admin` on this contract address.

**Fix:** This is not an error — the contract is already initialized. Run
`get_admin` to confirm which address holds admin rights. If it is not the
intended admin, use `transfer_admin` or the two-step `initiate_ownership_transfer`
/ `accept_ownership` flow.

---

### ❌ `initialize_with_network` fails with error code 47 (NetworkMismatch)

**Cause:** The `expected_network_id` argument you passed does not match the
SHA-256 of the actual network passphrase on the ledger where the contract is
deployed. This most commonly means you are using a Testnet binary on Mainnet or
vice versa, or the hex value of the network ID was computed incorrectly.

**Fix:** Recompute the hash:

```bash
# Should match what env.ledger().network_id() returns on testnet
echo -n "Test SDF Network ; September 2015" | sha256sum
```

Pass the resulting 64-character hex string (as a `BytesN<32>` argument) to
`initialize_with_network`. If you deployed to the wrong network, redeploy to
the correct one.

---

### ❌ `get_network_id` returns a value that does not match the current network

**Cause:** The contract was initialized with a network ID for a different
network — for example, it was initialized on Testnet, then someone attempted to
run it on Mainnet. Any mutating call will now fail with
error code `47` (`NetworkMismatch`).

**Fix:** A stored network ID cannot be changed without re-deploying because
`set_network_id` returns `AlreadyExists` (error code `2`) if a *different* value
is already stored. Redeploy the contract on the correct network and
re-initialize from scratch.

---

### ❌ Every mutating call fails with error code 11 (ContractPaused)

**Cause:** `pause` was called on this contract.

**Fix (admin-only):**
```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --source admin-identity \
  --network testnet \
  -- \
  unpause \
  --admin <ADMIN_G_ADDRESS>
```

---

### ❌ `get_state_snapshot` shows `admin: null`

**Cause:** `initialize_admin` has not been called, so no admin is set.

**Fix:** Call `initialize_admin` as shown under the first failure above.

---

### ❌ WASM SHA-256 in manifest does not match local binary

**Cause:** The binary was recompiled after deployment, or the manifest was
written from a different build than the one you have locally.

**Fix:** Determine which binary was actually deployed by checking the manifest
timestamp and your build log. If you need to verify the exact deployed code,
use the reproducible build script to rebuild from the same Git commit:

```bash
bash scripts/reproducible-contract-build.sh first /tmp/notify-verify
sha256sum /tmp/notify-verify/hello_world.wasm
# Compare with manifest's wasmSha256
```

---

### ❌ Listener emits "contract not found" or receives no events

**Cause 1:** `CONTRACT_ADDRESSES` in `.env` points at the wrong contract ID or
network.

**Cause 2:** `STELLAR_NETWORK_PASSPHRASE` does not match the network where the
contract is deployed.

**Fix:**

```bash
# Check what address the listener is using
grep CONTRACT_ADDRESSES .env

# Check what address is in the manifest
jq -r '.contract.id' contract/contracts/hello-world/deployment-manifest.json

# They must match exactly (case-sensitive)
```

Restart the listener after updating `.env`.

---

### ❌ `stellar contract invoke` fails with "sequence number too old"

**Cause:** The deployer account's sequence number is behind the network.

**Fix:**
```bash
# Wait one or two ledger closes (~5 seconds each) and retry
# Or add a short sleep before the invoke call in scripts
sleep 10 && stellar contract invoke --id $CONTRACT_ID ...
```

---

## 10. Reference: view functions and expected values

All functions below are read-only. They require no authorization and do not
modify state or emit events.

| Function | Defined in | Returns | Expected on fresh deploy |
|---|---|---|---|
| `version()` | `lib.rs:42` | `u32` | `1` |
| `get_admin()` | `lib.rs:68` | `Address` | The admin address passed to `initialize_admin` |
| `get_paused_status()` | `lib.rs:74` | `bool` | `false` |
| `get_pending_owner()` | `lib.rs:171` | `Option<Address>` | `null` (no transfer in progress) |
| `get_network_id()` | `lib.rs:84` | `Option<BytesN<32>>` | 32-byte hex of the network passphrase hash, or `null` |
| `get_schema_version()` | `lib.rs:588` | `u32` | `0` until `set_schema_version` is called; `1` after |
| `get_event_schema_version()` | `lib.rs:600` | `u32` | `1` (compile-time constant) |
| `get_storage_version()` | `lib.rs:613` | `u32` | `0` before migration, `1` after `run_migration` |
| `is_migration_executed(1)` | `lib.rs:618` | `bool` | `false` before `run_migration(1)`, `true` after |
| `get_notification_limits()` | `lib.rs:541` | `NotificationLimits` | Default: `{max_payload_size: 10000, max_expiration_seconds: 31536000, min_expiration_seconds: 60, max_batch_size: 1000}` |
| `get_state_snapshot()` | `lib.rs:51` | `ContractStateSnapshot` | Aggregates `admin`, `pending_owner`, `paused`, `schema_version`, `notification_version`, `limits` |

### Error codes relevant to deployment

| Code | Variant | When you see it |
|---|---|---|
| `2` | `AlreadyExists` | `initialize_admin` called more than once; `set_network_id` called with a different passphrase than stored |
| `3` | `NotFound` | `get_admin` called before `initialize_admin` |
| `8` | `Unauthorized` | Caller is not the admin on a privileged function |
| `11` | `ContractPaused` | Contract is paused; all mutations blocked |
| `12` | `AlreadyPaused` | `pause` called on an already-paused contract |
| `13` | `NotPaused` | `unpause` called on a contract that is not paused |
| `47` | `NetworkMismatch` | `initialize_with_network` supplied wrong hash; or contract was deployed to the wrong network |
| `48` | `InvalidNetworkId` | Empty string passed to `set_network_id` |

### Network passphrases and their SHA-256 IDs

| Network | Passphrase | SHA-256 (hex) |
|---|---|---|
| Testnet | `Test SDF Network ; September 2015` | Run `echo -n "Test SDF Network ; September 2015" \| sha256sum` to compute |
| Mainnet | `Public Global Stellar Network ; September 2015` | Run `echo -n "Public Global Stellar Network ; September 2015" \| sha256sum` to compute |
| Futurenet | `Test SDF Future Network ; October 2022` | Run `echo -n "Test SDF Future Network ; October 2022" \| sha256sum` to compute |

The SHA-256 values are not hardcoded here because Stellar's tooling computes
them deterministically from the passphrase. Always compute them locally rather
than copying from an untrusted source.

---

## Related documentation

- [DEPLOYMENT_PLAYBOOK.md](../DEPLOYMENT_PLAYBOOK.md) — step-by-step build,
  optimize, deploy, and initialize commands for both contracts.
- [DEPLOYMENT_TROUBLESHOOTING.md](../DEPLOYMENT_TROUBLESHOOTING.md) — broader
  deployment failure diagnosis including listener, database, and network issues.
- [docs/CONTRACT_BUILD_REPRODUCIBILITY.md](CONTRACT_BUILD_REPRODUCIBILITY.md) —
  how to reproduce the WASM binary deterministically and compare hashes across
  machines.
- [docs/CONTRACT_UPGRADE_MIGRATION_GUIDE.md](CONTRACT_UPGRADE_MIGRATION_GUIDE.md) —
  storage migration procedure and rollback limitations.
- [CONTRACT_EVENT_REFERENCE.md](../CONTRACT_EVENT_REFERENCE.md) — the
  `NetworkConfigInitialized` event emitted by `initialize_with_network`.
