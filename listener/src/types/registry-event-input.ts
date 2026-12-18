import * as StellarSDK from '@stellar/stellar-sdk';
import { RawEventPayload, TransactionMetadata } from './transaction-metadata';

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
}
