# Stellar RPC Integration and Provider Configuration Guide

This guide explains how to configure the Notify-Chain listener to connect to Stellar/Soroban RPC providers, including environment variables, examples, rate-limit behavior, and common connectivity issues.

## Overview

The listener polls Soroban RPC for contract events using `STELLAR_RPC_URL` and the network passphrase for the selected network. Configuration is loaded from environment variables (see `listener/src/config.ts`).

## Supported RPC configuration options

| Variable | Default | Description |
|---|---|---|
| `STELLAR_NETWORK` | `testnet` | Network label (`testnet`, `public`, or custom label for your deployment). |
| `STELLAR_RPC_URL` | `https://soroban-testnet.stellar.org:443` | Primary Soroban RPC endpoint used for polling. |
| `STELLAR_NETWORK_PASSPHRASE` | `Test SDF Network ; September 2015` | Network passphrase; must match the target network. |
| `POLL_INTERVAL_MS` | `30000` | Poll interval for event ingestion (ms). Increase to reduce provider load. |
| `MAX_RECONNECT_ATTEMPTS` | `5` | Max reconnect attempts after RPC failures. |
| `RECONNECT_DELAY_MS` | `5000` | Delay between reconnect attempts (ms). |
| `STELLAR_RPC_FALLBACK_URLS` (if configured in your deployment) | unset | Optional comma-separated fallback RPC endpoints for failover-capable setups. |

> Note: Always confirm the exact variables supported by your deployed version in `listener/.env.example` and `listener/src/config.ts`.

## Required environment variables

Minimum RPC-related settings:

```env
STELLAR_NETWORK=testnet
STELLAR_RPC_URL=https://soroban-testnet.stellar.org:443
STELLAR_NETWORK_PASSPHRASE=Test SDF Network ; September 2015
CONTRACT_ADDRESSES=[{"address":"C...","events":["*"]}]
```

`CONTRACT_ADDRESSES` is required for the listener to monitor contracts.

## Configuration examples

### Local development (testnet)
```env
STELLAR_NETWORK=testnet
STELLAR_RPC_URL=https://soroban-testnet.stellar.org:443
STELLAR_NETWORK_PASSPHRASE=Test SDF Network ; September 2015
POLL_INTERVAL_MS=30000
MAX_RECONNECT_ATTEMPTS=5
RECONNECT_DELAY_MS=5000
```

### Staging (dedicated provider)
```env
STELLAR_NETWORK=testnet
STELLAR_RPC_URL=https://<your-staging-rpc-provider>
STELLAR_NETWORK_PASSPHRASE=Test SDF Network ; September 2015
POLL_INTERVAL_MS=15000
MAX_RECONNECT_ATTEMPTS=10
RECONNECT_DELAY_MS=3000
```

### Production (mainnet/public)
```env
STELLAR_NETWORK=public
STELLAR_RPC_URL=https://<your-production-rpc-provider>
STELLAR_NETWORK_PASSPHRASE=Public Global Stellar Network ; September 2015
POLL_INTERVAL_MS=10000
MAX_RECONNECT_ATTEMPTS=10
RECONNECT_DELAY_MS=5000
```

## Provider requirements

- Soroban RPC endpoint must support `getEvents` / standard Soroban RPC methods used by the listener.
- Endpoint should be reachable from the listener runtime (network/firewall/DNS).
- TLS certificate must be valid for HTTPS endpoints.
- Provider rate limits must accommodate your poll interval and contract count.
- Use a provider with stable ledger retention/history for your catch-up needs.

## Rate limits and provider response handling

- The listener polls on a fixed interval (`POLL_INTERVAL_MS`). Lower intervals increase request volume.
- On transient RPC failures, the subscriber uses reconnect attempts/delay (`MAX_RECONNECT_ATTEMPTS`, `RECONNECT_DELAY_MS`).
- If the provider returns rate-limit errors (HTTP 429) or throttling responses:
  - increase `POLL_INTERVAL_MS`
  - reduce monitored contracts/events where possible
  - use a higher-capacity RPC plan/provider
  - configure fallback RPC URLs if supported by your deployment
- Monitor listener logs for repeated RPC errors/timeouts and adjust settings.

## Common connection errors and troubleshooting

### 1. `Invalid URL` / startup config error
- Cause: malformed `STELLAR_RPC_URL`.
- Fix: use a full URL including scheme, e.g. `https://soroban-testnet.stellar.org:443`.

### 2. DNS / host not found (`ENOTFOUND`)
- Cause: wrong hostname or DNS/network issue.
- Fix: verify provider hostname, DNS resolution from the listener host/container.

### 3. Connection refused / timeout (`ECONNREFUSED`, `ETIMEDOUT`)
- Cause: provider down, firewall, wrong port, or network egress blocked.
- Fix: test with `curl` from the same environment; confirm firewall/security group rules.

### 4. TLS/certificate errors
- Cause: invalid/expired cert or MITM/proxy issues.
- Fix: use a valid HTTPS endpoint; update CA trust store in container/host.

### 5. HTTP 429 (rate limited)
- Cause: polling too aggressively for provider limits.
- Fix: increase `POLL_INTERVAL_MS`, back off reconnects, upgrade provider tier.

### 6. Wrong network/passphrase symptoms (no events / auth or tx context mismatches)
- Cause: RPC URL and `STELLAR_NETWORK_PASSPHRASE` do not match.
- Fix: pair testnet RPC with testnet passphrase, mainnet RPC with mainnet passphrase.

### 7. Listener starts but no events arrive
- Cause: wrong contract address, contract emits no matching events, or RPC lag.
- Fix: verify `CONTRACT_ADDRESSES`, set events to `["*"]` temporarily, check `/health` and logs.

## Verification checklist

```bash
# Listener health (RPC connectivity included)
curl http://localhost:8787/health

# Confirm events API responds
curl http://localhost:8787/api/events?limit=5
```

In logs, look for successful poll cycles and absence of repeated reconnect/rate-limit errors.

## Related docs

- [Listener Configuration](./LISTENER-CONFIGURATION.md)
- [Environment Variables and Secrets](../ENVIRONMENT_VARIABLES_AND_SECRETS.md)
- [Deployment Troubleshooting](../DEPLOYMENT_TROUBLESHOOTING.md)
- [RPC Failover and Provider Redundancy](./RPC_FAILOVER_AND_PROVIDER_REDUNDANCY.md)
