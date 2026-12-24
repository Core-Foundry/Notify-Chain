/**
 * Event Topic Lookup Service
 *
 * Provides topic-hash-based event lookup support for Soroban events.
 * Developers can search for events using their event topic identifiers
 * (hashes) and filter results using documented rules.
 *
 * Problem Solved:
 * - Developers need a reliable way to locate Soroban event records using
 *   topic identifiers.
 * - Different search criteria should work together according to documented
 *   combining rules (AND for same topic, OR across topic indices).
 * - Invalid hashes should be rejected with clear error messages.
 *
 * Solution:
 * - Accept topic hashes as query parameters
 * - Validate hash format and length
 * - Return matching records with metadata
 * - Support multiple topic criteria with clear combining rules
 * - Provide structured error responses for invalid input
 *
 * Usage Example:
 * ```ts
 * // Single topic match
 * GET /api/events?topic[0]=abc123...
 *
 * // Multiple criteria (AND)
 * GET /api/events?topic[0]=abc123...&topic[1]=def456...
 *
 * // Multiple criteria (OR on same index)
 * GET /api/events?topic[0]=abc123...&topic[0]=xyz789...
 *
 * // With pagination
 * GET /api/events?topic[0]=abc123...&limit=50&offset=0
 * ```
 */

import { DisplayEvent } from '../types/display-event';
import { EventRegistry } from '../store/event-registry';

// ---------------------------------------------------------------------------
// Type definitions
// ---------------------------------------------------------------------------

/** Represents a single topic hash criterion. */
export interface TopicHashCriterion {
  /** Topic index (0, 1, 2, or 3 — Soroban supports up to 4 topics). */
  index: number;
  /** Hash value to match against. */
  hash: string;
}

/** Query parameters for topic-based event lookup. */
export interface TopicLookupQuery {
  /** Topic criteria grouped by index. */
  topicCriteria: Map<number, string[]>;
  /** Maximum results to return (default: 100, max: 1000). */
  limit?: number;
  /** Offset for pagination (default: 0). */
  offset?: number;
  /** Contract address to filter by (optional). */
  contractAddress?: string;
  /** Event name to filter by (optional). */
  eventName?: string;
  /** Minimum ledger sequence (optional). */
  minLedger?: number;
  /** Maximum ledger sequence (optional). */
  maxLedger?: number;
}

/** Result of topic lookup query. */
export interface TopicLookupResult {
  /** Matching events. */
  events: DisplayEvent[];
  /** Total count of matching events (before pagination). */
  totalCount: number;
  /** Applied limit. */
  limit: number;
  /** Applied offset. */
  offset: number;
  /** Number of events returned (may be less than limit). */
  count: number;
  /** Metadata about the query. */
  metadata: {
    topicIndicesQueried: number[];
    contractAddressFilter?: string;
    eventNameFilter?: string;
    ledgerRange?: { min: number; max: number };
    queryTime: number; // milliseconds
  };
}

/** Validation error details. */
export interface ValidationError {
  field: string;
  reason: string;
  value?: unknown;
}

/** Result of query validation. */
export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Soroban supports up to 4 indexed topics. */
const MAX_TOPIC_INDEX = 3;

/** Expected hash length (SHA-256 hex = 64 chars, or 32 bytes base64-ish). */
const VALID_HASH_LENGTHS = [64]; // 256-bit hex

/** Maximum query results per request. */
const MAX_LIMIT = 1000;

/** Default query results limit. */
const DEFAULT_LIMIT = 100;

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Validates a topic hash for correct format and length.
 *
 * @param hash - The hash string to validate
 * @returns true if valid, false otherwise
 */
export function isValidHash(hash: string): boolean {
  if (typeof hash !== 'string' || hash.length === 0) {
    return false;
  }

  // Allow hex hashes (256-bit = 64 chars)
  if (/^[0-9a-fA-F]+$/.test(hash)) {
    return VALID_HASH_LENGTHS.includes(hash.length);
  }

  // Allow base64-url hashes (256-bit = 43-44 chars)
  if (/^[A-Za-z0-9_-]+={0,2}$/.test(hash)) {
    return hash.length >= 43 && hash.length <= 44;
  }

  return false;
}

/**
 * Validates topic index is within allowed range.
 *
 * @param index - The topic index to validate
 * @returns true if valid, false otherwise
 */
export function isValidTopicIndex(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index <= MAX_TOPIC_INDEX;
}

/**
 * Validates a TopicLookupQuery for correctness.
 *
 * @param query - Query to validate
 * @returns ValidationResult with errors if any
 */
export function validateTopicQuery(query: TopicLookupQuery): ValidationResult {
  const errors: ValidationError[] = [];

  // Validate topic criteria
  if (query.topicCriteria.size === 0) {
    errors.push({
      field: 'topicCriteria',
      reason: 'At least one topic criterion must be provided',
    });
  }

  // Validate each topic criterion
  for (const [index, hashes] of query.topicCriteria) {
    if (!isValidTopicIndex(index)) {
      errors.push({
        field: `topicCriteria[${index}]`,
        reason: `Topic index must be between 0 and ${MAX_TOPIC_INDEX}`,
        value: index,
      });
    }

    if (!Array.isArray(hashes) || hashes.length === 0) {
      errors.push({
        field: `topicCriteria[${index}]`,
        reason: 'Topic hashes array must be non-empty',
      });
    }

    for (const hash of hashes) {
      if (!isValidHash(hash)) {
        errors.push({
          field: `topicCriteria[${index}]`,
          reason: 'Invalid hash format (must be 64-char hex or 43-44 char base64-url)',
          value: hash,
        });
      }
    }
  }

  // Validate limit
  if (query.limit !== undefined) {
    if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_LIMIT) {
      errors.push({
        field: 'limit',
        reason: `Limit must be an integer between 1 and ${MAX_LIMIT}`,
        value: query.limit,
      });
    }
  }

  // Validate offset
  if (query.offset !== undefined) {
    if (!Number.isInteger(query.offset) || query.offset < 0) {
      errors.push({
        field: 'offset',
        reason: 'Offset must be a non-negative integer',
        value: query.offset,
      });
    }
  }

  // Validate ledger range
  if (query.minLedger !== undefined && query.maxLedger !== undefined) {
    if (query.minLedger > query.maxLedger) {
      errors.push({
        field: 'ledgerRange',
        reason: 'minLedger must not be greater than maxLedger',
        value: { min: query.minLedger, max: query.maxLedger },
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

// ---------------------------------------------------------------------------
// Query Parser
// ---------------------------------------------------------------------------

/**
 * Parses query parameters into a TopicLookupQuery.
 * Handles both single-value and array-value parameters.
 *
 * URL examples:
 *   ?topic[0]=abc123...&topic[1]=def456...  (AND between indices)
 *   ?topic[0]=abc123...&topic[0]=xyz789...  (OR within same index)
 *   ?topic[0]=abc&topic[0]=def&limit=50     (mixed)
 *
 * @param params - Parsed URL parameters
 * @returns TopicLookupQuery or null if parsing fails
 */
export function parseTopicQuery(params: Record<string, string | string[]>): TopicLookupQuery {
  const topicCriteria = new Map<number, string[]>();

  // Parse topic criteria from parameters
  for (const [key, value] of Object.entries(params)) {
    // Look for topic[N] pattern
    const match = key.match(/^topic\[(\d+)\]$/);
    if (match) {
      const index = parseInt(match[1], 10);
      const values = Array.isArray(value) ? value : [value];

      if (!topicCriteria.has(index)) {
        topicCriteria.set(index, []);
      }

      // Collect all hashes for this index (OR semantics within index)
      topicCriteria.get(index)!.push(...values);
    }
  }

  // Parse pagination
  const limit = params.limit ? Math.min(parseInt(params.limit as string, 10), MAX_LIMIT) : DEFAULT_LIMIT;
  const offset = params.offset ? Math.max(parseInt(params.offset as string, 10), 0) : 0;

  // Parse filters
  const contractAddress = params.contractAddress as string | undefined;
  const eventName = params.eventName as string | undefined;
  const minLedger = params.minLedger ? parseInt(params.minLedger as string, 10) : undefined;
  const maxLedger = params.maxLedger ? parseInt(params.maxLedger as string, 10) : undefined;

  return {
    topicCriteria,
    limit: Number.isNaN(limit) ? DEFAULT_LIMIT : limit,
    offset: Number.isNaN(offset) ? 0 : offset,
    contractAddress,
    eventName,
    minLedger,
    maxLedger,
  };
}

// ---------------------------------------------------------------------------
// Event Lookup Service
// ---------------------------------------------------------------------------

/**
 * Service for topic-hash-based event lookup and filtering.
 */
export class EventTopicLookupService {
  constructor(private readonly eventRegistry: EventRegistry) {}

  /**
   * Execute a topic-based event lookup query.
   *
   * Combining rules:
   * - Within the same topic index: OR (match any hash)
   * - Across different indices: AND (must match all indices queried)
   *
   * Example:
   *   topic[0]=abc AND topic[0]=def  →  topic[0] is 'abc' OR 'def'
   *   topic[0]=abc AND topic[1]=def  →  topic[0] is 'abc' AND topic[1] is 'def'
   *
   * @param query - Query with validated criteria
   * @returns Results matching all criteria
   */
  lookup(query: TopicLookupQuery): TopicLookupResult {
    const startTime = Date.now();
    const allEvents = this.eventRegistry.listAll();

    // Filter by topic criteria (AND across indices, OR within same index)
    let filtered = allEvents.filter((event) => this.matchesTopicCriteria(event, query.topicCriteria));

    // Apply additional filters
    if (query.contractAddress) {
      filtered = filtered.filter((e) => e.contractAddress === query.contractAddress);
    }

    if (query.eventName) {
      filtered = filtered.filter((e) => e.eventName === query.eventName);
    }

    if (query.minLedger !== undefined) {
      filtered = filtered.filter((e) => e.ledger >= query.minLedger!);
    }

    if (query.maxLedger !== undefined) {
      filtered = filtered.filter((e) => e.ledger <= query.maxLedger!);
    }

    // Sort by receivedAt descending (most recent first)
    filtered.sort((a, b) => b.receivedAt - a.receivedAt);

    const totalCount = filtered.length;
    const limit = query.limit ?? DEFAULT_LIMIT;
    const offset = query.offset ?? 0;

    // Apply pagination
    const events = filtered.slice(offset, offset + limit);

    const queryTime = Date.now() - startTime;

    return {
      events,
      totalCount,
      limit,
      offset,
      count: events.length,
      metadata: {
        topicIndicesQueried: Array.from(query.topicCriteria.keys()).sort((a, b) => a - b),
        contractAddressFilter: query.contractAddress,
        eventNameFilter: query.eventName,
        ledgerRange: query.minLedger || query.maxLedger
          ? { min: query.minLedger ?? 0, max: query.maxLedger ?? Number.MAX_SAFE_INTEGER }
          : undefined,
        queryTime,
      },
    };
  }

  /**
   * Check if an event matches all topic criteria.
   * Within same index: OR (match any hash)
   * Across indices: AND (all indices must match)
   *
   * @private
   */
  private matchesTopicCriteria(event: DisplayEvent, criteria: Map<number, string[]>): boolean {
    // Must match criteria for ALL indices that were queried
    for (const [index, hashes] of criteria) {
      if (index >= event.topic.length) {
        // Event doesn't have this topic index
        return false;
      }

      // Check if event's topic[index] matches ANY of the hashes (OR)
      const eventHash = event.topic[index];
      const matches = hashes.some((h) => this.hashesEqual(eventHash, h));

      if (!matches) {
        // This index didn't match any of the criteria hashes
        return false;
      }
    }

    return true;
  }

  /**
   * Compare two hash values for equality, handling both hex and base64 formats.
   *
   * @private
   */
  private hashesEqual(hash1: string, hash2: string): boolean {
    // Direct comparison for same format
    if (hash1 === hash2) {
      return true;
    }

    // Normalize to lowercase hex for comparison
    const normalize = (h: string): string => h.toLowerCase();
    return normalize(hash1) === normalize(hash2);
  }

  /**
   * Query events using topic hashes with query parameter parsing.
   *
   * @param params - Raw URL query parameters
   * @returns TopicLookupResult or error result
   */
  queryByTopics(params: Record<string, string | string[]>): TopicLookupResult | { error: ValidationError[] } {
    // Parse query parameters
    const query = parseTopicQuery(params);

    // Validate query
    const validation = validateTopicQuery(query);
    if (!validation.valid) {
      return { error: validation.errors };
    }

    // Execute lookup
    return this.lookup(query);
  }
}

/**
 * Factory function to create a lookup service bound to a specific registry.
 */
export function createEventTopicLookupService(
  eventRegistry: EventRegistry,
): EventTopicLookupService {
  return new EventTopicLookupService(eventRegistry);
}
