import type { BlockchainEvent } from '../types/event';
import { summarizeActivity, summarizeContract } from './contractMetadata';

const ADDRESS = 'CABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';

function ev(id: string, receivedAt: number, eventName: string | null): BlockchainEvent {
  return {
    eventId: id,
    contractAddress: ADDRESS,
    eventName,
    ledger: 1,
    type: 'contract',
    topic: [],
    value: '',
    receivedAt,
  };
}

describe('summarizeActivity', () => {
  it('computes counts, range and top event types', () => {
    const a = summarizeActivity([ev('1', 100, 'a'), ev('2', 300, 'b'), ev('3', 200, 'a')]);
    expect(a.totalEvents).toBe(3);
    expect(a.uniqueEventTypes).toBe(2);
    expect(a.firstEventAt).toBe(100);
    expect(a.lastEventAt).toBe(300);
    expect(a.lastEventName).toBe('b');
    expect(a.topEventTypes[0]).toEqual({ name: 'a', count: 2 });
  });

  it('handles no events and events with missing names or timestamps', () => {
    expect(summarizeActivity([])).toEqual({
      totalEvents: 0,
      uniqueEventTypes: 0,
      firstEventAt: null,
      lastEventAt: null,
      lastEventName: null,
      topEventTypes: [],
    });
    const partial = summarizeActivity([ev('1', Number.NaN, null)]);
    expect(partial.totalEvents).toBe(1);
    expect(partial.firstEventAt).toBeNull();
    expect(partial.uniqueEventTypes).toBe(0);
  });
});

describe('summarizeContract', () => {
  it('works with no metadata at all', () => {
    const s = summarizeContract(ADDRESS, [], undefined, 'testnet');
    expect(s.availableFieldCount).toBe(0);
    expect(s.fields.every((f) => f.value === null)).toBe(true);
    expect(s.shortAddress).toContain('...');
    expect(s.explorerUrl).toBe(`https://stellar.expert/explorer/testnet/contract/${ADDRESS}`);
  });

  it('reports only the metadata that is present, ignoring invalid values', () => {
    const s = summarizeContract(
      ADDRESS,
      [],
      { name: ' Notifier ', version: '', description: null, paused: true, deployedLedger: Number.NaN },
      'mainnet',
    );
    const byKey = Object.fromEntries(s.fields.map((f) => [f.key, f.value]));
    expect(byKey.name).toBe('Notifier');
    expect(byKey.version).toBeNull();
    expect(byKey.paused).toBe('Paused');
    expect(byKey.deployedLedger).toBeNull();
    expect(s.availableFieldCount).toBe(2);
  });

  it('omits the explorer link on an unknown network', () => {
    expect(summarizeContract(ADDRESS, [], null, 'devnet').explorerUrl).toBeUndefined();
  });
});
