import { RawEventPayload, TransactionMetadata } from './transaction-metadata';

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
}
