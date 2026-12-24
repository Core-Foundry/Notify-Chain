/**
 * Event group catalog (#1318).
 *
 * Maps known contract event names to the metadata used for aggregation:
 * the emitting contract method (trigger method documented in
 * EVENT_CATALOG.md) and the notification category taxonomy from the
 * notification-type-filtering spec (Group / Admin / Financial /
 * Notification / System). Keys are the on-chain base event names in
 * snake_case; `_v<N>` schema-version suffixes (#1122) are stripped before
 * lookup so versioned events aggregate with their base group.
 *
 * TaskBounty contract events do not carry the category/priority topic
 * wrapper, so their entries have `category: null`; aggregating those
 * events by category reports them through the unmapped bucket rather than
 * guessing a category.
 */

import { parseEventSchemaVersion } from '../utils/event-schema-version';

export type EventGroupCategory = 'group' | 'admin' | 'financial' | 'notification' | 'system';

export interface EventGroupDefinition {
  /** Notification category for the event, when the contract emits one. */
  category: EventGroupCategory | null;
  /** Contract method that triggers the event, when documented. */
  contractMethod: string | null;
}

const AUTO_SHARE_EVENTS: Record<string, EventGroupDefinition> = {
  autoshare_created: { category: 'group', contractMethod: 'create' },
  autoshare_updated: { category: 'group', contractMethod: 'update_members' },
  group_deactivated: { category: 'group', contractMethod: 'deactivate_group' },
  group_activated: { category: 'group', contractMethod: 'activate_group' },
  contract_paused: { category: 'admin', contractMethod: 'pause' },
  contract_unpaused: { category: 'admin', contractMethod: 'unpause' },
  admin_transferred: { category: 'admin', contractMethod: 'transfer_admin' },
  authorization_failure: { category: 'admin', contractMethod: null },
  category_registered: { category: 'admin', contractMethod: null },
  channel_preference_updated: { category: 'admin', contractMethod: null },
  channel_created: { category: 'admin', contractMethod: null },
  withdrawal: { category: 'financial', contractMethod: 'withdraw' },
  reputation_updated: { category: 'financial', contractMethod: null },
  reputation_tier_changed: { category: 'financial', contractMethod: null },
  notification_scheduled: { category: 'notification', contractMethod: 'schedule_notification' },
  notification_expired: { category: 'notification', contractMethod: 'expire_notification' },
  scheduled_notification_cancelled: {
    category: 'notification',
    contractMethod: 'cancel_notification',
  },
  notification_revoked: { category: 'notification', contractMethod: 'revoke_notification' },
  notification_delivered: { category: 'notification', contractMethod: null },
  notification_recalled: { category: 'notification', contractMethod: null },
  notification_extended: { category: 'notification', contractMethod: null },
  notification_acknowledged: { category: 'notification', contractMethod: null },
  notification_accessed: { category: 'notification', contractMethod: null },
  notification_archived: { category: 'notification', contractMethod: null },
  subscription_cancelled: { category: 'notification', contractMethod: null },
  channel_subscribed: { category: 'notification', contractMethod: null },
  channel_unsubscribed: { category: 'notification', contractMethod: null },
  batch_notifications_created: { category: 'system', contractMethod: null },
  batch_processing_completed: { category: 'system', contractMethod: null },
  audit_record_appended: { category: 'system', contractMethod: null },
  ownership_transfer_initiated: { category: 'system', contractMethod: null },
  ownership_transferred: { category: 'system', contractMethod: null },
  notification_limits_configured: { category: 'system', contractMethod: null },
  schema_version_set: { category: 'system', contractMethod: null },
  channel_metadata_updated: { category: 'system', contractMethod: null },
  template_registered: { category: 'system', contractMethod: null },
  template_updated: { category: 'system', contractMethod: null },
};

/**
 * TaskBounty events emit two symbol topics (`task`/`created`,
 * `work`/`submit`, `sub`/`approved`), so their resolved name may arrive as
 * either the composite `task_created` form or the bare first topic.
 */
const TASK_BOUNTY_EVENTS: Record<string, EventGroupDefinition> = {
  task_created: { category: null, contractMethod: 'create_task' },
  work_submitted: { category: null, contractMethod: 'submit_work' },
  submission_approved: { category: null, contractMethod: 'approve_submission' },
  // Two-symbol topic aliases: the composite formed from topic[0]/topic[1]
  // (`work`/`submit`, `sub`/`approved`) rather than the documented past-tense
  // event name. Both spellings resolve to the same group.
  work_submit: { category: null, contractMethod: 'submit_work' },
  sub_approved: { category: null, contractMethod: 'approve_submission' },
};

export const EVENT_GROUP_CATALOG: Readonly<Record<string, EventGroupDefinition>> = {
  ...AUTO_SHARE_EVENTS,
  ...TASK_BOUNTY_EVENTS,
};

/** Reason codes reported for events that cannot be placed in a group. */
export const EventGroupUnmappedReason = {
  MissingEventName: 'missing_event_name',
  EventNotInCatalog: 'event_not_in_catalog',
  MethodNotAvailable: 'method_not_available',
  CategoryNotAvailable: 'category_not_available',
} as const;

export type EventGroupUnmappedReason =
  (typeof EventGroupUnmappedReason)[keyof typeof EventGroupUnmappedReason];

function normalizeName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (trimmed.length === 0) return null;
  const lower = trimmed.toLowerCase();
  const { baseEventName } = parseEventSchemaVersion(lower);
  return baseEventName ?? lower;
}

/**
 * Resolve the group metadata for one event. Returns `null` when no catalog
 * entry matches — callers must treat that as unsupported metadata and count
 * the event in the unmapped bucket instead of dropping it (#1318).
 *
 * @param eventName  Decoded event name (topic 0), when available.
 * @param topic      Formatted topic strings; `topic[0]`/`topic[1]` are used
 *                   to reconstruct composite names for two-symbol events.
 */
export function resolveEventGroup(
  eventName: string | null,
  topic: readonly string[] = [],
): EventGroupDefinition | null {
  const primary = normalizeName(eventName) ?? normalizeName(topic[0]);
  if (primary) {
    const direct = EVENT_GROUP_CATALOG[primary];
    if (direct) return direct;
  }

  const first = normalizeName(topic[0]);
  const second = normalizeName(topic[1]);
  if (first && second) {
    const composite = EVENT_GROUP_CATALOG[`${first}_${second}`];
    if (composite) return composite;
  }

  return null;
}
