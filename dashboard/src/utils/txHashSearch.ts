import type { BlockchainEvent } from '../types/event';

/**
 * Transaction hash search across event records (#1285).
 *
 * A Stellar transaction hash is the hex-encoded SHA-256 of the transaction
 * envelope: exactly 64 hexadecimal characters. Hashes are compared
 * case-insensitively; an optional `0x` prefix is tolerated.
 */

export const TX_HASH_LENGTH = 64;

export type TxHashValidation =
  | { valid: true; hash: string }
  | { valid: false; error: string };

/** Trim, drop an optional 0x prefix and lowercase. */
export function normalizeTxHash(input: string): string {
  const trimmed = input.trim();
  const withoutPrefix = /^0x/i.test(trimmed) ? trimmed.slice(2) : trimmed;
  return withoutPrefix.toLowerCase();
}

export function validateTxHash(input: string): TxHashValidation {
  const hash = normalizeTxHash(input);

  if (hash === '') {
    return { valid: false, error: 'Enter a transaction hash to search for.' };
  }
  if (/\s/.test(hash)) {
    return {
      valid: false,
      error: 'Transaction hashes cannot contain spaces. Paste the hash as a single value.',
    };
  }
  const invalid = hash.match(/[^0-9a-f]/);
  if (invalid) {
    return {
      valid: false,
      error: `"${invalid[0]}" is not allowed. Transaction hashes only use the characters 0–9 and a–f.`,
    };
  }
  if (hash.length !== TX_HASH_LENGTH) {
    const difference = hash.length < TX_HASH_LENGTH ? 'too short' : 'too long';
    return {
      valid: false,
      error: `Transaction hashes are ${TX_HASH_LENGTH} characters; this one has ${hash.length} (${difference}).`,
    };
  }
  return { valid: true, hash };
}

/**
 * Events emitted by the given transaction, ordered by ledger then arrival.
 * `hash` must already be normalized (see validateTxHash).
 */
export function findEventsByTxHash(
  events: readonly BlockchainEvent[],
  hash: string,
): BlockchainEvent[] {
  return events
    .filter((event) => typeof event.txHash === 'string' && normalizeTxHash(event.txHash) === hash)
    .sort((a, b) => a.ledger - b.ledger || a.receivedAt - b.receivedAt);
}

/** `abcdef12…7890` for compact display. */
export function shortenTxHash(hash: string): string {
  return hash.length <= 16 ? hash : `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}
