/**
 * Decodes raw Soroban contract events (RPC `topic` + `value` ScVals) into
 * typed application-level objects.
 *
 * The input shape matches what `rpc.Server.getEvents` (and the NotifyChain
 * listener's subscriber) hands you per event:
 *
 *   topic: StellarSDK.xdr.ScVal[]  — topic[0] is the event-name Symbol
 *   value: StellarSDK.xdr.ScVal   — the payload (single value, map, or void)
 *
 * Decoding rules mirror the contract source:
 *   - `#[contractevent(data_format = "single-value")]` events publish exactly
 *     one payload ScVal.
 *   - default `#[contractevent]` events publish an ScMap keyed by field-name
 *     Symbols. Unknown keys are ignored so additive payload changes (#1122)
 *     stay backward compatible.
 *   - events with no payload fields publish topics only; `value` decodes to
 *     undefined.
 *   - enums travel as u32 discriminants, both in topics and payloads.
 *   - u64/i64/i128 payloads decode through `scValToNative` and arrive as
 *     BigInt. Amounts are returned as decimal strings; timestamps as Numbers
 *     when the value is a safe integer.
 */

import * as StellarSDK from '@stellar/stellar-sdk';
import {
  EVENT_LAYOUTS,
  EVENT_SCHEMA_VERSION,
  auditActionFromU32,
  categoryFromU32,
  nonceOperationFromU32,
  priorityFromU32,
  type NotificationCategoryName,
  type NotificationPriorityName,
} from './contract-events';

const VERSIONED_NAME = /^(.+)_v([1-9]\d{0,5})$/;

export interface RawContractEvent {
  topic: StellarSDK.xdr.ScVal[];
  value: StellarSDK.xdr.ScVal;
}

export interface DecodedContractEvent {
  /** Event name exactly as published in topic[0] (may carry a `_vN` suffix). */
  eventName: string;
  /** Event name without the `_vN` schema suffix. */
  baseEventName: string;
  /** Event schema version derived from the name (unsuffixed => 1). */
  schemaVersion: number;
  /**
   * False when the event name has no layout in the registry — including
   * future schema versions this package cannot yet read. Callers should
   * log-and-skip those rather than guessing at field positions.
   */
  supported: boolean;
  /** Resolved category label, when the event carries a category topic. */
  category?: NotificationCategoryName;
  /** Resolved priority label, when the event carries a priority topic. */
  priority?: NotificationPriorityName;
  /** Topic and payload fields, keyed by their Rust field names. */
  fields: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// ScVal -> JavaScript primitives
// ---------------------------------------------------------------------------

const scv = StellarSDK.xdr.ScValType;

/** Renders 32-byte identifiers as 0x-prefixed lowercase hex. */
function bytesToHex(bytes: Buffer | Uint8Array): string {
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

/** Normalises a `scValToNative` result into JSON-friendly values. */
function normalizeNative(native: unknown): unknown {
  if (typeof native === 'bigint') {
    // Keep exactness for i128 amounts and large u64s; collapse safe integers
    // (timestamps, seq numbers) to plain numbers for ergonomics.
    const asNumber = Number(native);
    return Number.isSafeInteger(asNumber) ? asNumber : native.toString();
  }
  if (typeof native === 'number' || typeof native === 'string' || typeof native === 'boolean') {
    return native;
  }
  if (Buffer.isBuffer(native) || native instanceof Uint8Array) {
    return bytesToHex(native as Buffer);
  }
  if (Array.isArray(native)) {
    return native.map(normalizeNative);
  }
  if (native !== null && typeof native === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(native as Record<string, unknown>)) {
      out[key] = normalizeNative(value);
    }
    return out;
  }
  return native;
}

/** Reads one ScVal into a plain JavaScript value. Never throws. */
function readScVal(val: StellarSDK.xdr.ScVal): unknown {
  try {
    switch (val.switch()) {
      case scv.scvSymbol():
        return val.sym().toString();
      case scv.scvString():
        return val.str().toString();
      case scv.scvAddress():
        // ScAddress#toString returns the strkey (G.../C...) form.
        return val.address().toString();
      case scv.scvBytes():
        return bytesToHex(val.bytes() as Buffer);
      case scv.scvVoid():
      case scv.scvBool():
      case scv.scvU32():
      case scv.scvI32():
      case scv.scvU64():
      case scv.scvI64():
      case scv.scvU128():
      case scv.scvI128():
      case scv.scvVec():
      case scv.scvMap():
        return normalizeNative(StellarSDK.scValToNative(val));
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Schema-version aware name handling
// ---------------------------------------------------------------------------

export interface EventNameInfo {
  baseEventName: string;
  schemaVersion: number;
}

/** Mirrors listener/src/utils/event-schema-version.ts — never throws. */
export function parseEventName(raw: unknown): EventNameInfo {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { baseEventName: '', schemaVersion: EVENT_SCHEMA_VERSION };
  }
  const match = VERSIONED_NAME.exec(raw);
  if (!match) {
    return { baseEventName: raw, schemaVersion: EVENT_SCHEMA_VERSION };
  }
  return { baseEventName: match[1], schemaVersion: Number(match[2]) };
}

// ---------------------------------------------------------------------------
// Core decoder
// ---------------------------------------------------------------------------

function readTopicNumber(topic: StellarSDK.xdr.ScVal): number | undefined {
  const decoded = readScVal(topic);
  return typeof decoded === 'number' ? decoded : undefined;
}

function readMapPayload(value: StellarSDK.xdr.ScVal): Record<string, unknown> | undefined {
  try {
    if (value.switch() !== scv.scvMap()) {
      return undefined;
    }
    const out: Record<string, unknown> = {};
    for (const entry of value.map() as StellarSDK.xdr.ScMapEntry[]) {
      const key = readScVal(entry.key());
      out[String(key)] = readScVal(entry.val());
    }
    return out;
  } catch {
    return undefined;
  }
}

/**
 * Decodes one raw contract event.
 *
 * Returns `{ supported: false, fields: {} }` (plus the parsed name and schema
 * version) for events whose layout this package does not know — including
 * future schema versions it cannot yet read. Callers should log-and-skip those
 * rather than guessing at field positions.
 */
export function decodeContractEvent(event: RawContractEvent): DecodedContractEvent {
  const rawName = readScVal(event.topic[0]);
  const { baseEventName, schemaVersion } = parseEventName(rawName);
  const eventName = typeof rawName === 'string' ? rawName : '';

  const layout = EVENT_LAYOUTS[baseEventName];
  if (!layout) {
    return { eventName, baseEventName, schemaVersion, supported: false, fields: {} };
  }

  const fields: Record<string, unknown> = {};
  let category: NotificationCategoryName | undefined;
  let priority: NotificationPriorityName | undefined;

  // Topics after the name topic, in #[topic] declaration order.
  const topics = event.topic.slice(1);
  layout.topics.forEach((field, index) => {
    const topic = topics[index];
    if (!topic) {
      return;
    }
    if (field.name === 'category') {
      category = categoryFromU32(readTopicNumber(topic) ?? -1);
      fields['category'] = readTopicNumber(topic);
      return;
    }
    if (field.name === 'priority') {
      priority = priorityFromU32(readTopicNumber(topic) ?? -1);
      fields['priority'] = readTopicNumber(topic);
      return;
    }
    if (field.type === 'enum') {
      const discriminant = readTopicNumber(topic);
      fields[field.name] =
        field.enum === 'audit-action'
          ? { discriminant, action: discriminant !== undefined ? auditActionFromU32(discriminant) : undefined }
          : { discriminant, operation: discriminant !== undefined ? nonceOperationFromU32(discriminant) : undefined };
      return;
    }    fields[field.name] = readScVal(topic);
  });

  // Payload.
  switch (layout.payload.kind) {
    case 'none':
      break;
    case 'single': {
      const decoded = readScVal(event.value);
      if (layout.payload.field.type === 'i128') {
        // Amounts must stay lossless — emit the decimal string form.
        fields[layout.payload.field.name] =
          typeof decoded === 'string' ? decoded : decoded === undefined ? undefined : String(decoded);
      } else {
        fields[layout.payload.field.name] = decoded;
      }
      break;
    }
    case 'map': {
      const map = readMapPayload(event.value);
      if (map) {
        for (const [key, value] of Object.entries(map)) {
          // Additive payload keys the contract adds later are kept verbatim;
          // unknown keys never overwrite the documented field set.
          if (!(key in fields)) {
            fields[key] = value;
          }
        }
      }
      break;
    }
  }

  const decoded: DecodedContractEvent = {
    eventName,
    baseEventName,
    schemaVersion,
    supported: true,
    fields,
  };
  if (category) decoded.category = category;
  if (priority) decoded.priority = priority;
  return decoded;
}

// ---------------------------------------------------------------------------
// Typed views over the hot-path events
// ---------------------------------------------------------------------------

function expectDecoded(event: RawContractEvent, expected: string): DecodedContractEvent {
  const decoded = decodeContractEvent(event);
  if (decoded.supported === false || decoded.baseEventName !== expected) {
    throw new TypeError(`expected a ${expected} event, got ${JSON.stringify(decoded.eventName)}`);
  }
  return decoded;
}

export interface ScheduledNotificationAppEvent {
  creator: string;
  notificationId: string;
  payloadVersion: number;
  category?: NotificationCategoryName;
  priority?: NotificationPriorityName;
}

/** `notification_scheduled` — map payload: `notification_id`, `payload_version`. */
export function decodeNotificationScheduled(event: RawContractEvent): ScheduledNotificationAppEvent {
  const decoded = expectDecoded(event, 'notification_scheduled');
  // Topic and payload fields stay keyed by their Rust field names so the
  // decoded object is diffable against events.rs.
  const creator = decoded.fields['creator'];
  const notificationId = decoded.fields['notification_id'];
  const payloadVersion = decoded.fields['payload_version'];
  if (creator === undefined || notificationId === undefined || payloadVersion === undefined) {
    throw new TypeError('notification_scheduled is missing creator, notification_id or payload_version');
  }
  return {
    creator: creator as string,
    notificationId: notificationId as string,
    payloadVersion: payloadVersion as number,
    category: decoded.category,
    priority: decoded.priority,
  };
}

export interface WithdrawalAppEvent {
  token: string;
  recipient: string;
  amount: string;
  category?: NotificationCategoryName;
  priority?: NotificationPriorityName;
}

/** `withdrawal` — single-value i128 payload, decoded as a decimal string. */
export function decodeWithdrawal(event: RawContractEvent): WithdrawalAppEvent {
  const decoded = expectDecoded(event, 'withdrawal');
  const { token, recipient, amount } = decoded.fields;
  if (token === undefined || recipient === undefined || amount === undefined) {
    throw new TypeError('withdrawal is missing token, recipient or amount');
  }
  return { token: token as string, recipient: recipient as string, amount: amount as string, category: decoded.category, priority: decoded.priority };
}

export interface AuditRecordAppEvent {
  notificationId: string;
  action: string;
  seq: number;
  actor: string;
  category?: NotificationCategoryName;
  priority?: NotificationPriorityName;
}

/** `audit_record_appended` — enum topic plus a `seq`/`actor` map payload. */
export function decodeAuditRecordAppended(event: RawContractEvent): AuditRecordAppEvent {
  const decoded = expectDecoded(event, 'audit_record_appended');
  const rawAction = decoded.fields['action'] as { discriminant?: number; action?: string } | undefined;
  const { seq, actor } = decoded.fields;
  const notificationId = decoded.fields['notification_id'];
  if (notificationId === undefined || rawAction?.action === undefined || seq === undefined || actor === undefined) {
    throw new TypeError('audit_record_appended is missing notification_id, action, seq or actor');
  }
  return {
    notificationId: notificationId as string,
    action: rawAction.action,
    seq: seq as number,
    actor: actor as string,
    category: decoded.category,
    priority: decoded.priority,
  };
}

export interface BatchNotificationsAppEvent {
  creator: string;
  count: number;
  notificationIds: string[];
  category?: NotificationCategoryName;
  priority?: NotificationPriorityName;
}

/** `batch_notifications_created` — map payload containing a `Vec<BytesN<32>>`. */
export function decodeBatchNotificationsCreated(event: RawContractEvent): BatchNotificationsAppEvent {
  const decoded = expectDecoded(event, 'batch_notifications_created');
  const creator = decoded.fields['creator'];
  const count = decoded.fields['count'];
  const ids = decoded.fields['ids'];
  if (creator === undefined || count === undefined || !Array.isArray(ids)) {
    throw new TypeError('batch_notifications_created is missing creator, count or ids');
  }
  return {
    creator: creator as string,
    count: count as number,
    notificationIds: ids as string[],
    category: decoded.category,
    priority: decoded.priority,
  };
}
