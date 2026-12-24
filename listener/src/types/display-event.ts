import { RawEventPayload, TransactionMetadata } from './transaction-metadata';
import type { EventProcessingProvenance } from '../services/event-provenance';
import type { EventSourceMetadata } from '../services/event-source-metadata';
import type { EventTransformationResult } from '../services/event-transformation-profiles';

export interface DisplayEvent {
  eventId: string;
  contractAddress: string;
  eventName: string | null;
  /** Stellar network identifier used to retrieve this event. */
  network: string;
  ledger: number;
  type: string;
  topic: string[];
  value: string;
  txHash?: string;
  receivedAt: number;
  /** Blockchain transaction context enriched during ingestion. */
  txMetadata?: TransactionMetadata;
  /** Version of the stored transaction metadata representation. */
  metadataVersion?: number;
  /** Original metadata value, retained when the response model is normalized. */
  rawTxMetadata?: unknown;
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
