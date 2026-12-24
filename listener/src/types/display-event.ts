import { RawEventPayload, TransactionMetadata } from './transaction-metadata';
import type { EventProcessingProvenance } from '../services/event-provenance';
import type { EventSourceMetadata } from '../services/event-source-metadata';
import type { EventTransformationResult } from '../services/event-transformation-profiles';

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
  /** Source provenance enriched during ingestion (#1307). */
  sourceMetadata?: EventSourceMetadata;
  /** Output of contract-specific transformation profiles, when configured (#1303/#1304). */
  transformedPayload?: Record<string, unknown>;
  transformation?: EventTransformationResult['summary'];
}
