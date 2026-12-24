# NotifyChain Product Capabilities and Limitations

This reference distinguishes shipped behavior from roadmap work and identifies
the limitations that integrators should account for. For implementation details,
follow the source and guide links in each section.

Status vocabulary:

- **Implemented** — present and exercised by source code and tests.
- **Partial** — an interface, implementation, or UI exists, but delivery or
  operational integration is incomplete.
- **Planned / Exploring** — a roadmap direction or future possibility, not a
  guarantee of current behavior.

## Implemented capabilities

### Soroban contracts

| Capability | Current implementation | Primary references |
| --- | --- | --- |
| AutoShare group and subscription logic | Create/update groups, manage members and usage, payments, pause/admin controls, scheduled notifications, acknowledgments, revocation, and archival | [contract/contracts/hello-world/src/lib.rs](../contract/contracts/hello-world/src/lib.rs), [contract/contracts/hello-world/src/autoshare_logic.rs](../contract/contracts/hello-world/src/autoshare_logic.rs) |
| Structured contract events | Typed events with notification category and priority metadata | [contract/contracts/hello-world/src/base/events.rs](../contract/contracts/hello-world/src/base/events.rs), [CONTRACT_EVENT_REFERENCE.md](../CONTRACT_EVENT_REFERENCE.md) |
| Input and payload validation | Central byte/count limits and contract error codes | [contract/contracts/hello-world/src/base/constants.rs](../contract/contracts/hello-world/src/base/constants.rs), [CONTRACT_ERROR_TABLE.md](CONTRACT_ERROR_TABLE.md) |
| Persistent and instance state | Explicit key enums, instance configuration, notification TTL, audit/archival storage | [CONTRACT_STORAGE_REFERENCE.md](CONTRACT_STORAGE_REFERENCE.md), [CONTRACT_UPGRADE_MIGRATION_GUIDE.md](CONTRACT_UPGRADE_MIGRATION_GUIDE.md) |
| Batch and lifecycle operations | Batch notification paths, expiration, revocation, acknowledgment, and cleanup | [batch_notification_test.rs](../contract/contracts/hello-world/src/tests/batch_notification_test.rs), [storage_lifecycle_test.rs](../contract/contracts/hello-world/src/tests/storage_lifecycle_test.rs) |
| TaskBounty example contract | Task creation, submissions, approval/rejection, disputes, payouts, and events | [Documents/Task Bounty/src/lib.rs](../Documents/Task%20Bounty/src/lib.rs), [Documents/Task Bounty/README.md](../Documents/Task%20Bounty/README.md) |

The TaskBounty tree is a separate example contract and should not be assumed
to share every storage key or lifecycle method with AutoShare.

### Listener and event ingestion

| Capability | Current implementation | Primary references |
| --- | --- | --- |
| Stellar RPC polling | Per-contract ledger polling, filtering, cursors, and reconnection behavior | [listener/src/services/event-subscriber.ts](../listener/src/services/event-subscriber.ts), [NOTIFICATION-FLOW.md](NOTIFICATION-FLOW.md) |
| Event validation and deduplication | Payload validation, contract event filters, processed-event recording, reorg handling | [listener/src/utils/event-utils.ts](../listener/src/utils/event-utils.ts), [listener/src/services/event-deduplication-service.ts](../listener/src/services/event-deduplication-service.ts) |
| Queryable event API | REST endpoints for events and operational information | [listener/src/api/events-server.ts](../listener/src/api/events-server.ts), [listener/API.md](../listener/API.md) |
| Scheduled delivery state machine | SQLite-backed pending, processing, retry, terminal, expiration, and intervention states | [listener/src/types/scheduled-notification.ts](../listener/src/types/scheduled-notification.ts), [SCHEDULED_NOTIFICATION_STATE_TRANSITIONS.md](SCHEDULED_NOTIFICATION_STATE_TRANSITIONS.md) |
| Distributed scheduling locks | Atomic claim updates, processor identity, lock timeout, stale-lock recovery, and claim lease renewal | [listener/src/services/scheduled-notification-repository.ts](../listener/src/services/scheduled-notification-repository.ts), [listener/src/services/notification-scheduler.ts](../listener/src/services/notification-scheduler.ts) |
| Retry and dead-letter handling | Retry counts, backoff, permanent-failure classification, execution logs, and DLQ requeue | [listener/src/services/retry-scheduler.ts](../listener/src/services/retry-scheduler.ts), [NOTIFICATION_FAILURE_RECOVERY.md](../NOTIFICATION_FAILURE_RECOVERY.md) |
| Archival and retention | Archive and cleanup services for terminal scheduled rows and operator data | [listener/src/services/archive-service.ts](../listener/src/services/archive-service.ts), [listener/src/services/cleanup-service.ts](../listener/src/services/cleanup-service.ts) |
| Templates | Template storage, validation, rendering, and preview support | [listener/src/services/template-service.ts](../listener/src/services/template-service.ts), [Template Quick Reference](../TEMPLATE_QUICK_REFERENCE.md) |
| Authentication and security controls | API credentials, request validation/framing, signed webhooks, replay protection, redaction, and security headers | [listener/src/api/events-server.ts](../listener/src/api/events-server.ts), [security.md](security.md) |

### Delivery providers

| Capability | Status | Details |
| --- | --- | --- |
| Discord webhook delivery | Implemented | A concrete listener Discord provider sends webhook messages and exposes provider capabilities. The legacy direct Discord service remains a fallback. |
| Generic HTTP webhook delivery | Implemented provider, partial boot integration | A concrete webhook provider and payload version stamping exist. It must be registered in `ProviderRegistry`; it is not proof that a deployment has registered it automatically. |
| Provider capability and degradation registry | Implemented | Payload limits, capability metadata, format validation, circuit breakers, and degraded-capability reporting | [listener/src/types/provider-capabilities.ts](../listener/src/types/provider-capabilities.ts), [listener/src/services/provider-registry.ts](../listener/src/services/provider-registry.ts), [PROVIDER_CAPABILITIES.md](PROVIDER_CAPABILITIES.md) |
| Custom listener provider extension | Implemented extension interface | Integrators can implement `NotificationProvider` and register it before the schedulers process work | [NOTIFICATION_PROVIDER_EXTENSION_GUIDE.md](NOTIFICATION_PROVIDER_EXTENSION_GUIDE.md) |
| Dashboard provider abstraction | Implemented for available frontend implementations | Console and HTTP/webhook implementations plus an email implementation and provider manager are in the dashboard tree | [dashboard/src/services/notificationProviders/](../dashboard/src/services/notificationProviders/) |

### Dashboard

The React dashboard provides event browsing, notification search, schedules,
templates, provider configuration surfaces, metrics, and lifecycle visibility
through listener APIs.

Primary entry points:

- [dashboard/src/pages/](../dashboard/src/pages/)
- [dashboard/src/services/](../dashboard/src/services/)
- [Dashboard notification provider README](../dashboard/src/services/notificationProviders/README.md)

## Partial capabilities

### Email and SMS delivery

Email and SMS notification types, templates, payload fixtures, validation rules,
and capability profiles exist. They are not complete production listener
delivery providers in the default provider path:

- `NotificationScheduler` throws “not yet implemented” for email/SMS when no
  matching provider is registered.
- The dashboard contains provider abstractions and an email implementation, but
  those are separate frontend capabilities, not automatically a listener delivery
  transport.

### Webhook delivery

The listener webhook provider exists and has HMAC/replay-related infrastructure,
but outbound delivery is only active when the provider is registered and
configured. Deployment-specific signing, recipient allowlists, and availability
must be verified rather than inferred from the provider class.

### Monitoring and reconciliation

The codebase has health endpoints, execution metrics, analytics, job monitoring,
historical backfill, and dashboard panels. External monitoring integrations,
alerting backends, and SLO automation remain deployment-specific rather than a
single guaranteed product feature.

## Known limitations

### Delivery semantics

- No exactly-once delivery guarantee. Scheduler locks prevent ordinary duplicate
  claims, while provider acknowledgments, crashes, HTTP ambiguity, and
  downstream receivers can still require deduplication.
- A successful HTTP/provider response is a provider acknowledgement, not a
  proof that an end recipient consumed or rendered the notification.
- Retries are bounded and provider/permanent-failure policy dependent.
- Cancellation is only effective before a row has crossed into `PROCESSING`.
  It does not cancel an outbound request already in flight.
- The listener does not automatically turn an on-chain `NotificationScheduled`
  event into a SQLite durable schedule. The real-time event path and the
  durable API schedule path are separate unless integrator code connects them.

### State and persistence

- SQLite is the durable scheduling store. Multi-instance operation relies on
  process coordination and database locking; it is not a distributed database.
- The in-memory event registry is not the primary durable audit store.
- Temporary Soroban storage is not used by the current AutoShare contract.
- Soroban persistent entries and the contract instance have separate TTL
  lifetimes. Instance TTL is not extended internally by the current contract,
  so operators must keep or renew it outside the contract.
- Contract upgrade behavior is redeployment/state migration, not an in-place
  storage switch. Storage key variants, struct layouts, and enum discriminants
  are compatibility-sensitive.

### Provider and protocol scope

- Email, SMS, Slack, Telegram, and mobile push are not guaranteed production
  listener adapters.
- The dashboard provider README may describe a broader provider architecture
  than its current provider set or production registration.
- Template previews may cover channels that do not have a live listener adapter.
- Contract availability depends on the contract ID and network selected by
  deployment; event compatibility and payload versions must be versioned together.

### Operations

- Exact mainnet support and support windows depend on network, provider,
  credentials, and infrastructure outside this repository.
- A local SQLite database is not automatically backed up or replicated.
- The repository includes Docker, testnet, and local workflows but does not
  guarantee production availability, disaster recovery, or an external database
  for any deployment.
- Archive and purge behavior depends on configured retention values.

## Planned and exploring features

The [project roadmap](ROADMAP.md) is the source of priorities. Current roadmap
items include:

| Area | Status | What remains |
| --- | --- | --- |
| Email delivery | Planned / partial | Register a production listener provider and verify credential, bounce, retry, and verification behavior |
| Slack and Telegram delivery | Planned | Implement and register concrete listener providers |
| Mobile push | Exploring | Choose provider protocol, credentials, token lifecycle, and privacy model |
| Monitoring integrations | Planned | Connect operational metrics to an external monitoring/alerting product |
| Mainnet deployment expansion | Planned | Production mainnet runbook, network configuration, keys, and rollout evidence beyond testnet |
| Index reconciliation and archival UI | Partial | Reconcile gaps and expose archival/search behavior fully across dashboard and APIs |

Plan status must be checked against the latest source and [ROADMAP.md](ROADMAP.md);
a module or test may exist before it is production-ready or registered by default.

## Integrator checklist

Before relying on NotifyChain:

1. Deploy and configure the listener for the intended Stellar network and contract
   IDs.
2. Confirm the provider registry contains every `notificationType` you will use.
3. Decide whether polling event notifications or durable SQLite scheduling is
   appropriate.
4. Add provider/recipient deduplication at the receiver when exactly-once
   processing is required.
5. Verify retry, dead-letter, archive, and purge retention settings.
6. Protect API credentials and webhook signing secrets.
7. Plan Soroban instance and entry TTL renewal.
8. Plan contract deployment migration and off-chain reconfiguration.
9. Run the relevant contract, listener, and dashboard tests for your provider
   and network changes.

## Source and guide index

- [Project README](../README.md)
- [Architecture Overview](../ARCHITECTURE_OVERVIEW.md)
- [Roadmap](ROADMAP.md)
- [Notification Flow](NOTIFICATION-FLOW.md)
- [Notification Lifecycle](../NOTIFICATION_LIFECYCLE.md)
- [Scheduled Notification State Transitions](SCHEDULED_NOTIFICATION_STATE_TRANSITIONS.md)
- [Notification Failure Recovery](../NOTIFICATION_FAILURE_RECOVERY.md)
- [Contract Storage Reference](CONTRACT_STORAGE_REFERENCE.md)
- [Contract Upgrade Migration Guide](CONTRACT_UPGRADE_MIGRATION_GUIDE.md)
- [Contract Event Reference](../CONTRACT_EVENT_REFERENCE.md)
- [Provider Extension Guide](NOTIFICATION_PROVIDER_EXTENSION_GUIDE.md)
- [Listener API](../listener/API.md)
- [Database Schema](DATABASE_SCHEMA.md)
