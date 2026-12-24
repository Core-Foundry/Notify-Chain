import { buildEventsCsv, buildEventsJson } from './eventExport';
import type { BlockchainEvent } from '../types/event';

const events: BlockchainEvent[] = [
  {
    eventId: 'e1',
    contractAddress: 'CABC',
    eventName: 'notification_scheduled',
    ledger: 10,
    type: 'notification_scheduled',
    topic: ['a', 'b'],
    value: '{"ok":true}',
    txHash: 'tx1',
    receivedAt: 1700000000000,
    notificationStatus: 'active',
  },
];

describe('eventExport', () => {
  it('builds CSV with header and preserves values', () => {
    const csv = buildEventsCsv(events);
    const [header, row] = csv.split('\n');
    expect(header).toContain('eventId,contractAddress');
    expect(row).toContain('e1');
    expect(row).toContain('CABC');
    expect(row).toContain('notification_scheduled');
  });

  it('escapes commas and quotes in CSV', () => {
    const csv = buildEventsCsv([{ ...events[0], value: 'a,"b"' }]);
    expect(csv).toContain('"a,""b"""');
  });

  it('builds JSON with metadata and original data', () => {
    const doc = JSON.parse(buildEventsJson(events));
    expect(doc.format).toBe('json');
    expect(doc.total).toBe(1);
    expect(doc.events[0].eventId).toBe('e1');
    expect(doc.events[0].ledger).toBe(10);
  });
});
