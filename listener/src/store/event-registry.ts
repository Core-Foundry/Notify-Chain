import { DisplayEvent } from '../types/display-event';
import { RegistryEventInput } from '../types/registry-event-input';
import { formatScValArray, formatScValValue } from '../utils/scval-format';
import logger from '../utils/logger';
import { CURRENT_EVENT_METADATA_VERSION } from '../utils/event-metadata-mapping';
import { DEFAULT_EVENT_SORT, sortEventRecords, type EventSortOptions } from '../utils/event-query-sort';
import { buildEventSourceMetadata, type EventSourceMetadata } from '../services/event-source-metadata';

const DEFAULT_MAX_EVENTS = 10000;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const UNKNOWN_NETWORK = 'unknown';

export type RegistryListener = (event: DisplayEvent) => void;

export class EventRegistry {
  private readonly events = new Map<string, DisplayEvent>();
  private readonly listeners = new Set<RegistryListener>();
  private readonly contractTtls = new Map<string, number>();
  private readonly maxEvents: number;
  private ttlMs: number;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private lastIngestedLedger: number | null = null;
  private lastIngestedAt: number | null = null;
  private maxLedgerSeen: number | null = null;

  constructor(maxEvents = DEFAULT_MAX_EVENTS, ttlMs = DEFAULT_TTL_MS) {
    if (!Number.isInteger(maxEvents) || maxEvents < 1) {
      throw new Error('maxEvents must be a positive integer');
    }
    if (!Number.isFinite(ttlMs) || ttlMs < 1) {
      throw new Error('ttlMs must be a positive number');
    }
    this.maxEvents = maxEvents;
    this.ttlMs = ttlMs;
  }

  startCleanup(intervalMs = 60_000): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => this.pruneExpired(), intervalMs);
  }

  setTtlMs(ttlMs: number): void {
    if (!Number.isFinite(ttlMs) || ttlMs < 1) {
      throw new Error('ttlMs must be a positive number');
    }
    this.ttlMs = ttlMs;
  }

  setContractTtlMs(contractAddress: string, ttlMs: number): void {
    if (!Number.isFinite(ttlMs) || ttlMs < 1) {
      throw new Error('ttlMs must be a positive number');
    }
    this.contractTtls.set(contractAddress.trim(), ttlMs);
  }

  getTtlForContract(contractAddress?: string | null): number {
    if (contractAddress && this.contractTtls.has(contractAddress.trim())) {
      return this.contractTtls.get(contractAddress.trim())!;
    }
    return this.ttlMs;
  }

  stopCleanup(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  pruneExpired(): number {
    const now = Date.now();
    let removed = 0;
    for (const [key, event] of this.events) {
      const ttl = this.getTtlForContract(event.contractAddress);
      const cutoff = now - ttl;
      if (event.receivedAt < cutoff) {
        this.events.delete(key);
        removed++;
      }
    }
    if (removed > 0) {
      logger.info('Pruned expired events from registry', { removed, remaining: this.events.size });
    }
    return removed;
  }

  addFromInput(input: RegistryEventInput): DisplayEvent {
    const network = input.network?.trim().toLowerCase() || UNKNOWN_NETWORK;
    const eventKey = this.getEventKey(input.eventId, input.contractAddress, network);
    const existing = this.events.get(eventKey);
    if (existing) {
      return existing;
    }

    const topic = formatScValArray(input.topic);
    const value = formatScValValue(input.value);
    const eventName = input.eventName ?? topic[0] ?? null;
    const sourceMetadata: EventSourceMetadata =
      input.sourceMetadata ?? buildEventSourceMetadata({
        network: null,
        contract: input.contractAddress,
        ledger: input.ledger,
        ingestionPath: null,
      });
    const displayEvent: DisplayEvent = {
      eventId: input.eventId,
      contractAddress: input.contractAddress,
      eventName,
      network,
      ledger: input.ledger,
      type: input.type,
      topic,
      value,
      txHash: input.txHash,
      receivedAt: Date.now(),
      // Preserve the decoded payload exactly as ingested. Falls back to a
      // snapshot of the decoded values when the caller did not supply one.
      rawPayload: input.rawPayload ?? {
        eventId: input.eventId,
        contractAddress: input.contractAddress,
        eventName,
        ledger: input.ledger,
        type: input.type,
        topic: [...topic],
        value,
        txHash: input.txHash,
      },
      txMetadata: input.txMetadata,
      metadataVersion:
        input.metadataVersion ??
        (input.txMetadata === undefined ? undefined : CURRENT_EVENT_METADATA_VERSION),
      rawTxMetadata:
        input.rawTxMetadata !== undefined ? input.rawTxMetadata : input.txMetadata,
      provenance: input.provenance,
      sourceMetadata,
      ...(input.transformedPayload !== undefined
        ? { transformedPayload: input.transformedPayload }
        : {}),
      ...(input.transformation !== undefined ? { transformation: input.transformation } : {}),
    };

    this.events.set(eventKey, displayEvent);
    this.notify(displayEvent);
    this.lastIngestedLedger = displayEvent.ledger;
    this.lastIngestedAt = displayEvent.receivedAt;
    this.maxLedgerSeen =
      this.maxLedgerSeen === null
        ? displayEvent.ledger
        : Math.max(this.maxLedgerSeen, displayEvent.ledger);

    if (this.events.size > this.maxEvents) {
      const evicted = this.events.size - this.maxEvents;
      const oldestKeys = Array.from(this.events.keys()).slice(0, evicted);
      oldestKeys.forEach((key) => this.events.delete(key));
      logger.warn('Event registry at capacity, evicting oldest events', {
        maxEvents: this.maxEvents,
        evicted,
      });
    }

    return displayEvent;
  }

  getEvents(limit?: number, network?: string): DisplayEvent[] {
    const events = Array.from(this.events.values()).filter(
      (event) => network === undefined || event.network === network.trim().toLowerCase(),
    );
  getEvents(limit?: number, offset: number = 0): DisplayEvent[] {
    const events = Array.from(this.events.values());
    const endIndex = Math.max(0, events.length - Math.max(0, offset));
    const startIndex =
      limit === undefined ? 0 : Math.max(0, endIndex - Math.max(0, limit));
    return events.slice(startIndex, endIndex);
  getEvents(limit?: number, sortOptions: EventSortOptions = DEFAULT_EVENT_SORT): DisplayEvent[] {
    const events = sortEventRecords(Array.from(this.events.values()), sortOptions);
    if (limit === undefined || limit >= events.length) {
      return events;
    }
    return events.slice(0, limit);
  }

  /**
   * Returns all events in the registry.
   * Used by services that need to filter or search across all events.
   */
  listAll(): DisplayEvent[] {
    return Array.from(this.events.values());
  }

  /**
   * Returns all events whose ledger number falls within [startLedger, endLedger] (inclusive),
   * in ascending ledger order. Events in the same ledger keep their ingestion order.
   * Insertion order alone is not enough: backfills and reorg replays can store an
   * older ledger after a newer one.
   * The caller is responsible for validating the range before calling this method.
   */
  getEventsByLedgerRange(startLedger: number, endLedger: number, network?: string): DisplayEvent[] {
    return Array.from(this.events.values()).filter(
      (event) =>
        event.ledger >= startLedger &&
        event.ledger <= endLedger &&
        (network === undefined || event.network === network.trim().toLowerCase()),
  getEventsByLedgerRange(
    startLedger: number,
    endLedger: number,
    sortOptions: EventSortOptions = DEFAULT_EVENT_SORT,
  ): DisplayEvent[] {
    return sortEventRecords(
      Array.from(this.events.values()).filter(
        (event) => event.ledger >= startLedger && event.ledger <= endLedger,
      ),
      sortOptions,
    );
  }

  /**
   * Returns records for unique event identifiers in request order. When an
   * identifier matches multiple contracts, every matching event is returned.
   */
  getEventsByIds(eventIds: string[], network?: string): DisplayEvent[] {
    const uniqueIds = [...new Set(eventIds)];
    const requestedIds = new Set(uniqueIds);
    const matched = new Map<string, DisplayEvent[]>();

    for (const event of this.events.values()) {
      if (
        requestedIds.has(event.eventId) &&
        (network === undefined || event.network === network.trim().toLowerCase())
      ) {
        const events = matched.get(event.eventId) ?? [];
        events.push(event);
        matched.set(event.eventId, events);
      }
    }

    return uniqueIds.flatMap((eventId) => matched.get(eventId) ?? []);
  }

  /**
   * Subscribe to events stored after this call. Duplicate inputs that return
   * the existing record do not notify listeners. Returns an unsubscribe function.
   */
  subscribe(listener: RegistryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  count(network?: string): number {
    if (network === undefined) return this.events.size;
    const normalizedNetwork = network.trim().toLowerCase();
    return Array.from(this.events.values()).filter((event) => event.network === normalizedNetwork)
      .length;
  }

  has(eventId: string, contractAddress: string, network?: string): boolean {
    if (network !== undefined) {
      return this.events.has(
        this.getEventKey(eventId, contractAddress, network.trim().toLowerCase()),
      );
    }
    return Array.from(this.events.values()).some(
      (event) => event.eventId === eventId && event.contractAddress === contractAddress,
    );
  }

  /**
   * Internal lookup for processing provenance associated with a stored event.
   * Returns an independent copy to keep the registry record immutable.
   */
  getProvenance(eventId: string, contractAddress: string): DisplayEvent['provenance'] {
    const event = this.events.get(this.getEventKey(eventId, contractAddress));
    if (!event?.provenance) return undefined;
    return {
      origin: { ...event.provenance.origin },
      stages: [...event.provenance.stages],
    };
  }

  /**
   * Returns ingestion metadata for the most recently ingested event.
   * Used by observability endpoints (e.g. indexing health).
   */
  getIngestionSnapshot(): {
    lastIngestedLedger: number | null;
    lastIngestedAt: number | null;
    maxLedgerSeen: number | null;
  } {
    return {
      lastIngestedLedger: this.lastIngestedLedger,
      lastIngestedAt: this.lastIngestedAt,
      maxLedgerSeen: this.maxLedgerSeen,
    };
  }

  clear(): void {
    this.events.clear();
    this.lastIngestedLedger = null;
    this.lastIngestedAt = null;
    this.maxLedgerSeen = null;
  }

  private getEventKey(eventId: string, contractAddress: string, network: string): string {
    return `${network}:${contractAddress}:${eventId}`;
  }

  private notify(event: DisplayEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

export const eventRegistry = new EventRegistry();
