/**
 * Event record retrieval abstraction (#1319).
 *
 * Today only notifications are archived: `processed_events` rows are the
 * *active* event records and are eventually deleted by retention, while the
 * archive (`notification_archive`) is the archival store that retains
 * event-linked records (`event_id`, `contract_address`) after their active
 * rows are removed. This module defines the single retrieval interface that
 * spans both, so callers can query an event record without knowing — or
 * caring — whether it currently lives in active or archival storage.
 *
 * Contract:
 * - `getEventRecord(eventId, contractAddress)` checks active storage first,
 *   then archival storage, and returns exactly one result.
 * - Every result identifies its origin: `origin: 'active' | 'archived'` plus
 *   an explicit `archived` boolean.
 * - Archived results remain distinguishable: they carry `archivedAt` and the
 *   archived-record shape (`ArchivedNotification`), never the active shape.
 * - Reader failures are treated as "not found in that tier" (logged) so one
 *   degraded store cannot break retrieval from the other.
 */

import logger from '../utils/logger';
import { ProcessedEventRecord } from './event-deduplication-service';
import { ArchivedNotification, ArchiveStore } from './archive-store';

/** Where a retrieved event record currently lives. */
export type EventRecordOrigin = 'active' | 'archived';

/** Minimal reader over active event records (`processed_events`). */
export interface ActiveEventRecordReader {
  getProcessedEvent(eventId: string, contractAddress: string): Promise<ProcessedEventRecord | null>;
}

/** Minimal reader over archived, event-linked records (`notification_archive`). */
export interface ArchivedEventRecordReader {
  getByEventId(eventId: string, contractAddress?: string): Promise<ArchivedNotification | null>;
}

/**
 * One retrieval outcome. The union is discriminated on `origin`, so consumers
 * can narrow to the active record shape or the archived record shape without
 * unsafe casts, and archived rows can never masquerade as active ones.
 */
export type EventRecordRetrievalResult =
  | { origin: 'active'; archived: false; record: ProcessedEventRecord }
  | { origin: 'archived'; archived: true; archivedAt: string; record: ArchivedNotification };

export interface EventRecordRetrievalDeps {
  /** Reads active `processed_events` rows (e.g. EventDeduplicationService). */
  activeReader?: ActiveEventRecordReader | null;
  /** Reads archived event-linked rows (e.g. NotificationArchiveEventReader). */
  archivedReader?: ArchivedEventRecordReader | null;
}

/**
 * Reader over archived event-linked records, backed by `ArchiveStore`.
 *
 * `ArchiveStore.getByEventId` resolves the most recently archived row for an
 * event identity; when a contract address is supplied it must match the
 * archived row's own address, otherwise the record is treated as absent so an
 * event id can never surface another contract's archived record.
 */
export class NotificationArchiveEventReader implements ArchivedEventRecordReader {
  constructor(private readonly store: ArchiveStore) {}

  async getByEventId(
    eventId: string,
    contractAddress?: string,
  ): Promise<ArchivedNotification | null> {
    const archived = await this.store.getByEventId(eventId);
    if (!archived) return null;
    if (contractAddress && archived.contractAddress !== contractAddress) {
      return null;
    }
    return archived;
  }
}

/**
 * The consistent retrieval interface for active and archived event records.
 *
 * Active storage is authoritative and consulted first; archival storage is a
 * fallback for records whose active rows have aged out. A null return means
 * the event identity is unknown to both tiers.
 */
export class EventRecordRetrievalService {
  private readonly activeReader: ActiveEventRecordReader | null;
  private readonly archivedReader: ArchivedEventRecordReader | null;

  constructor(deps: EventRecordRetrievalDeps = {}) {
    this.activeReader = deps.activeReader ?? null;
    this.archivedReader = deps.archivedReader ?? null;
  }

  async getEventRecord(
    eventId: string,
    contractAddress: string,
  ): Promise<EventRecordRetrievalResult | null> {
    if (this.activeReader) {
      try {
        const active = await this.activeReader.getProcessedEvent(eventId, contractAddress);
        if (active) {
          return { origin: 'active', archived: false, record: active };
        }
      } catch (error) {
        logger.warn('Active event record lookup failed; falling back to archive', {
          eventId,
          contractAddress,
          error,
        });
      }
    }

    if (this.archivedReader) {
      try {
        const archived = await this.archivedReader.getByEventId(eventId, contractAddress);
        if (archived) {
          return {
            origin: 'archived',
            archived: true,
            archivedAt: archived.archivedAt,
            record: archived,
          };
        }
      } catch (error) {
        logger.warn('Archived event record lookup failed', { eventId, contractAddress, error });
      }
    }

    return null;
  }
}
