/**
 * Notification destination configuration types (issue #1107).
 *
 * Secrets (webhook signing secrets, API keys, bot tokens) are never returned
 * to the browser in plaintext. The API reports only whether a secret is set
 * and, optionally, its last four characters; a new value is sent only when
 * the user explicitly replaces it.
 */

export type DestinationKind =
  | 'discord'
  | 'webhook'
  | 'email'
  | 'console'
  | 'telegram'
  | 'slack'
  | 'unknown';

export type DestinationStatus = 'active' | 'inactive' | 'unconfigured';

export interface DestinationOverviewItem {
  id: string;
  kind: DestinationKind;
  /** Human-readable label; absent when the destination has no name. */
  label?: string | null;
  /** Contract scopes this destination is bound to, when known. */
  contractScopes?: string[] | null;
  status: DestinationStatus;
  /** Optional supporting detail such as the endpoint host. */
  detail?: string | null;
}

export interface DestinationOverviewResponse {
  destinations: DestinationOverviewItem[];
}

const KIND_LABELS: Record<DestinationKind, string> = {
  discord: 'Discord',
  webhook: 'Webhook',
  email: 'Email',
  console: 'Console',
  telegram: 'Telegram',
  slack: 'Slack',
  unknown: 'Other',
};

const STATUS_LABELS: Record<DestinationStatus, string> = {
  active: 'Active',
  inactive: 'Inactive',
  unconfigured: 'Not Configured',
};

export function destinationKindLabel(kind: DestinationKind): string {
  return KIND_LABELS[kind] ?? KIND_LABELS.unknown;
}

export function destinationStatusLabel(status: DestinationStatus): string {
  return STATUS_LABELS[status] ?? 'Unknown';
}

/**
 * Notification destination configuration types (issue #1107).
 *
 * Secrets (webhook signing secrets, API keys, bot tokens) are never returned
 * to the browser in plaintext. The API reports only whether a secret is set
 * and, optionally, its last four characters; a new value is sent only when
 * the user explicitly replaces it.
 */

export type DestinationProvider = 'webhook' | 'discord' | 'email' | 'telegram';

export type DestinationConnectionStatus =
  | 'connected'
  | 'not_configured'
  | 'error'
  | 'disabled';

/** Server-side view of a secret field: presence only, never the value. */
export interface SecretFieldState {
  isSet: boolean;
  /** Last four characters, for recognition only. */
  last4?: string;
}

export interface DestinationFieldDefinition {
  key: string;
  label: string;
  type: 'url' | 'email' | 'text';
  secret: boolean;
  required: boolean;
  placeholder?: string;
  help?: string;
}

export interface NotificationDestination {
  id: string;
  /** Server-assigned account/principal identifier owning this destination. */
  ownerId?: string;
  provider: DestinationProvider;
  displayName: string;
  enabled: boolean;
  status: DestinationConnectionStatus;
  /** Non-secret settings, keyed by field key. */
  settings: Record<string, string>;
  /** Secret settings, keyed by field key. */
  secrets: Record<string, SecretFieldState>;
  /** Most recent configuration or delivery error reported by the listener. */
  lastError?: string | null;
  /** Epoch milliseconds of the last test notification. */
  lastTestedAt?: number | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateDestinationInput {
  id?: string;
  provider: DestinationProvider;
  displayName?: string;
  enabled?: boolean;
  settings?: Record<string, string>;
  secrets?: Record<string, string>;
}

/**
 * Update payload. `secrets` contains only fields the user replaced; omitted
 * secrets are left unchanged server-side, and an empty string clears one.
 */
export interface DestinationUpdate {
  enabled: boolean;
  settings: Record<string, string>;
  secrets?: Record<string, string>;
}

export interface TestNotificationResult {
  success: boolean;
  message: string;
  latencyMs?: number;
}

/** Field-level validation errors keyed by field key (`_form` for global). */
export type DestinationValidationErrors = Record<string, string>;