/**
 * Tests for Event Topic Lookup Service
 *
 * Coverage:
 * - Topic hash validation (format, length, encoding)
 * - Query parameter parsing and normalization
 * - Topic-based event matching with AND/OR semantics
 * - Event filtering by multiple criteria
 * - Pagination and result aggregation
 * - Invalid hash rejection with clear errors
 * - Multiple topic criteria handling
 * - Query result metadata and tracking
 */

import {
  EventTopicLookupService,
  isValidHash,
  isValidTopicIndex,
  validateTopicQuery,
  parseTopicQuery,
  createEventTopicLookupService,
  type TopicLookupQuery,
  type ValidationError,
  type TopicLookupResult,
} from './event-topic-lookup';
import { EventRegistry } from '../store/event-registry';
import { DisplayEvent } from '../types/display-event';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Valid 256-bit hex hashes. */
const VALID_HEX_HASHES = [
  'a'.repeat(64),
  'f'.repeat(64),
  '0123456789abcdef'.repeat(4),
  'ABCDEF0123456789'.repeat(4), // mixed case
];

/** Invalid hashes. */
const INVALID_HASHES = [
  '', // empty
  'short', // too short
  'z'.repeat(64), // invalid hex
  '0'.repeat(63), // wrong length
  '0'.repeat(65), // wrong length
  '!!!invalid!!!', // special chars
];

/** Sample display events for testing. */
function makeEvent(overrides: Partial<DisplayEvent> = {}): DisplayEvent {
  const hash = 'a'.repeat(64);
  return {
    eventId: 'evt-' + Math.random().toString(36).substring(7),
    contractAddress: 'C' + 'D'.repeat(55),
    eventName: 'TestEvent',
    ledger: 100,
    type: 'contract',
    topic: [hash, 'b'.repeat(64), 'c'.repeat(64)],
    value: 'test-value',
    txHash: 'tx-' + Math.random().toString(36).substring(7),
    receivedAt: Date.now(),
    ...overrides,
  };
}

/** Create mock registry with preset events. */
function makeRegistry(events: DisplayEvent[] = []): EventRegistry {
  const registry = new EventRegistry(1000);
  for (const event of events) {
    (registry as any).events.set(
      `${event.eventId}:${event.contractAddress}`,
      event,
    );
  }
  return registry;
}

// ---------------------------------------------------------------------------
// Tests: Hash Validation
// ---------------------------------------------------------------------------

describe('EventTopicLookupService', () => {
  describe('hash validation', () => {
    it('accepts valid 256-bit hex hashes', () => {
      for (const hash of VALID_HEX_HASHES) {
        expect(isValidHash(hash)).toBe(true);
      }
    });

    it('rejects empty string', () => {
      expect(isValidHash('')).toBe(false);
    });

    it('rejects non-string values', () => {
      expect(isValidHash(123 as any)).toBe(false);
      expect(isValidHash(null as any)).toBe(false);
      expect(isValidHash(undefined as any)).toBe(false);
    });

    it('rejects hashes with invalid characters', () => {
      for (const hash of INVALID_HASHES) {
        expect(isValidHash(hash)).toBe(false);
      }
    });

    it('rejects hashes with wrong length', () => {
      expect(isValidHash('0'.repeat(32))).toBe(false); // too short
      expect(isValidHash('0'.repeat(128))).toBe(false); // too long
    });

    it('accepts base64-url format hashes', () => {
      expect(isValidHash('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstu')).toBe(true); // 43-44 chars
    });

    it('rejects base64 with padding if wrong length', () => {
      expect(isValidHash('ABC=')).toBe(false); // too short
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Topic Index Validation
  // -------------------------------------------------------------------------

  describe('topic index validation', () => {
    it('accepts valid indices 0-3', () => {
      for (let i = 0; i <= 3; i++) {
        expect(isValidTopicIndex(i)).toBe(true);
      }
    });

    it('rejects negative indices', () => {
      expect(isValidTopicIndex(-1)).toBe(false);
    });

    it('rejects indices > 3', () => {
      expect(isValidTopicIndex(4)).toBe(false);
      expect(isValidTopicIndex(100)).toBe(false);
    });

    it('rejects non-integer values', () => {
      expect(isValidTopicIndex(1.5)).toBe(false);
      expect(isValidTopicIndex(NaN)).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Query Validation
  // -------------------------------------------------------------------------

  describe('query validation', () => {
    it('rejects query with no topic criteria', () => {
      const query: TopicLookupQuery = {
        topicCriteria: new Map(),
      };
      const result = validateTopicQuery(query);
      expect(result.valid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'topicCriteria',
          reason: expect.stringContaining('At least one topic criterion'),
        }),
      );
    });

    it('rejects query with invalid topic index', () => {
      const query: TopicLookupQuery = {
        topicCriteria: new Map([[5, ['a'.repeat(64)]]]),
      };
      const result = validateTopicQuery(query);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.field.includes('topicCriteria[5]'))).toBe(true);
    });

    it('rejects query with invalid hash', () => {
      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['invalid-hash']]]),
      };
      const result = validateTopicQuery(query);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.field.includes('topicCriteria[0]'))).toBe(true);
    });

    it('rejects query with limit > MAX_LIMIT', () => {
      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['a'.repeat(64)]]]),
        limit: 2000, // > 1000
      };
      const result = validateTopicQuery(query);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.field === 'limit')).toBe(true);
    });

    it('rejects query with limit < 1', () => {
      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['a'.repeat(64)]]]),
        limit: 0,
      };
      const result = validateTopicQuery(query);
      expect(result.valid).toBe(false);
    });

    it('rejects query with negative offset', () => {
      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['a'.repeat(64)]]]),
        offset: -1,
      };
      const result = validateTopicQuery(query);
      expect(result.valid).toBe(false);
    });

    it('rejects query with minLedger > maxLedger', () => {
      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['a'.repeat(64)]]]),
        minLedger: 200,
        maxLedger: 100,
      };
      const result = validateTopicQuery(query);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.field === 'ledgerRange')).toBe(true);
    });

    it('accepts valid query with all criteria', () => {
      const query: TopicLookupQuery = {
        topicCriteria: new Map([
          [0, ['a'.repeat(64)]],
          [1, ['b'.repeat(64)]],
        ]),
        limit: 50,
        offset: 0,
        contractAddress: 'CADDRESS',
        minLedger: 100,
        maxLedger: 200,
      };
      const result = validateTopicQuery(query);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Query Parameter Parsing
  // -------------------------------------------------------------------------

  describe('query parameter parsing', () => {
    it('parses single topic criterion', () => {
      const params = {
        'topic[0]': 'a'.repeat(64),
      };
      const query = parseTopicQuery(params);
      expect(query.topicCriteria.get(0)).toEqual(['a'.repeat(64)]);
    });

    it('parses multiple indices (AND semantics)', () => {
      const params = {
        'topic[0]': 'a'.repeat(64),
        'topic[1]': 'b'.repeat(64),
        'topic[2]': 'c'.repeat(64),
      };
      const query = parseTopicQuery(params);
      expect(query.topicCriteria.get(0)).toEqual(['a'.repeat(64)]);
      expect(query.topicCriteria.get(1)).toEqual(['b'.repeat(64)]);
      expect(query.topicCriteria.get(2)).toEqual(['c'.repeat(64)]);
    });

    it('parses multiple hashes on same index as array (OR semantics)', () => {
      const params = {
        'topic[0]': ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)],
      };
      const query = parseTopicQuery(params);
      expect(query.topicCriteria.get(0)).toHaveLength(3);
    });

    it('parses limit parameter', () => {
      const params = {
        'topic[0]': 'a'.repeat(64),
        limit: '50',
      };
      const query = parseTopicQuery(params);
      expect(query.limit).toBe(50);
    });

    it('clamps limit to MAX_LIMIT', () => {
      const params = {
        'topic[0]': 'a'.repeat(64),
        limit: '2000',
      };
      const query = parseTopicQuery(params);
      expect(query.limit).toBe(1000);
    });

    it('parses offset parameter', () => {
      const params = {
        'topic[0]': 'a'.repeat(64),
        offset: '100',
      };
      const query = parseTopicQuery(params);
      expect(query.offset).toBe(100);
    });

    it('parses contractAddress filter', () => {
      const params = {
        'topic[0]': 'a'.repeat(64),
        contractAddress: 'CCONTRACT',
      };
      const query = parseTopicQuery(params);
      expect(query.contractAddress).toBe('CCONTRACT');
    });

    it('parses eventName filter', () => {
      const params = {
        'topic[0]': 'a'.repeat(64),
        eventName: 'SomeEvent',
      };
      const query = parseTopicQuery(params);
      expect(query.eventName).toBe('SomeEvent');
    });

    it('parses ledger range', () => {
      const params = {
        'topic[0]': 'a'.repeat(64),
        minLedger: '100',
        maxLedger: '200',
      };
      const query = parseTopicQuery(params);
      expect(query.minLedger).toBe(100);
      expect(query.maxLedger).toBe(200);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Event Matching and Lookup
  // -------------------------------------------------------------------------

  describe('event matching and lookup', () => {
    it('matches events by single topic criterion', () => {
      const hash0 = 'a'.repeat(64);
      const event1 = makeEvent({ topic: [hash0, 'b'.repeat(64)] });
      const event2 = makeEvent({ topic: ['x'.repeat(64), 'b'.repeat(64)] });

      const registry = makeRegistry([event1, event2]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash0]]]),
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
      expect(result.events[0].eventId).toBe(event1.eventId);
    });

    it('applies AND logic across multiple indices', () => {
      const hash0 = 'a'.repeat(64);
      const hash1 = 'b'.repeat(64);

      const event1 = makeEvent({ topic: [hash0, hash1, 'c'.repeat(64)] });
      const event2 = makeEvent({ topic: [hash0, 'x'.repeat(64)] });
      const event3 = makeEvent({ topic: ['y'.repeat(64), hash1] });

      const registry = makeRegistry([event1, event2, event3]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([
          [0, [hash0]],
          [1, [hash1]],
        ]),
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
      expect(result.events[0].eventId).toBe(event1.eventId);
    });

    it('applies OR logic within same topic index', () => {
      const hash0a = 'a'.repeat(64);
      const hash0b = 'b'.repeat(64);

      const event1 = makeEvent({ topic: [hash0a, 'x'.repeat(64)] });
      const event2 = makeEvent({ topic: [hash0b, 'y'.repeat(64)] });
      const event3 = makeEvent({ topic: ['c'.repeat(64), 'z'.repeat(64)] });

      const registry = makeRegistry([event1, event2, event3]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash0a, hash0b]]]),
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(2);
      expect(result.events.map((e) => e.eventId)).toContain(event1.eventId);
      expect(result.events.map((e) => e.eventId)).toContain(event2.eventId);
    });

    it('rejects events with missing topic index', () => {
      const hash2 = 'c'.repeat(64);
      const event = makeEvent({ topic: ['a'.repeat(64), 'b'.repeat(64)] }); // only 2 topics

      const registry = makeRegistry([event]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[2, [hash2]]]), // querying topic[2]
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Filtering
  // -------------------------------------------------------------------------

  describe('event filtering', () => {
    it('filters by contract address', () => {
      const contract1 = 'C' + 'A'.repeat(55);
      const contract2 = 'C' + 'B'.repeat(55);

      const event1 = makeEvent({ contractAddress: contract1 });
      const event2 = makeEvent({ contractAddress: contract2 });

      const registry = makeRegistry([event1, event2]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['a'.repeat(64)]]]),
        contractAddress: contract1,
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
      expect(result.events[0].contractAddress).toBe(contract1);
    });

    it('filters by event name', () => {
      const event1 = makeEvent({ eventName: 'EventA' });
      const event2 = makeEvent({ eventName: 'EventB' });

      const registry = makeRegistry([event1, event2]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['a'.repeat(64)]]]),
        eventName: 'EventA',
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
      expect(result.events[0].eventName).toBe('EventA');
    });

    it('filters by ledger range', () => {
      const event1 = makeEvent({ ledger: 100 });
      const event2 = makeEvent({ ledger: 150 });
      const event3 = makeEvent({ ledger: 200 });

      const registry = makeRegistry([event1, event2, event3]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['a'.repeat(64)]]]),
        minLedger: 125,
        maxLedger: 175,
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
      expect(result.events[0].ledger).toBe(150);
    });

    it('combines multiple filters (AND semantics)', () => {
      const hash = 'a'.repeat(64);
      const contract = 'C' + 'A'.repeat(55);

      const event1 = makeEvent({
        topic: [hash, 'b'.repeat(64)],
        contractAddress: contract,
        eventName: 'TargetEvent',
        ledger: 150,
      });
      const event2 = makeEvent({
        topic: [hash, 'x'.repeat(64)],
        contractAddress: contract,
        ledger: 150,
      });

      const registry = makeRegistry([event1, event2]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash]]]),
        contractAddress: contract,
        eventName: 'TargetEvent',
        minLedger: 100,
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
      expect(result.events[0].eventId).toBe(event1.eventId);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Pagination
  // -------------------------------------------------------------------------

  describe('pagination', () => {
    it('applies limit to results', () => {
      const hash = 'a'.repeat(64);
      const events = Array.from({ length: 100 }, (_, i) =>
        makeEvent({ eventId: `evt-${i}`, topic: [hash] }),
      );

      const registry = makeRegistry(events);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash]]]),
        limit: 25,
      };
      const result = service.lookup(query);

      expect(result.count).toBe(25);
      expect(result.totalCount).toBe(100);
    });

    it('applies offset for pagination', () => {
      const hash = 'a'.repeat(64);
      const events = Array.from({ length: 50 }, (_, i) =>
        makeEvent({ eventId: `evt-${i}`, topic: [hash], receivedAt: Date.now() - i * 1000 }),
      );

      const registry = makeRegistry(events);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash]]]),
        limit: 10,
        offset: 20,
      };
      const result = service.lookup(query);

      expect(result.count).toBe(10);
      expect(result.offset).toBe(20);
      expect(result.totalCount).toBe(50);
    });

    it('returns fewer results if near end of dataset', () => {
      const hash = 'a'.repeat(64);
      const events = Array.from({ length: 50 }, (_, i) =>
        makeEvent({ eventId: `evt-${i}`, topic: [hash] }),
      );

      const registry = makeRegistry(events);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash]]]),
        limit: 100,
        offset: 40,
      };
      const result = service.lookup(query);

      expect(result.count).toBe(10);
      expect(result.totalCount).toBe(50);
    });

    it('returns empty when offset exceeds dataset', () => {
      const hash = 'a'.repeat(64);
      const events = Array.from({ length: 10 }, (_, i) =>
        makeEvent({ eventId: `evt-${i}`, topic: [hash] }),
      );

      const registry = makeRegistry(events);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash]]]),
        limit: 10,
        offset: 100,
      };
      const result = service.lookup(query);

      expect(result.count).toBe(0);
      expect(result.totalCount).toBe(10);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Result Metadata
  // -------------------------------------------------------------------------

  describe('result metadata', () => {
    it('includes query metadata in results', () => {
      const hash = 'a'.repeat(64);
      const contract = 'CCONTRACT';
      const event = makeEvent({ topic: [hash], contractAddress: contract });

      const registry = makeRegistry([event]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([
          [0, [hash]],
          [1, ['b'.repeat(64)]],
        ]),
        contractAddress: contract,
        eventName: 'TestEvent',
        minLedger: 50,
        maxLedger: 150,
      };
      const result = service.lookup(query);

      expect(result.metadata.topicIndicesQueried).toEqual([0, 1]);
      expect(result.metadata.contractAddressFilter).toBe(contract);
      expect(result.metadata.eventNameFilter).toBe('TestEvent');
      expect(result.metadata.ledgerRange).toEqual({ min: 50, max: 150 });
      expect(result.metadata.queryTime).toBeGreaterThanOrEqual(0);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Query by Topics (Integration)
  // -------------------------------------------------------------------------

  describe('queryByTopics integration', () => {
    it('parses and executes query in one call', () => {
      const hash = 'a'.repeat(64);
      const event = makeEvent({ topic: [hash] });

      const registry = makeRegistry([event]);
      const service = new EventTopicLookupService(registry);

      const params = {
        'topic[0]': hash,
        limit: '50',
      };
      const result = service.queryByTopics(params);

      if ('error' in result) {
        throw new Error('Query should not have errors');
      }

      expect(result.events).toHaveLength(1);
      expect(result.limit).toBe(50);
    });

    it('returns validation errors if query is invalid', () => {
      const registry = makeRegistry([]);
      const service = new EventTopicLookupService(registry);

      const params = {
        'topic[0]': 'invalid-hash',
      };
      const result = service.queryByTopics(params);

      expect('error' in result).toBe(true);
      if ('error' in result) {
        expect(result.error.length).toBeGreaterThan(0);
      }
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Real-world Scenarios
  // -------------------------------------------------------------------------

  describe('real-world scenarios', () => {
    it('finds notification events by creator and category', () => {
      const creatorHash = 'deadbeef'.repeat(8); // creator address hash
      const categoryHash = 'cafebabe'.repeat(8); // category hash

      const event1 = makeEvent({
        eventName: 'NotificationScheduled',
        topic: [creatorHash, categoryHash, 'priority-hash'.repeat(4)],
      });
      const event2 = makeEvent({
        eventName: 'NotificationScheduled',
        topic: ['other-creator'.repeat(4), categoryHash],
      });

      const registry = makeRegistry([event1, event2]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([
          [0, [creatorHash]],
          [1, [categoryHash]],
        ]),
        eventName: 'NotificationScheduled',
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
      expect(result.events[0].eventId).toBe(event1.eventId);
    });

    it('finds events across multiple contracts with same topic', () => {
      const contract1 = 'C' + 'A'.repeat(55);
      const contract2 = 'C' + 'B'.repeat(55);
      const hash = 'a'.repeat(64);

      const event1 = makeEvent({ contractAddress: contract1, topic: [hash] });
      const event2 = makeEvent({ contractAddress: contract2, topic: [hash] });

      const registry = makeRegistry([event1, event2]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash]]]),
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(2);
    });

    it('handles hash format normalization', () => {
      const hashLower = 'abcdef0123456789'.repeat(4);
      const hashUpper = hashLower.toUpperCase();

      const event = makeEvent({ topic: [hashLower] });

      const registry = makeRegistry([event]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hashUpper]]]),
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Edge Cases
  // -------------------------------------------------------------------------

  describe('edge cases', () => {
    it('handles empty event registry', () => {
      const registry = makeRegistry([]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, ['a'.repeat(64)]]]),
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(0);
      expect(result.totalCount).toBe(0);
    });

    it('handles query with all 4 topic indices', () => {
      const hashes = Array.from({ length: 4 }, (_, i) =>
        String.fromCharCode(97 + i).repeat(64),
      );
      const event = makeEvent({ topic: hashes });

      const registry = makeRegistry([event]);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([
          [0, [hashes[0]]],
          [1, [hashes[1]]],
          [2, [hashes[2]]],
          [3, [hashes[3]]],
        ]),
      };
      const result = service.lookup(query);

      expect(result.events).toHaveLength(1);
      expect(result.metadata.topicIndicesQueried).toHaveLength(4);
    });

    it('sorts results by most recent first', () => {
      const hash = 'a'.repeat(64);
      const now = Date.now();

      const events = [
        makeEvent({ eventId: 'evt-1', topic: [hash], receivedAt: now - 3000 }),
        makeEvent({ eventId: 'evt-2', topic: [hash], receivedAt: now - 1000 }),
        makeEvent({ eventId: 'evt-3', topic: [hash], receivedAt: now - 2000 }),
      ];

      const registry = makeRegistry(events);
      const service = new EventTopicLookupService(registry);

      const query: TopicLookupQuery = {
        topicCriteria: new Map([[0, [hash]]]),
      };
      const result = service.lookup(query);

      expect(result.events.map((e) => e.eventId)).toEqual(['evt-2', 'evt-3', 'evt-1']);
    });
  });
});
