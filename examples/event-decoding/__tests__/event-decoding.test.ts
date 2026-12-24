/**
 * Decoding tests for the contract event examples.
 *
 * Each supported payload structure gets at least one assertion that pins the
 * decoded field values, so a contract-side layout change fails here loudly.
 * Events are synthesized offline (src/synth.ts), mirroring the ScVal encodings
 * the Soroban runtime produces — the same approach the listener's e2e tests
 * use (listener/src/__tests__/blockchain-to-notification-e2e.test.ts).
 */

import * as StellarSDK from '@stellar/stellar-sdk';
import {
  decodeAuditRecordAppended,
  decodeBatchNotificationsCreated,
  decodeContractEvent,
  decodeNotificationScheduled,
  decodeWithdrawal,
  parseEventName,
} from '../src/decode';
import { EVENT_LAYOUTS, NotificationCategory, NotificationPriority, AuditAction, NonceOperation } from '../src/contract-events';
import {
  SAMPLE,
  buildAdminTransferred,
  buildAuditRecordAppended,
  buildAutoshareCreated,
  buildBatchNotificationsCreated,
  buildChannelPreferenceUpdated,
  buildChannelSubscribed,
  buildContractPaused,
  buildNonceConsumed,
  buildNotificationArchived,
  buildNotificationDelivered,
  buildNotificationScheduled,
  buildWithdrawal,
} from '../src/synth';

const GROUP_ID = 'ab'.repeat(32);
const NOTIFICATION_ID = 'cd'.repeat(32);

describe('event name and schema version', () => {
  it('reads the snake_case name symbol from topic[0]', () => {
    const decoded = decodeContractEvent(buildAutoshareCreated({ id: GROUP_ID }));
    expect(decoded.eventName).toBe('autoshare_created');
    expect(decoded.baseEventName).toBe('autoshare_created');
    expect(decoded.schemaVersion).toBe(1);
  });

  it('derives the schema version from a _v<N> name suffix', () => {
    const decoded = decodeContractEvent(
      buildNotificationScheduled({ nameSuffix: '_v2', payloadVersion: 2, notificationId: NOTIFICATION_ID }),
    );
    expect(decoded.eventName).toBe('notification_scheduled_v2');
    expect(decoded.baseEventName).toBe('notification_scheduled');
    expect(decoded.schemaVersion).toBe(2);
    expect(decoded.fields['payload_version']).toBe(2);
  });

  it('falls back to v1 for names it cannot parse', () => {
    expect(parseEventName(null)).toEqual({ baseEventName: '', schemaVersion: 1 });
    expect(parseEventName('contract_paused')).toEqual({ baseEventName: 'contract_paused', schemaVersion: 1 });
  });

  it('reports unsupported event names instead of guessing field positions', () => {
    const decoded = decodeContractEvent({
      topic: [StellarSDKSymbol('some_future_event')],
      value: StellarSDKVoid(),
    });
    expect(decoded).toMatchObject({ eventName: 'some_future_event', supported: false, schemaVersion: 1 });
  });
});

describe('topics-only events', () => {
  it('decodes contract_paused with admin, category and priority and no payload fields', () => {
    const decoded = decodeContractEvent(buildContractPaused({ admin: SAMPLE.admin }));
    expect(decoded.category).toBe('Admin');
    expect(decoded.priority).toBe('High');
    expect(decoded.fields['admin']).toBe(SAMPLE.admin);
    expect(decoded.fields['id']).toBeUndefined();
    // No payload struct fields exist to decode.
    expect(Object.keys(decoded.fields).filter((key) => key.includes('_at'))).toHaveLength(0);
  });

  it('decodes notification_revoked-style layouts with revoked_by as the last actor topic', () => {
    const revoked = EVENT_LAYOUTS['notification_revoked'];
    expect(revoked.payload.kind).toBe('none');
    expect(revoked.topics.map((topic) => topic.name)).toEqual([
      'notification_id',
      'revoked_by',
      'category',
      'priority',
    ]);
  });
});

describe('single-value payloads', () => {
  it('decodes the BytesN<32> group id as 0x-prefixed hex', () => {
    const decoded = decodeContractEvent(buildAutoshareCreated({ id: GROUP_ID }));
    expect(decoded.fields['id']).toBe(`0x${GROUP_ID}`);
    expect(decoded.category).toBe('Group');
    expect(decoded.priority).toBe('Low');
  });

  it('decodes the new admin address payload of admin_transferred', () => {
    const decoded = decodeContractEvent(buildAdminTransferred({ oldAdmin: SAMPLE.admin, newAdmin: SAMPLE.actor }));
    expect(decoded.fields['old_admin']).toBe(SAMPLE.admin);
    expect(decoded.fields['new_admin']).toBe(SAMPLE.actor);
    expect(decoded.priority).toBe('Critical');
  });

  it('decodes the withdrawal i128 amount losslessly as a decimal string', () => {
    const amount = 9_007_199_254_740_993n; // deliberately beyond Number.isSafeInteger
    const decoded = decodeContractEvent(buildWithdrawal({ amount }));
    expect(decoded.fields['amount']).toBe(amount.toString());
    expect(decoded.category).toBe('Financial');
    const typed = decodeWithdrawal(buildWithdrawal({ amount }));
    expect(typed).toMatchObject({ token: SAMPLE.token, recipient: SAMPLE.admin, amount: amount.toString() });
  });

  it('decodes the delivered_at u64 timestamp as a number', () => {
    const decoded = decodeContractEvent(buildNotificationDelivered({ deliveredAt: 1_760_000_000n }));
    expect(decoded.fields['delivered_at']).toBe(1_760_000_000);
    expect(decoded.fields['delivered_by']).toBe(SAMPLE.creator);
    expect(decoded.fields['notification_id']).toBe(`0x${'22'.repeat(32)}`);
  });
});

describe('map payloads', () => {
  it('decodes notification_scheduled into its typed application object', () => {
    const typed = decodeNotificationScheduled(
      buildNotificationScheduled({ notificationId: NOTIFICATION_ID, payloadVersion: 1, priority: NotificationPriority.High }),
    );
    expect(typed).toMatchObject({
      creator: SAMPLE.creator,
      notificationId: `0x${NOTIFICATION_ID}`,
      payloadVersion: 1,
      category: 'Notification',
      priority: 'High',
    });
  });

  it('decodes notification_archived including the archive_reason string', () => {
    const decoded = decodeContractEvent(buildNotificationArchived({ reason: 'cancelled' }));
    expect(decoded.fields['archived_at']).toBe(1_760_000_100);
    expect(decoded.fields['archive_reason']).toBe('cancelled');
  });

  it('decodes audit_record_appended with the action enum resolved from its discriminant', () => {
    const typed = decodeAuditRecordAppended(
      buildAuditRecordAppended({ notificationId: NOTIFICATION_ID, action: AuditAction.DeliveryFailed, seq: 7n, actor: SAMPLE.actor }),
    );
    expect(typed).toMatchObject({
      notificationId: `0x${NOTIFICATION_ID}`,
      action: 'DeliveryFailed',
      seq: 7,
      actor: SAMPLE.actor,
      category: 'Notification',
    });
    expect(decodedPriorityOf(buildAuditRecordAppended())).toBe('Medium');
  });

  it('decodes batch_notifications_created including the ids vector', () => {
    const ids = ['01'.repeat(32), '02'.repeat(32)];
    const typed = decodeBatchNotificationsCreated(buildBatchNotificationsCreated({ ids }));
    expect(typed.count).toBe(2);
    expect(typed.notificationIds).toEqual([`0x${ids[0]}`, `0x${ids[1]}`]);
    expect(typed.creator).toBe(SAMPLE.creator);
  });

  it('decodes channel_preference_updated including the enabled bool', () => {
    const decoded = decodeContractEvent(buildChannelPreferenceUpdated({ channel: 1, enabled: false }));
    expect(decoded.fields['channel']).toBe(1);
    expect(decoded.fields['enabled']).toBe(false);
    expect(decoded.fields['updated_at']).toBe(1_760_000_200);
  });

  it('keeps unknown additive payload keys without overwriting known fields', () => {
    const base = buildNotificationScheduled({ notificationId: NOTIFICATION_ID });
    const extended: typeof base = {
      topic: base.topic,
      value: StellarSDKMapWithExtras(NOTIFICATION_ID),
    };
    const decoded = decodeContractEvent(extended);
    expect(decoded.fields['payload_version']).toBe(1);
    expect(decoded.fields['retry_count']).toBe(0);
  });
});

describe('layout quirks', () => {
  it('decodes channel_subscribed with a category but no priority topic', () => {
    const decoded = decodeContractEvent(buildChannelSubscribed({ subscriberCount: 7 }));
    expect(decoded.category).toBe('Group');
    expect(decoded.priority).toBeUndefined();
    expect(decoded.fields['subscriber_count']).toBe(7);
    expect(decoded.fields['subscriber']).toBe(SAMPLE.actor);
  });

  it('decodes nonce_consumed with its operation discriminant and u64 nonce', () => {
    const decoded = decodeContractEvent(buildNonceConsumed({ operation: NonceOperation.Pause, nonce: 9n }));
    expect(decoded.category).toBeUndefined();
    expect(decoded.priority).toBeUndefined();
    expect(decoded.fields['operation']).toEqual({ discriminant: 0, operation: 'Pause' });
    expect(decoded.fields['nonce']).toBe(9);
  });
});

describe('registry completeness', () => {
  it('documents every layout with category and priority topics except the known quirks', () => {
    const withoutPriority = ['channel_subscribed', 'channel_unsubscribed', 'nonce_consumed'];
    const withoutCategory = ['nonce_consumed'];
    for (const [name, layout] of Object.entries(EVENT_LAYOUTS)) {
      const topicNames = layout.topics.map((topic) => topic.name);
      if (!withoutCategory.includes(name)) {
        expect(topicNames).toContain('category');
      }
      if (!withoutPriority.includes(name)) {
        expect(topicNames).toContain('priority');
      }
    }
  });

  it('covers every enum the contract uses with its full discriminant set', () => {
    expect(Object.values(NotificationCategory)).toEqual([0, 1, 2, 3, 4]);
    expect(Object.values(NotificationPriority)).toEqual([0, 1, 2, 3]);
    expect(Object.values(AuditAction)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(Object.values(NonceOperation)).toEqual([0, 1, 2, 3]);
  });
});

// ---------------------------------------------------------------------------
// Local XDR helpers so the "unknown event" and "additive payload" cases can
// stay inline instead of growing the synthesizer for negative paths.
// ---------------------------------------------------------------------------

function StellarSDKSymbol(name: string): StellarSDK.xdr.ScVal {
  return StellarSDK.xdr.ScVal.scvSymbol(name);
}

function StellarSDKVoid(): StellarSDK.xdr.ScVal {
  return StellarSDK.xdr.ScVal.scvVoid();
}

function StellarSDKMapWithExtras(notificationId: string): StellarSDK.xdr.ScVal {
  const { xdr } = StellarSDK;
  const entry = (key: string, val: StellarSDK.xdr.ScVal) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });
  return xdr.ScVal.scvMap([
    entry('notification_id', xdr.ScVal.scvBytes(Buffer.from(notificationId, 'hex'))),
    entry('payload_version', xdr.ScVal.scvU32(1)),
    entry('retry_count', xdr.ScVal.scvU32(0)), // future additive key
  ]);
}

function decodedPriorityOf(event: { topic: StellarSDK.xdr.ScVal[]; value: StellarSDK.xdr.ScVal }): string | undefined {
  return decodeContractEvent(event).priority;
}
