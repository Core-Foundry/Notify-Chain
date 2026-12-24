import {
  findEventsByTxHash,
  normalizeTxHash,
  shortenTxHash,
  TX_HASH_LENGTH,
  validateTxHash,
} from './txHashSearch';
import type { BlockchainEvent } from '../types/event';

const HASH = 'ab'.repeat(32);
const OTHER = 'cd'.repeat(32);

function event(overrides: Partial<BlockchainEvent>): BlockchainEvent {
  return {
    eventId: 'e',
    contractAddress: 'CTEST',
    eventName: 'transfer',
    ledger: 1,
    type: 'contract',
    topic: [],
    value: '{}',
    receivedAt: 0,
    ...overrides,
  };
}

describe('normalizeTxHash', () => {
  it('trims, strips 0x and lowercases', () => {
    expect(normalizeTxHash(`  0x${HASH.toUpperCase()}  `)).toBe(HASH);
    expect(normalizeTxHash(`0X${HASH}`)).toBe(HASH);
    expect(normalizeTxHash(HASH)).toBe(HASH);
  });
});

describe('validateTxHash', () => {
  it('accepts a 64-character hex hash in any case, with or without 0x', () => {
    expect(TX_HASH_LENGTH).toBe(64);
    expect(validateTxHash(HASH)).toEqual({ valid: true, hash: HASH });
    expect(validateTxHash(HASH.toUpperCase())).toEqual({ valid: true, hash: HASH });
    expect(validateTxHash(`0x${HASH}`)).toEqual({ valid: true, hash: HASH });
  });

  it.each([
    ['', /Enter a transaction hash/],
    ['   ', /Enter a transaction hash/],
    [`${HASH.slice(0, 32)} ${HASH.slice(32)}`, /cannot contain spaces/],
    [`${HASH.slice(0, 63)}g`, /"g" is not allowed/],
    [`${HASH.slice(0, 63)}-`, /"-" is not allowed/],
    [HASH.slice(0, 10), /this one has 10 \(too short\)/],
    [`${HASH}ab`, /this one has 66 \(too long\)/],
  ])('rejects %p with an actionable message', (input, message) => {
    const result = validateTxHash(input);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toMatch(message);
  });
});

describe('findEventsByTxHash', () => {
  const events = [
    event({ eventId: 'late', txHash: HASH, ledger: 20, receivedAt: 5 }),
    event({ eventId: 'other', txHash: OTHER, ledger: 1 }),
    event({ eventId: 'none' }),
    event({ eventId: 'early-b', txHash: HASH.toUpperCase(), ledger: 10, receivedAt: 9 }),
    event({ eventId: 'early-a', txHash: `0x${HASH}`, ledger: 10, receivedAt: 3 }),
  ];

  it('returns every event of the transaction, matched case-insensitively and in order', () => {
    expect(findEventsByTxHash(events, HASH).map((e) => e.eventId)).toEqual([
      'early-a',
      'early-b',
      'late',
    ]);
  });

  it('returns [] when nothing matches', () => {
    expect(findEventsByTxHash(events, 'ef'.repeat(32))).toEqual([]);
    expect(findEventsByTxHash([], HASH)).toEqual([]);
  });

  it('does not mutate the input', () => {
    const before = events.map((e) => e.eventId);
    findEventsByTxHash(events, HASH);
    expect(events.map((e) => e.eventId)).toEqual(before);
  });
});

describe('shortenTxHash', () => {
  it('shortens long hashes and keeps short ones', () => {
    expect(shortenTxHash(HASH)).toBe('abababab…ababab');
    expect(shortenTxHash('abc')).toBe('abc');
  });
});
