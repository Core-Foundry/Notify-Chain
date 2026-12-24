import * as StellarSDK from '@stellar/stellar-sdk';
import { RawEventPayload, TransactionMetadata } from './transaction-metadata';
import type { EventProcessingProvenance } from '../services/event-provenance';
import type { EventSourceMetadata } from '../services/event-source-metadata';
import type { EventTransformationResult } from '../services/event-transformation-profiles';

export interface RegistryEventInput {
  eventId: string;
  contractAddress: string;
  eventName: string | null;
  /** Stellar network identifier; omitted inputs are stored in the `unknown` scope. */
  network?: string;
  ledger: number;
  type: string;
  topic: StellarSDK.xdr.ScVal[];
  value: StellarSDK.xdr.ScVal;
  txHash?: string;
  /** Optional transaction context resolved before registration. */
  txMetadata?: TransactionMetadata;
  /** Version for historical transaction metadata representations. */
  metadataVersion?: number;
  /** Original transaction metadata, when it differs from the current typed representation. */
  rawTxMetadata?: unknown;
  /** Optional raw payload to preserve verbatim on the stored event. */
  rawPayload?: RawEventPayload;
  /** Optional provenance associated with a successfully normalized event. */
  provenance?: EventProcessingProvenance;
  /** Optional source provenance enriched during ingestion (#1307). */
  sourceMetadata?: EventSourceMetadata;
  /** Optional contract-specific transformation output (#1303/#1304). */
  transformedPayload?: Record<string, unknown>;
  transformation?: EventTransformationResult['summary'];
}
