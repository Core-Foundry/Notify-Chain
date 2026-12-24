# Contributor Codebase Navigation Guide

This guide helps new contributors quickly locate the right module, understand what owns what, and jump to the deeper subsystem docs. For the full directory inventory, see [PROJECT-STRUCTURE.md](./PROJECT-STRUCTURE.md). For runtime behavior, see [../ARCHITECTURE_OVERVIEW.md](../ARCHITECTURE_OVERVIEW.md).

## At a Glance

Notify-Chain is a multi-package repository (no root `package.json`). Each layer is developed independently:

| Layer | Directory | Stack | Owns |
|---|---|---|---|
| Smart contracts (AutoShare) | `contract/` | Soroban / Rust | On-chain state and event emission |
| Example contract (TaskBounty) | `Documents/Task Bounty/` | Soroban / Rust | Task/bounty reference contract and its docs |
| Listener service | `listener/` | Node.js / TypeScript | Event ingestion, persistence, delivery, HTTP APIs |
| Operator dashboard | `dashboard/` | React + Vite | Real-time events UI, health, templates, webhooks |
| Preferences frontend | `frontend/` | React (Vite) | Subscription/preference and saved-filter UI |
| Shared docs | `docs/` | Markdown | Focused guides (API, config, operations, security) |
| Repo helpers | `scripts/`, `tools/` | Shell / Node | Local checks and small CLIs |
| CI/CD | `.github/` | GitHub Actions | Lint/build/test and deploy workflows |

## Major Directories and Responsibilities

### `contract/` — Soroban contracts
- **Purpose:** Rust workspace for the AutoShare contract (`contracts/hello-world`).
- **Key entry point:** `contract/contracts/hello-world/src/lib.rs` (contract surface).
- **Core modules:**
  - `autoshare_logic.rs`, `preferences_logic.rs`, `reputation_logic.rs` — business logic.
  - `base/` — shared types, errors, events, preferences, validation.
  - `interfaces/` — contract trait/interface definitions.
  - `tests/` — Rust unit/integration tests.
- **When to change here:** contract behavior, emitted events, on-chain validation, or contract tests.
- **Related docs:** [../CONTRACT_EVENT_REFERENCE.md](../CONTRACT_EVENT_REFERENCE.md), [../CONTRACT_EVENT_STANDARD.md](../CONTRACT_EVENT_STANDARD.md), [../CONTRACT_UPGRADE_GUIDE.md](../CONTRACT_UPGRADE_GUIDE.md), [contract-api.md](./contract-api.md).

### `listener/` — off-chain listener and API
- **Purpose:** Polls Stellar RPC for contract events, deduplicates/processes them, delivers notifications, and serves HTTP APIs consumed by the dashboard/operators.
- **Key entry point:** `listener/src/index.ts` (process bootstrap: config, DB init, services, schedulers, API server).
- **Core modules:**
  - `api/` — HTTP routes and handlers (events, history, health, templates, webhooks, credentials, destinations, metrics). Main server: `api/events-server.ts`.
  - `services/` — event subscriber, queues, schedulers, delivery (Discord/webhook), archive, analytics, reconciliation, backfill.
  - `store/` — in-memory event registry and preference store (`store/event-registry.ts`).
  - `database/` + `migrations/` — SQLite schema and migration system.
  - `types/` — shared config/domain types (e.g. `types/index.ts`, `types/display-event.ts`, `types/transaction-metadata.ts`).
  - `config.ts` / `config-schema.ts` — environment loading and validation.
  - `utils/` — logger, validation, formatting, helpers.
  - `__tests__/`, `tests/` — Jest suites (unit/integration/load).
- **When to change here:** event ingestion, API behavior, notification delivery/retry, persistence, or observability.
- **Related docs:** [../listener/API_CONTRACT_EVENT_REFERENCE.md](../listener/API_CONTRACT_EVENT_REFERENCE.md), [../listener/API.md](../listener/API.md), [LISTENER-CONFIGURATION.md](./LISTENER-CONFIGURATION.md), [NOTIFICATION-FLOW.md](./NOTIFICATION-FLOW.md), [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md).

### `dashboard/` — primary operator UI
- **Purpose:** React + Vite dashboard for viewing contract events and operating the system.
- **Key entry point:** `dashboard/src/main.tsx` (app bootstrap) and `dashboard/src/App.tsx` (routing/composition).
- **Core modules:**
  - `pages/` — route-level views (e.g. event explorer).
  - `components/` — reusable UI building blocks.
  - `services/` — API clients (`eventsApi.ts`, `eventStream.ts`, health/webhook/template services).
  - `types/` — front-end domain types (e.g. `types/event.ts`).
  - `store/`, `hooks/`, `context/`, `utils/`, `config/` — state, hooks, and UI support.
  - `__tests__/` / `test/` — component and unit tests.
- **When to change here:** dashboard UX, event rendering/filtering, or listener API consumption.
- **Related docs:** [../dashboard/README.md](../dashboard/README.md), [../dashboard/ACCESSIBILITY.md](../dashboard/ACCESSIBILITY.md), [../FRONTEND_ARCHITECTURE.md](../FRONTEND_ARCHITECTURE.md).

### `frontend/` — preferences/subscriptions UI
- **Purpose:** Separate React app for preferences, subscriptions, and saved filters.
- **Key entry point:** `frontend/src/main.tsx`.
- **Core modules:** `app/` (routes/layout), `components/`, `services/`, `hooks/`, `types/`.
- **When to change here:** preference/subscription flows that are outside the main operator dashboard.
- **Related docs:** [../FRONTEND_ARCHITECTURE.md](../FRONTEND_ARCHITECTURE.md).

### `docs/` — curated documentation
- **Purpose:** Focused operational and contributor guides (configuration, API reference, security, troubleshooting, release).
- **Notable references:** [ENVIRONMENT_SETUP.md](./ENVIRONMENT_SETUP.md), [EVENT_ROUTING.md](./EVENT_ROUTING.md), [MONITORING_INTEGRATION.md](./MONITORING_INTEGRATION.md), [CONTRIBUTOR_TROUBLESHOOTING.md](./CONTRIBUTOR_TROUBLESHOOTING.md), [security.md](./security.md).
- **Note:** Many cross-cutting guides also live at the repository root (architecture, lifecycle, deployment, runbooks).

### `Documents/` — example contract and audit notes
- **Purpose:** The TaskBounty reference contract and supporting notes.
- **Key entry point:** `Documents/Task Bounty/src/lib.rs` (and crate-local docs such as `ARCHITECTURE.md`, `API.md`).

### `scripts/` and `tools/`
- **`scripts/`:** repo-level helper scripts (for example `health-check.sh`).
- **`tools/filters-cli/`:** small CLI tooling (`index.js`).

### `.github/`
- **Purpose:** CI workflows and repository templates.
- **Key files:** `.github/workflows/ci.yml` (dashboard/listener/contract checks), staging/preview workflows.

## Important Entry Points (Quick Reference)

| What you want to run/change | Start here |
|---|---|
| Listener process startup / wiring | `listener/src/index.ts` |
| Listener HTTP API surface | `listener/src/api/events-server.ts` |
| Event polling/ingestion | `listener/src/services/event-subscriber.ts` |
| In-memory event feed | `listener/src/store/event-registry.ts` |
| DB schema / migrations | `listener/src/database/`, `listener/src/migrations/` |
| Dashboard bootstrap / routes | `dashboard/src/main.tsx`, `dashboard/src/App.tsx` |
| Dashboard event API client | `dashboard/src/services/eventsApi.ts` |
| Dashboard SSE client | `dashboard/src/services/eventStream.ts` |
| Contract contract implementation | `contract/contracts/hello-world/src/lib.rs` |
| Contract events/types | `contract/contracts/hello-world/src/base/events.rs` (and `base/`) |

## Module Relationships (Change Impact)

- **Contract event/schema changes** usually require coordinated updates in `listener/` (decoding/normalization, types, tests) and `dashboard/` (event rendering/filtering/types).
- **Listener API changes** require updating dashboard `services/` clients and related API docs.
- **Config/env changes** must be reflected in `listener/src/config.ts`, `.env.example`, and [../ENVIRONMENT_VARIABLES_AND_SECRETS.md](../ENVIRONMENT_VARIABLES_AND_SECRETS.md).
- **DB schema changes** belong in `listener/src/migrations/` and should be documented in [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md).

## Where to Go Next

- Setup & workflow: [../CONTRIBUTOR_SETUP.md](../CONTRIBUTOR_SETUP.md), [../DEVELOPMENT.md](../DEVELOPMENT.md), [../LOCAL_DEVELOPMENT.md](../LOCAL_DEVELOPMENT.md), [GIT_WORKFLOW.md](./GIT_WORKFLOW.md)
- Architecture deep dives: [../ARCHITECTURE_OVERVIEW.md](../ARCHITECTURE_OVERVIEW.md), [../SYSTEM_ARCHITECTURE.md](../SYSTEM_ARCHITECTURE.md), [../BACKEND_ARCHITECTURE.md](../BACKEND_ARCHITECTURE.md), [../CONTRIBUTOR_ARCHITECTURE_DEEP_DIVE.md](../CONTRIBUTOR_ARCHITECTURE_DEEP_DIVE.md)
- Event/lifecycle: [../CONTRACT_EVENT_REFERENCE.md](../CONTRACT_EVENT_REFERENCE.md), [../NOTIFICATION_LIFECYCLE.md](../NOTIFICATION_LIFECYCLE.md), [../CONTRIBUTOR_EVENT_LIFECYCLE.md](../CONTRIBUTOR_EVENT_LIFECYCLE.md)
- Troubleshooting: [CONTRIBUTOR_TROUBLESHOOTING.md](./CONTRIBUTOR_TROUBLESHOOTING.md), [../TROUBLESHOOTING.md](../TROUBLESHOOTING.md)
