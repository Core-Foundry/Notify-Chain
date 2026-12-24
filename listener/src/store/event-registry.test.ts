import { xdr } from '@stellar/stellar-sdk';
import { EventRegistry } from './event-registry';

jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

import logger from '../utils/logger';

const mockedLogger = logger as jest.Mocked<typeof logger>;

describe('EventRegistry', () => {
  it('stores and returns display events from registry input', () => {
    const registry = new EventRegistry(5);

    registry.addFromInput({
      eventId: 'evt-1',
      contractAddress: 'CABC',
      eventName: 'TaskCreated',
      ledger: 100,
      type: 'contract',
      topic: [xdr.ScVal.scvSymbol('TaskCreated')],
      value: xdr.ScVal.scvU32(42),
      txHash: 'hash-1',
    });

    const events = registry.getEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventId: 'evt-1',
      contractAddress: 'CABC',
      eventName: 'TaskCreated',
      ledger: 100,
      type: 'contract',
      txHash: 'hash-1',
    });
    expect(events[0].topic).toEqual(['TaskCreated']);
    expect(events[0].value).toBe('42');
  });

  it('derives eventName from topic when eventName is missing', () => {
    const registry = new EventRegistry(5);

    registry.addFromInput({
      eventId: 'evt-2',
      contractAddress: 'CABC',
      eventName: null,
      ledger: 101,
      type: 'contract',
      topic: [xdr.ScVal.scvSymbol('WorkSubmitted')],
      value: xdr.ScVal.scvU32(7),
    });

    expect(registry.getEvents()[0].eventName).toBe('WorkSubmitted');
  });

  it('associates processing provenance without changing the raw payload', () => {
    const registry = new EventRegistry(5);
    registry.addFromInput({
      eventId: 'evt-provenance',
      contractAddress: 'CABC',
      eventName: 'TaskCreated',
      ledger: 100,
      type: 'contract',
      topic: [xdr.ScVal.scvSymbol('TaskCreated')],
      value: xdr.ScVal.scvU32(42),
      provenance: {
        origin: {
          network: 'testnet',
          contract: 'CABC',
          ledger: 100,
          ingestionPath: 'rpc-poll',
        },
        stages: ['rpc-retrieval', 'payload-validation', 'event-normalization', 'registry-storage'],
      },
    });

    const event = registry.getEvents()[0];
    expect(registry.getProvenance('evt-provenance', 'CABC')).toEqual(event.provenance);
    expect(event.rawPayload).toEqual({
      eventId: 'evt-provenance',
      contractAddress: 'CABC',
      eventName: 'TaskCreated',
      ledger: 100,
      type: 'contract',
      topic: ['TaskCreated'],
      value: '42',
    });
  });

  it('caps stored events at maxEvents', () => {
    const registry = new EventRegistry(3);

    for (let i = 0; i < 5; i++) {
      registry.addFromInput({
        eventId: `evt-${i}`,
        contractAddress: 'CABC',
        eventName: null,
        ledger: i,
        type: 'contract',
        topic: [],
        value: xdr.ScVal.scvU32(i),
      });
    }

    const events = registry.getEvents();
    expect(events).toHaveLength(3);
    expect(events[0].eventId).toBe('evt-2');
    expect(events[2].eventId).toBe('evt-4');
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      'Event registry at capacity, evicting oldest events',
      expect.objectContaining({ maxEvents: 3, evicted: 1 }),
    );
    expect(mockedLogger.warn).toHaveBeenCalledTimes(2);
  });

  it('returns the requested event page from newest to older offsets', () => {
    const registry = new EventRegistry(10);

    for (let i = 1; i <= 5; i++) {
      registry.addFromInput({
        eventId: `evt-${i}`,
        contractAddress: 'CABC',
        eventName: 'TaskCreated',
        ledger: i,
        type: 'contract',
        topic: [],
        value: xdr.ScVal.scvU32(i),
      });
    }

    expect(registry.getEvents(2, 0).map((event) => event.eventId)).toEqual(['evt-4', 'evt-5']);
    expect(registry.getEvents(2, 2).map((event) => event.eventId)).toEqual(['evt-2', 'evt-3']);
    expect(registry.getEvents(2, 10)).toEqual([]);
  });

  it('does not add the same event more than once during retention', () => {
    const registry = new EventRegistry(5);
    const input = {
      eventId: 'evt-duplicate',
      contractAddress: 'CABC',
      eventName: 'TaskCreated',
      ledger: 100,
      type: 'contract',
      topic: [xdr.ScVal.scvSymbol('TaskCreated')],
      value: xdr.ScVal.scvU32(42),
    };

    const first = registry.addFromInput(input);
    const second = registry.addFromInput({ ...input, ledger: 101 });

    expect(second).toBe(first);
    expect(registry.count()).toBe(1);
    expect(registry.has('evt-duplicate', 'CABC')).toBe(true);
    expect(registry.getEvents()[0].ledger).toBe(100);
  });

  it('keeps memory bounded during sustained event processing', () => {
    const registry = new EventRegistry(1000);

    for (let i = 0; i < 50_000; i++) {
      registry.addFromInput({
        eventId: `evt-${i}`,
        contractAddress: 'CABC',
        eventName: null,
        ledger: i,
        type: 'contract',
        topic: [],
        value: xdr.ScVal.scvU32(i),
      });
    }

    expect(registry.count()).toBe(1000);
    expect(registry.has('evt-49999', 'CABC')).toBe(true);
    expect(registry.has('evt-0', 'CABC')).toBe(false);
  });

  it('returns events whose ledger falls inside an inclusive range', () => {
    const registry = new EventRegistry(10);

    for (const ledger of [10, 20, 30]) {
      registry.addFromInput({
        eventId: `evt-${ledger}`,
        contractAddress: 'CABC',
        eventName: 'TaskCreated',
        ledger,
        type: 'contract',
        topic: [xdr.ScVal.scvSymbol('TaskCreated')],
        value: xdr.ScVal.scvU32(ledger),
      });
    }

    expect(registry.getEventsByLedgerRange(20, 30).map((event) => event.ledger)).toEqual([20, 30]);
  });

  describe('getEventsByLedgerRange boundaries and ordering (#1306)', () => {
    function registryWith(ledgers: number[]): EventRegistry {
      const registry = new EventRegistry(100);
      ledgers.forEach((ledger, i) => {
        registry.addFromInput({
          eventId: `evt-${i}`,
          contractAddress: 'CABC',
          eventName: 'TaskCreated',
          ledger,
          type: 'contract',
          topic: [xdr.ScVal.scvSymbol('TaskCreated')],
          value: xdr.ScVal.scvU32(ledger),
        });
      });
      return registry;
    }

    const ledgersOf = (registry: EventRegistry, from: number, to: number) =>
      registry.getEventsByLedgerRange(from, to).map((event) => event.ledger);

    it('includes events exactly on the start and end ledgers', () => {
      const registry = registryWith([9, 10, 15, 20, 21]);
      expect(ledgersOf(registry, 10, 20)).toEqual([10, 15, 20]);
    });

    it('excludes events one ledger outside either boundary', () => {
      const registry = registryWith([9, 21]);
      expect(ledgersOf(registry, 10, 20)).toEqual([]);
    });

    it('returns only that ledger for a single-ledger range', () => {
      const registry = registryWith([99, 100, 100, 101]);
      expect(ledgersOf(registry, 100, 100)).toEqual([100, 100]);
    });

    it('returns ascending ledger order when events were stored out of order', () => {
      // e.g. a backfill or reorg replay storing older ledgers after newer ones
      const registry = registryWith([30, 10, 25, 20, 15]);
      expect(ledgersOf(registry, 10, 30)).toEqual([10, 15, 20, 25, 30]);
    });

    it('keeps ingestion order for events in the same ledger', () => {
      const registry = registryWith([12, 11, 12, 11]);
      expect(
        registry.getEventsByLedgerRange(11, 12).map((event) => [event.ledger, event.eventId]),
      ).toEqual([
        [11, 'evt-1'],
        [11, 'evt-3'],
        [12, 'evt-0'],
        [12, 'evt-2'],
      ]);
    });
  it('sorts event lists by ledger in ascending and descending order', () => {
    const registry = new EventRegistry(10);
    registry.addFromInput({
      eventId: 'evt-high',
      contractAddress: 'CABC',
      eventName: 'TaskCreated',
      ledger: 30,
      type: 'contract',
      topic: [xdr.ScVal.scvSymbol('TaskCreated')],
      value: xdr.ScVal.scvU32(30),
    });
    registry.addFromInput({
      eventId: 'evt-low',
      contractAddress: 'CABC',
      eventName: 'TaskCreated',
      ledger: 10,
      type: 'contract',
      topic: [xdr.ScVal.scvSymbol('TaskCreated')],
      value: xdr.ScVal.scvU32(10),
    });

    expect(
      registry
        .getEvents(undefined, { sortBy: 'ledger', sortOrder: 'asc' })
        .map((event) => event.ledger),
    ).toEqual([10, 30]);
    expect(
      registry
        .getEvents(undefined, { sortBy: 'ledger', sortOrder: 'desc' })
        .map((event) => event.ledger),
    ).toEqual([30, 10]);
  });
});
