/**
 * TypeScript mirror of the AutoShare contract's event definitions.
 *
 * Every constant, enum discriminant and layout below was transcribed from
 * `contract/contracts/hello-world/src/base/events.rs` (plus the channel events
 * in `contract/contracts/hello-world/src/base/channel.rs` and the nonce event
 * in `.../src/base/nonce.rs`). When the contract changes, change this file in
 * the same commit.
 *
 * Two facts drive every layout here:
 *
 * 1. `#[contractevent]` structs compile their CamelCase name to a snake_case
 *    Symbol in topic[0] (`AutoshareCreated` -> `autoshare_created`).
 * 2. Fields annotated `#[topic]` become indexed topics after the name topic,
 *    in declaration order; the remaining fields go into the event payload.
 *    `data_format = "single-value"` events publish exactly one ScVal payload;
 *    default (map) events publish an ScMap keyed by the field-name Symbols;
 *    events with no payload fields publish nothing.
 */

/** Schema version of the unsuffixed event names (see events.rs / #1122). */
export const EVENT_SCHEMA_VERSION = 1;

/** Suffix separator used by versioned event names (`<name>_v<N>`). */
export const EVENT_SCHEMA_VERSION_SUFFIX = '_v';

// ---------------------------------------------------------------------------
// Shared enums — wire format is the u32 discriminant
// ---------------------------------------------------------------------------

export const NotificationCategory = {
  Group: 0,
  Admin: 1,
  Financial: 2,
  Notification: 3,
  System: 4,
} as const;

export type NotificationCategoryName = keyof typeof NotificationCategory;

const CATEGORY_NAMES = Object.keys(NotificationCategory) as NotificationCategoryName[];

export function categoryFromU32(value: number): NotificationCategoryName | undefined {
  return CATEGORY_NAMES.find((name) => NotificationCategory[name] === value);
}

export const NotificationPriority = {
  Low: 0,
  Medium: 1,
  High: 2,
  Critical: 3,
} as const;

export type NotificationPriorityName = keyof typeof NotificationPriority;

const PRIORITY_NAMES = Object.keys(NotificationPriority) as NotificationPriorityName[];

export function priorityFromU32(value: number): NotificationPriorityName | undefined {
  return PRIORITY_NAMES.find((name) => NotificationPriority[name] === value);
}

export const AuditAction = {
  Created: 0,
  DeliveryAttempt: 1,
  DeliveryFailed: 2,
  Acknowledged: 3,
  Cancelled: 4,
  Expired: 5,
} as const;

export type AuditActionName = keyof typeof AuditAction;

const AUDIT_ACTION_NAMES = Object.keys(AuditAction) as AuditActionName[];

export function auditActionFromU32(value: number): AuditActionName | undefined {
  return AUDIT_ACTION_NAMES.find((name) => AuditAction[name] === value);
}

export const NonceOperation = {
  Pause: 0,
  Unpause: 1,
  TransferAdmin: 2,
  RevokeNotification: 3,
} as const;

export type NonceOperationName = keyof typeof NonceOperation;

const NONCE_OPERATION_NAMES = Object.keys(NonceOperation) as NonceOperationName[];

export function nonceOperationFromU32(value: number): NonceOperationName | undefined {
  return NONCE_OPERATION_NAMES.find((name) => NonceOperation[name] === value);
}

/** Delivery channel codes carried by `channel_preference_updated` payloads. */
export const DeliveryChannel = {
  Wallet: 0,
  Email: 1,
  InApp: 2,
} as const;

export type DeliveryChannelName = keyof typeof DeliveryChannel;

// ---------------------------------------------------------------------------
// Layout descriptions
// ---------------------------------------------------------------------------

export interface TopicField {
  /**
   * Rust field name. The reserved names `category` and `priority` mark the
   * trailing enum topics every standard event carries.
   */
  name: string;
  /** Value encoding of the topic; omitted for the reserved enum topics. */
  type?: 'address' | 'bytes32' | 'enum';
  /** Which enum a `type: 'enum'` topic carries. */
  enum?: 'audit-action' | 'nonce-operation';
}

export type PayloadField = {
  name: string;
  type: 'address' | 'bytes32' | 'bytes32-vec' | 'bool' | 'string' | 'u32' | 'u64' | 'i64' | 'i128';
};

export type EventPayload =
  | { kind: 'none' }
  | { kind: 'single'; field: PayloadField }
  | { kind: 'map'; fields: PayloadField[] };

export interface EventLayout {
  /** Topics after the implicit name topic, in `#[topic]` declaration order. */
  topics: TopicField[];
  payload: EventPayload;
}

const categoryPriority: TopicField[] = [{ name: 'category' }, { name: 'priority' }];

/**
 * Layouts for every v1 event the AutoShare contract emits, keyed by the
 * snake_case name Symbol published in topic[0].
 *
 * Quirks worth calling out (they are all visible in the Rust source):
 * - `channel_subscribed` / `channel_unsubscribed` carry a category topic but
 *   no priority topic (see base/channel.rs).
 * - `nonce_consumed` carries neither category nor priority (see base/nonce.rs).
 * - `notification_revoked`, `category_registered`, `contract_paused` and
 *   `contract_unpaused` publish topics only (no payload).
 * - `withdrawal.amount` is an i128 stroop amount — decode losslessly as a
 *   string or BigInt, never Number.
 */
export const EVENT_LAYOUTS: Record<string, EventLayout> = {
  // Group lifecycle
  autoshare_created: { topics: [{ name: 'creator', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'id', type: 'bytes32' } } },
  autoshare_updated: { topics: [{ name: 'updater', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'id', type: 'bytes32' } } },
  group_deactivated: { topics: [{ name: 'creator', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'id', type: 'bytes32' } } },
  group_activated: { topics: [{ name: 'creator', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'id', type: 'bytes32' } } },

  // Admin / system
  category_registered: { topics: [{ name: 'admin', type: 'address' }, ...categoryPriority], payload: { kind: 'none' } },
  contract_paused: { topics: [{ name: 'admin', type: 'address' }, ...categoryPriority], payload: { kind: 'none' } },
  contract_unpaused: { topics: [{ name: 'admin', type: 'address' }, ...categoryPriority], payload: { kind: 'none' } },
  admin_transferred: { topics: [{ name: 'old_admin', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'new_admin', type: 'address' } } },
  authorization_failure: { topics: [{ name: 'caller', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'action', type: 'string' } } },
  network_config_initialized: { topics: [{ name: 'admin', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'network_id', type: 'bytes32' } } },

  // Financial
  withdrawal: {
    topics: [{ name: 'token', type: 'address' }, { name: 'recipient', type: 'address' }, ...categoryPriority],
    payload: { kind: 'single', field: { name: 'amount', type: 'i128' } },
  },

  // Ownership transfer (#367)
  ownership_transfer_initiated: { topics: [{ name: 'previous_owner', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'pending_owner', type: 'address' } } },
  ownership_transferred: { topics: [{ name: 'previous_owner', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'new_owner', type: 'address' } } },

  // Notification lifecycle
  notification_scheduled: {
    topics: [{ name: 'creator', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'notification_id', type: 'bytes32' }, { name: 'payload_version', type: 'u32' }] },
  },
  notification_expired: { topics: [{ name: 'notification_id', type: 'bytes32' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'expires_at', type: 'u64' } } },
  scheduled_notification_cancelled: { topics: [{ name: 'caller', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'notification_id', type: 'bytes32' } } },
  notification_delivered: {
    topics: [{ name: 'notification_id', type: 'bytes32' }, { name: 'delivered_by', type: 'address' }, ...categoryPriority],
    payload: { kind: 'single', field: { name: 'delivered_at', type: 'u64' } },
  },
  notification_recalled: {
    topics: [{ name: 'notification_id', type: 'bytes32' }, { name: 'recalled_by', type: 'address' }, ...categoryPriority],
    payload: { kind: 'single', field: { name: 'recalled_at', type: 'u64' } },
  },
  notification_revoked: {
    topics: [{ name: 'notification_id', type: 'bytes32' }, { name: 'revoked_by', type: 'address' }, ...categoryPriority],
    payload: { kind: 'none' },
  },
  notification_extended: {
    topics: [{ name: 'notification_id', type: 'bytes32' }, { name: 'caller', type: 'address' }, ...categoryPriority],
    payload: { kind: 'single', field: { name: 'new_expires_at', type: 'u64' } },
  },
  task_deadline_extended: {
    topics: [{ name: 'notification_id', type: 'bytes32' }, { name: 'creator', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'old_deadline', type: 'u64' }, { name: 'new_deadline', type: 'u64' }] },
  },
  notification_acknowledged: {
    topics: [{ name: 'notification_id', type: 'bytes32' }, { name: 'acknowledger', type: 'address' }, ...categoryPriority],
    payload: { kind: 'single', field: { name: 'timestamp', type: 'u64' } },
  },
  subscription_cancelled: {
    topics: [{ name: 'group_id', type: 'bytes32' }, { name: 'subscriber', type: 'address' }, ...categoryPriority],
    payload: { kind: 'single', field: { name: 'cancelled_at', type: 'u64' } },
  },
  notification_accessed: {
    topics: [{ name: 'notification_id', type: 'bytes32' }, { name: 'accessor', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'accessed_at', type: 'u64' }] },
  },
  notification_archived: {
    topics: [{ name: 'notification_id', type: 'bytes32' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'archived_at', type: 'u64' }, { name: 'archive_reason', type: 'string' }] },
  },

  // Batch
  batch_notifications_created: {
    topics: [{ name: 'creator', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'count', type: 'u32' }, { name: 'ids', type: 'bytes32-vec' }] },
  },
  batch_processing_completed: {
    topics: [{ name: 'batch_id', type: 'bytes32' }, ...categoryPriority],
    payload: { kind: 'single', field: { name: 'processed_count', type: 'u32' } },
  },

  // Audit log
  audit_record_appended: {
    topics: [
      { name: 'notification_id', type: 'bytes32' },
      { name: 'action', type: 'enum', enum: 'audit-action' },
      ...categoryPriority,
    ],
    payload: { kind: 'map', fields: [{ name: 'seq', type: 'u64' }, { name: 'actor', type: 'address' }] },
  },

  // Preferences
  channel_preference_updated: {
    topics: [{ name: 'recipient', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'channel', type: 'u32' }, { name: 'enabled', type: 'bool' }, { name: 'updated_at', type: 'u64' }] },
  },

  // Limits / schema / reputation / templates
  schema_version_set: {
    topics: [{ name: 'admin', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'schema_version', type: 'u32' }, { name: 'previous_version', type: 'u32' }] },
  },
  notification_limits_configured: {
    topics: [{ name: 'admin', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'max_payload_size', type: 'u32' }, { name: 'max_expiration_seconds', type: 'u64' }, { name: 'min_expiration_seconds', type: 'u64' }, { name: 'max_batch_size', type: 'u32' }] },
  },
  reputation_updated: {
    topics: [{ name: 'sender', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'new_score', type: 'i64' }, { name: 'successful_count', type: 'u32' }, { name: 'failed_count', type: 'u32' }] },
  },
  reputation_tier_changed: {
    topics: [{ name: 'sender', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'old_tier', type: 'u32' }, { name: 'new_tier', type: 'u32' }, { name: 'reputation_score', type: 'i64' }] },
  },
  template_registered: { topics: [{ name: 'owner', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'template_id', type: 'bytes32' } } },
  template_updated: { topics: [{ name: 'owner', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'template_id', type: 'bytes32' } } },

  // Storage lifecycle / migration / correlation
  records_cleaned_up: { topics: [{ name: 'admin', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'removed_count', type: 'u32' } } },
  storage_migration_started: {
    topics: [{ name: 'admin', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'from_version', type: 'u32' }, { name: 'to_version', type: 'u32' }] },
  },
  storage_migration_completed: {
    topics: [{ name: 'admin', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'from_version', type: 'u32' }, { name: 'to_version', type: 'u32' }, { name: 'migrated_at', type: 'u64' }] },
  },
  operation_correlated: {
    topics: [{ name: 'correlation_id', type: 'bytes32' }, ...categoryPriority],
    payload: { kind: 'single', field: { name: 'operation', type: 'string' } },
  },

  // Nonce replay protection (#1126)
  nonce_consumed: {
    topics: [{ name: 'signer', type: 'address' }, { name: 'operation', type: 'enum', enum: 'nonce-operation' }],
    payload: { kind: 'map', fields: [{ name: 'nonce', type: 'u64' }] },
  },

  // Channels (base/channel.rs)
  channel_created: { topics: [{ name: 'creator', type: 'address' }, ...categoryPriority], payload: { kind: 'single', field: { name: 'channel_id', type: 'bytes32' } } },
  channel_subscribed: {
    topics: [{ name: 'channel_id', type: 'bytes32' }, { name: 'subscriber', type: 'address' }, { name: 'category' }],
    payload: { kind: 'single', field: { name: 'subscriber_count', type: 'u32' } },
  },
  channel_unsubscribed: {
    topics: [{ name: 'channel_id', type: 'bytes32' }, { name: 'subscriber', type: 'address' }, { name: 'category' }],
    payload: { kind: 'single', field: { name: 'subscriber_count', type: 'u32' } },
  },
  batch_subscribe_completed: {
    topics: [{ name: 'subscriber', type: 'address' }, ...categoryPriority],
    payload: { kind: 'map', fields: [{ name: 'succeeded', type: 'u32' }, { name: 'failed', type: 'u32' }] },
  },
};

/** Event names covered by the layouts above (sorted for stable iteration). */
export const SUPPORTED_EVENT_NAMES: readonly string[] = Object.keys(EVENT_LAYOUTS).sort();
