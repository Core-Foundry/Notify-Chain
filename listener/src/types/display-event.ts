import { RawEventPayload, TransactionMetadata } from './transaction-metadata';
import type { EventProcessingProvenance } from '../services/event-provenance';

export interface DisplayEvent {
  eventId: string;
  contractAddress: string;
  eventName: string | null;
  ledger: number;
  type: string;
  topic: string[];
  value: string;
  txHash?: string;
  receivedAt: number;
  /** Blockchain transaction context enriched during ingestion. */
  txMetadata?: TransactionMetadata;
  /** The decoded event payload exactly as ingested, preserved unmodified. */
  rawPayload?: RawEventPayload;
  /** Processing origin and transformation stages; never mutates rawPayload. */
  provenance?: EventProcessingProvenance;
}
