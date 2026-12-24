/**
 * Runnable tour of the contract event decoding examples (#1352).
 *
 * Builds one representative event per supported payload structure using the
 * offline synthesizers in ./synth.ts, decodes it with ./decode.ts, and prints
 * the application-level object next to the structure that produced it.
 *
 * Run from this folder:
 *   npm install
 *   npm start
 */

import {
  decodeAuditRecordAppended,
  decodeBatchNotificationsCreated,
  decodeContractEvent,
  decodeNotificationScheduled,
  decodeWithdrawal,
  type RawContractEvent,
} from './decode';
import {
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
} from './synth';

interface DemoEntry {
  structure: string;
  build: () => RawContractEvent;
  note: string;
}

const DEMOS: DemoEntry[] = [
  {
    structure: 'topics only (no payload fields)',
    build: buildContractPaused,
    note: 'contract_paused: identity lives entirely in the topic list',
  },
  {
    structure: 'single-value BytesN<32> payload',
    build: buildAutoshareCreated,
    note: 'autoshare_created: the group id is the whole payload',
  },
  {
    structure: 'single-value Address payload',
    build: buildAdminTransferred,
    note: 'admin_transferred: old admin is a topic, new admin is the payload',
  },
  {
    structure: 'single-value i128 payload',
    build: buildWithdrawal,
    note: 'withdrawal: stroop amount decoded losslessly as a decimal string',
  },
  {
    structure: 'map payload (BytesN<32> + u32)',
    build: buildNotificationScheduled,
    note: 'notification_scheduled: payload_version carries the notification schema',
  },
  {
    structure: 'single-value u64 payload',
    build: buildNotificationDelivered,
    note: 'notification_delivered: delivered_by is a topic, delivered_at the payload',
  },
  {
    structure: 'map payload (u64 + String)',
    build: buildNotificationArchived,
    note: 'notification_archived: archive_reason explains why storage was reclaimed',
  },
  {
    structure: 'map payload (u64 + Address) with an enum topic',
    build: buildAuditRecordAppended,
    note: 'audit_record_appended: action discriminant indexes the audit stage',
  },
  {
    structure: 'map payload with Vec<BytesN<32>>',
    build: buildBatchNotificationsCreated,
    note: 'batch_notifications_created: one summary event per batch call',
  },
  {
    structure: 'map payload with a bool',
    build: buildChannelPreferenceUpdated,
    note: 'channel_preference_updated: channel codes are 0=wallet 1=email 2=inApp',
  },
  {
    structure: 'category topic without priority, u32 payload',
    build: buildChannelSubscribed,
    note: 'channel_subscribed: layout quirk from base/channel.rs',
  },
  {
    structure: 'no category/priority topics',
    build: buildNonceConsumed,
    note: 'nonce_consumed: operation discriminant names the protected action',
  },
];

function printDecoded(value: unknown): void {
  console.log(JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item), 2));
}

function main(): void {
  console.log('NotifyChain contract event decoding — structure tour\n');

  DEMOS.forEach((demo, index) => {
    console.log(`${index + 1}. ${demo.structure}`);
    console.log(`   ${demo.note}`);
    printDecoded(decodeContractEvent(demo.build()));
    console.log('');
  });

  // Typed accessors for the events integrations consume most often.
  console.log('Typed accessors:');
  printDecoded(decodeNotificationScheduled(buildNotificationScheduled()));
  printDecoded(decodeWithdrawal(buildWithdrawal()));
  printDecoded(decodeAuditRecordAppended(buildAuditRecordAppended()));
  printDecoded(decodeBatchNotificationsCreated(buildBatchNotificationsCreated()));

  // Versioned event names keep the same layout; only the schema version moves.
  const versioned = decodeContractEvent(buildNotificationScheduled({ nameSuffix: '_v2', payloadVersion: 2 }));
  console.log(`\nVersioned name handling: notification_scheduled_v2 -> schema version ${versioned.schemaVersion}`);

  console.log('\nEvery event above was synthesized locally — rerun with `npm start`.');
}

main();
