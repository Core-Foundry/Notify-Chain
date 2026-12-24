/**
 * Lifecycle status of a scheduled notification, derived from on-chain events.
 *
 * - `active`   – notification is scheduled and has not yet expired or been revoked.
 * - `expired`  – the notification's TTL elapsed and it was reaped on-chain
 *                (NotificationExpired event received).
 * - `revoked`  – the notification was explicitly revoked before its TTL elapsed
 *                (NotificationRevoked event received).
 *
 * Non-notification events (group lifecycle, admin, financial) carry `undefined`.
 */
export type NotificationLifecycleStatus = 'active' | 'expired' | 'revoked';

/**
 * The set of event names that represent a notification status transition.
 * Receiving one of these events means the notification identified by
 * `relatedNotificationId` has moved to the corresponding `notificationStatus`.
 */
export const NOTIFICATION_STATUS_EVENTS: Record<string, NotificationLifecycleStatus> = {
  notification_scheduled: 'active',
  notification_expired: 'expired',
  notification_revoked: 'revoked',
  // Issue #372: subscription preference updates produce their own event type.
  // subscription_updated is not a lifecycle transition (no status to hydrate)
  // but registering it here ensures the dashboard recognises the event name
  // and can filter/display it correctly.
};

/**
 * The set of recognised subscription-related event names.
 * Unlike notification lifecycle events these do not carry a status value —
 * they are emitted purely to signal that a user's preference record changed.
 */
export const SUBSCRIPTION_EVENT_NAMES = ['subscription_updated'] as const;

export type SubscriptionEventName = (typeof SUBSCRIPTION_EVENT_NAMES)[number];

/**
 * Schema identifier for a contract event payload (#1349).
 *
 * Downstream consumers use this to determine the structure expected for
 * `BlockchainEvent.value` (and the event's topic layout) without having to
 * guess from `eventName` alone. The identifier is stable for a given payload
 * structure and changes whenever that structure changes, so consumers can
 * distinguish schema revisions.
 *
 * Known identifiers (see the event schema documentation for the full list):
 * - `notification.v1` – notification scheduled/expired/revoked payloads
 * - `subscription.v1` – subscription preference update payloads
 * - `group.v1`        – group lifecycle payloads
 * - `admin.v1`        – admin action payloads
 * - `financial.v1`    – financial payloads
 *
 * Legacy events emitted before schema identification was introduced omit this
 * field; consumers must treat `undefined` as the legacy (v0) structure.
 */
export type EventSchemaId = string;

/**
 * Schema version of a contract event payload (#1349).
 *
 * A monotonically increasing integer that is bumped whenever the payload
 * structure for a given event type changes. It is redundant with the suffix of
 * `schemaId` but is provided as a convenient numeric comparison for consumers
 * that need to branch on schema revisions.
 *
 * Legacy events that omit `schemaId` also omit `schemaVersion`; consumers
 * should treat `undefined` as version `0`.
 */
export type EventSchemaVersion = number;

export interface BlockchainEvent {
  eventId: string;
  contractAddress: string;
  eventName: string | null;
  ledger: number;
  type: string;
  topic: string[];
  value: string;
  txHash?: string;
  receivedAt: number;
  /**
   * Schema identifier describing the structure of this event's payload
   * (#1349). Optional for backward compatibility: legacy events emitted
   * before schema identification was added do not carry it, and consumers
   * must fall back to the legacy (v0) structure in that case.
   */
  schemaId?: EventSchemaId;
  /**
   * Numeric schema version for this event's payload (#1349). Optional for
   * backward compatibility; `undefined` means legacy version `0`.
   */
  schemaVersion?: EventSchemaVersion;
  /**
   * Lifecycle status of this notification. Populated for notification lifecycle
   * events (`notification_scheduled`, `notification_expired`,
   * `notification_revoked`). Undefined for all other event types including
   * `subscription_updated`.
   */
  notificationStatus?: NotificationLifecycleStatus;
  /**
   * For status-transition events (`notification_expired`, `notification_revoked`),
   * the `eventId` of the originating `notification_scheduled` event whose status
   * this event updates. Used by the cache-invalidation layer to patch the
   * matching cached entry in-place.
   */
  relatedNotificationId?: string;
  /** Whether the user has seen/read this notification. Default: false */
  read?: boolean;
}

/**
 * UI filter status for the notification search bar.
 *
 * - `all`    – show all notifications regardless of read state.
 * - `read`   – show only notifications the user has already seen.
 * - `unread` – show only notifications the user has not yet seen.
 */
export type NotificationStatus = 'all' | 'read' | 'unread';
/** Read/unread filter used by the notification search UI. */
/** Read/unread filter for Event Explorer notification lists (not delivery status). */
export type NotificationReadFilter = 'all' | 'read' | 'unread';

/**
 * Sort options for the notification list (#495).
 *
 * - `newest`          – most recently received first (default)
 * - `oldest`          – earliest received first
 * - `priority`        – events with the highest scheduling priority first
 * - `delivery_status` – group by delivery status (active → expired → revoked → undefined)
 */
export type NotificationSortOption = 'newest' | 'oldest' | 'priority' | 'delivery_status';

export interface EventFilters {
  search: string;
  contractAddress: string;
  eventType: string;
  /**
   * Event category filter (#1278): presentation category such as
   * "Notification", "Group", "Admin", "Financial" or "System".
   * "all" disables the filter.
   */
  category: string;
  status: NotificationReadFilter;
  dateFrom: string; // ISO date string "YYYY-MM-DD" or ""
  dateTo: string; // ISO date string "YYYY-MM-DD" or ""
  txHash?: string;
  /** Active sort order for the notification list (#495). Defaults to "newest". */
  sortBy?: NotificationSortOption;
  /**
   * Selected event topics to filter by (#1155). An event matches when its
   * `topic` array contains at least one of these values. Empty means no
   * topic filtering is applied.
   */
  topics?: string[];
}
