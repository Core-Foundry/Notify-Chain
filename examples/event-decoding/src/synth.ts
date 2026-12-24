/**
 * Builds synthetic Soroban events offline.
 *
 * Each builder mirrors one `#[contractevent]` struct from the contract and
 * publishes its topics/payload with the same ScVal encodings the Soroban
 * runtime produces:
 *
 *   name topic      -> scvSymbol("snake_case_name")
 *   Address topic   -> scvAddress(Address.fromString(...).toScAddress())
 *   BytesN<32>      -> scvBytes(32-byte buffer)
 *   enum topic       -> scvU32(discriminant)
 *   u64 payload      -> scvU64(Uint64(BigInt))
 *   i128 payload     -> scvI128 via nativeToScVal(amount, { type: 'i128' })
 *   map payload      -> scvMap([ScMapEntry { key: scvSymbol(field), val }])
 *   Vec<BytesN<32>>  -> scvVec([scvBytes(...), ...])
 *
 * Running the decoder against these builders is what makes the examples
 * reproducible: everything runs locally, no network or contract needed.
 */

import * as StellarSDK from '@stellar/stellar-sdk';
import {
  AuditAction,
  NotificationCategory,
  NotificationPriority,
  NonceOperation,
} from './contract-events';
import type { RawContractEvent } from './decode';

const { xdr } = StellarSDK;

/** Sample addresses (well-formed Stellar strkeys; not real accounts). */
export const SAMPLE = {
  creator: 'GBVZR3XKFV6KCXOQQKTQJVQPXJRP3KZMZBXHTF4XLVKXMFKZPZXDTUA',
  admin: 'GDKZXR2MHKPZAJQXOYHKWJNRPEZKMGKGLLXGFMRQVEFWLXOHZN7XQPLA',
  actor: 'GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGZGPXVTRLEF3P6ENXQMFBW',
  token: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
} as const;

function symbolTopic(name: string): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvSymbol(name);
}

function addressTopic(address: string): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvAddress(StellarSDK.Address.fromString(address).toScAddress());
}

function bytes32Topic(hexOrBytes: string): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvBytes(Buffer.from(hexOrBytes.replace(/^0x/, ''), 'hex'));
}

function enumTopic(discriminant: number): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvU32(discriminant);
}

function u32Value(value: number): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvU32(value);
}

function boolValue(value: boolean): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvBool(value);
}

function stringValue(value: string): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvString(Buffer.from(value, 'utf8'));
}

function u64Value(value: number | bigint): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvU64(new xdr.Uint64(BigInt(value)));
}

function i128Value(amount: bigint): StellarSDK.xdr.ScVal {
  return StellarSDK.nativeToScVal(amount, { type: 'i128' });
}

function mapValue(entries: Array<[string, StellarSDK.xdr.ScVal]>): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvMap(
    entries.map(
      ([key, val]) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(key),
          val,
        }),
    ),
  );
}

function bytes32VecValue(ids: string[]): StellarSDK.xdr.ScVal {
  return xdr.ScVal.scvVec(ids.map((id) => bytes32Topic(id)));
}

// The standard trailing topics every layout uses (category then priority).
function tail(category: number, priority: number): StellarSDK.xdr.ScVal[] {
  return [enumTopic(category), enumTopic(priority)];
}

// ---------------------------------------------------------------------------
// Builders — one per representative contract event
// ---------------------------------------------------------------------------

/** `autoshare_created` — single-value BytesN<32> payload. */
export function buildAutoshareCreated(overrides?: { id?: string; creator?: string }): RawContractEvent {
  return {
    topic: [
      symbolTopic('autoshare_created'),
      addressTopic(overrides?.creator ?? SAMPLE.creator),
      ...tail(NotificationCategory.Group, NotificationPriority.Low),
    ],
    value: bytes32Topic(overrides?.id ?? '11'.repeat(32)),
  };
}

/** `contract_paused` — topics only; no payload fields exist to publish. */
export function buildContractPaused(overrides?: { admin?: string }): RawContractEvent {
  return {
    topic: [
      symbolTopic('contract_paused'),
      addressTopic(overrides?.admin ?? SAMPLE.admin),
      ...tail(NotificationCategory.Admin, NotificationPriority.High),
    ],
    value: xdr.ScVal.scvVoid(),
  };
}

/** `admin_transferred` — single-value Address payload. */
export function buildAdminTransferred(overrides?: { oldAdmin?: string; newAdmin?: string }): RawContractEvent {
  return {
    topic: [
      symbolTopic('admin_transferred'),
      addressTopic(overrides?.oldAdmin ?? SAMPLE.admin),
      ...tail(NotificationCategory.Admin, NotificationPriority.Critical),
    ],
    value: addressTopic(overrides?.newAdmin ?? SAMPLE.actor),
  };
}

/** `withdrawal` — single-value i128 payload (stroops). */
export function buildWithdrawal(overrides?: { token?: string; recipient?: string; amount?: bigint }): RawContractEvent {
  return {
    topic: [
      symbolTopic('withdrawal'),
      addressTopic(overrides?.token ?? SAMPLE.token),
      addressTopic(overrides?.recipient ?? SAMPLE.admin),
      ...tail(NotificationCategory.Financial, NotificationPriority.High),
    ],
    value: i128Value(overrides?.amount ?? 5_000_000_000n),
  };
}

/** `notification_scheduled` — map payload (`notification_id`, `payload_version`). */
export function buildNotificationScheduled(overrides?: {
  creator?: string;
  notificationId?: string;
  payloadVersion?: number;
  priority?: number;
  nameSuffix?: string;
}): RawContractEvent {
  return {
    topic: [
      symbolTopic(`notification_scheduled${overrides?.nameSuffix ?? ''}`),
      addressTopic(overrides?.creator ?? SAMPLE.creator),
      ...tail(NotificationCategory.Notification, overrides?.priority ?? NotificationPriority.Medium),
    ],
    value: mapValue([
      ['notification_id', bytes32Topic(overrides?.notificationId ?? '22'.repeat(32))],
      ['payload_version', u32Value(overrides?.payloadVersion ?? 1)],
    ]),
  };
}

/** `notification_delivered` — single-value u64 payload timestamp. */
export function buildNotificationDelivered(overrides?: {
  notificationId?: string;
  deliveredBy?: string;
  deliveredAt?: bigint;
}): RawContractEvent {
  return {
    topic: [
      symbolTopic('notification_delivered'),
      bytes32Topic(overrides?.notificationId ?? '22'.repeat(32)),
      addressTopic(overrides?.deliveredBy ?? SAMPLE.creator),
      ...tail(NotificationCategory.Notification, NotificationPriority.High),
    ],
    value: u64Value(overrides?.deliveredAt ?? 1_760_000_000n),
  };
}

/** `notification_archived` — map payload mixing u64 and String values. */
export function buildNotificationArchived(overrides?: {
  notificationId?: string;
  archivedAt?: bigint;
  reason?: string;
}): RawContractEvent {
  return {
    topic: [
      symbolTopic('notification_archived'),
      bytes32Topic(overrides?.notificationId ?? '22'.repeat(32)),
      ...tail(NotificationCategory.Notification, NotificationPriority.Low),
    ],
    value: mapValue([
      ['archived_at', u64Value(overrides?.archivedAt ?? 1_760_000_100n)],
      ['archive_reason', stringValue(overrides?.reason ?? 'expired')],
    ]),
  };
}

/** `audit_record_appended` — enum topic plus `seq` / `actor` map payload. */
export function buildAuditRecordAppended(overrides?: {
  notificationId?: string;
  action?: number;
  seq?: bigint;
  actor?: string;
}): RawContractEvent {
  return {
    topic: [
      symbolTopic('audit_record_appended'),
      bytes32Topic(overrides?.notificationId ?? '22'.repeat(32)),
      enumTopic(overrides?.action ?? AuditAction.Created),
      ...tail(NotificationCategory.Notification, NotificationPriority.Medium),
    ],
    value: mapValue([
      ['seq', u64Value(overrides?.seq ?? 42n)],
      ['actor', addressTopic(overrides?.actor ?? SAMPLE.actor)],
    ]),
  };
}

/** `batch_notifications_created` — map payload with a `Vec<BytesN<32>>`. */
export function buildBatchNotificationsCreated(overrides?: {
  creator?: string;
  ids?: string[];
}): RawContractEvent {
  const ids = overrides?.ids ?? ['33'.repeat(32), '44'.repeat(32), '55'.repeat(32)];
  return {
    topic: [
      symbolTopic('batch_notifications_created'),
      addressTopic(overrides?.creator ?? SAMPLE.creator),
      ...tail(NotificationCategory.Notification, NotificationPriority.Medium),
    ],
    value: mapValue([
      ['count', u32Value(ids.length)],
      ['ids', bytes32VecValue(ids)],
    ]),
  };
}

/** `channel_preference_updated` — map payload including a bool. */
export function buildChannelPreferenceUpdated(overrides?: {
  recipient?: string;
  channel?: number;
  enabled?: boolean;
}): RawContractEvent {
  return {
    topic: [
      symbolTopic('channel_preference_updated'),
      addressTopic(overrides?.recipient ?? SAMPLE.actor),
      ...tail(NotificationCategory.Notification, NotificationPriority.Low),
    ],
    value: mapValue([
      ['channel', u32Value(overrides?.channel ?? 1)],
      ['enabled', boolValue(overrides?.enabled ?? false)],
      ['updated_at', u64Value(1_760_000_200n)],
    ]),
  };
}

/**
 * `channel_subscribed` — category topic but NO priority topic, and a
 * single-value u32 subscriber count. Defined in base/channel.rs.
 */
export function buildChannelSubscribed(overrides?: {
  channelId?: string;
  subscriber?: string;
  subscriberCount?: number;
}): RawContractEvent {
  return {
    topic: [
      symbolTopic('channel_subscribed'),
      bytes32Topic(overrides?.channelId ?? '66'.repeat(32)),
      addressTopic(overrides?.subscriber ?? SAMPLE.actor),
      enumTopic(NotificationCategory.Group),
    ],
    value: u32Value(overrides?.subscriberCount ?? 7),
  };
}

/** `nonce_consumed` — no category/priority topics; u64 nonce in the map. */
export function buildNonceConsumed(overrides?: {
  signer?: string;
  operation?: number;
  nonce?: bigint;
}): RawContractEvent {
  return {
    topic: [
      symbolTopic('nonce_consumed'),
      addressTopic(overrides?.signer ?? SAMPLE.admin),
      enumTopic(overrides?.operation ?? NonceOperation.Pause),
    ],
    value: mapValue([['nonce', u64Value(overrides?.nonce ?? 9n)]]),
  };
}
