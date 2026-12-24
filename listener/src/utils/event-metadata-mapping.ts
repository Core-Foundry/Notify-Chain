import { MetadataStatus, TransactionMetadata } from '../types/transaction-metadata';

export const CURRENT_EVENT_METADATA_VERSION = 2;
export const SUPPORTED_EVENT_METADATA_VERSIONS = [1, CURRENT_EVENT_METADATA_VERSION] as const;

export class UnsupportedEventMetadataVersionError extends Error {
  constructor(public readonly version: number) {
    super(`Unsupported event metadata version: ${version}`);
    this.name = 'UnsupportedEventMetadataVersionError';
  }
}

export class InvalidEventMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEventMetadataError';
  }
}

export interface MappedEventMetadata {
  metadataVersion: typeof CURRENT_EVENT_METADATA_VERSION;
  txMetadata: TransactionMetadata;
  rawTxMetadata: unknown;
}

const REQUIRED_METADATA_FIELDS = [
  'txHash',
  'ledgerSequence',
  'transactionIndex',
  'operationIndex',
] as const;

const METADATA_STATUSES: MetadataStatus[] = ['complete', 'partial', 'unavailable'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nullableString(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new InvalidEventMetadataError(`Event metadata field "${field}" must be a string or null`);
  }
  return value;
}

function nullableNumber(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new InvalidEventMetadataError(
      `Event metadata field "${field}" must be a finite number or null`,
    );
  }
  return value;
}

function nullableBoolean(value: unknown, field: string): boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') {
    throw new InvalidEventMetadataError(
      `Event metadata field "${field}" must be a boolean or null`,
    );
  }
  return value;
}

function readStatus(value: unknown): MetadataStatus | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !METADATA_STATUSES.includes(value as MetadataStatus)) {
    throw new InvalidEventMetadataError(
      'Event metadata field "metadataStatus" must be complete, partial, or unavailable',
    );
  }
  return value as MetadataStatus;
}

function readMissingFields(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((field) => typeof field !== 'string')) {
    throw new InvalidEventMetadataError(
      'Event metadata field "missingFields" must be an array of strings',
    );
  }
  return [...value];
}

function mapMetadataFields(
  metadata: Record<string, unknown>,
  allowLegacyDefaults: boolean,
): TransactionMetadata {
  if (!allowLegacyDefaults) {
    for (const field of [
      ...REQUIRED_METADATA_FIELDS,
      'operationType',
      'sourceAccount',
      'ledgerClosedAt',
      'inSuccessfulContractCall',
      'metadataStatus',
      'missingFields',
    ]) {
      if (!Object.prototype.hasOwnProperty.call(metadata, field)) {
        throw new InvalidEventMetadataError(`Event metadata is missing required field "${field}"`);
      }
    }
  }

  const txHash = nullableString(metadata.txHash, 'txHash');
  const ledgerSequence = nullableNumber(metadata.ledgerSequence, 'ledgerSequence');
  const transactionIndex = nullableNumber(metadata.transactionIndex, 'transactionIndex');
  const operationIndex = nullableNumber(metadata.operationIndex, 'operationIndex');
  const operationType = nullableString(metadata.operationType, 'operationType');
  const sourceAccount = nullableString(metadata.sourceAccount, 'sourceAccount');
  const ledgerClosedAt = nullableString(metadata.ledgerClosedAt, 'ledgerClosedAt');
  const inSuccessfulContractCall = nullableBoolean(
    metadata.inSuccessfulContractCall,
    'inSuccessfulContractCall',
  );
  const explicitMissingFields = readMissingFields(metadata.missingFields);
  const missingFields =
    explicitMissingFields ??
    REQUIRED_METADATA_FIELDS.filter(
      (field) => metadata[field] === undefined || metadata[field] === null,
    );
  const hasIdentity = REQUIRED_METADATA_FIELDS.some(
    (field) => metadata[field] !== undefined && metadata[field] !== null,
  );
  const derivedStatus: MetadataStatus = !hasIdentity
    ? 'unavailable'
    : missingFields.length === 0
      ? 'complete'
      : 'partial';
  const metadataStatus = readStatus(metadata.metadataStatus) ?? derivedStatus;
  const reason =
    metadata.reason === undefined
      ? undefined
      : (nullableString(metadata.reason, 'reason') ?? undefined);

  return {
    txHash,
    ledgerSequence,
    transactionIndex,
    operationIndex,
    operationType,
    sourceAccount,
    ledgerClosedAt,
    inSuccessfulContractCall,
    metadataStatus,
    missingFields,
    ...(reason === undefined ? {} : { reason }),
  };
}

/**
 * Converts stored transaction metadata to the current response shape without
 * discarding the original representation.
 */
export function mapEventMetadata(version: number, storedMetadata: unknown): MappedEventMetadata {
  if (!(SUPPORTED_EVENT_METADATA_VERSIONS as readonly number[]).includes(version)) {
    throw new UnsupportedEventMetadataVersionError(version);
  }
  if (!isRecord(storedMetadata)) {
    throw new InvalidEventMetadataError('Event metadata must be an object');
  }

  return {
    metadataVersion: CURRENT_EVENT_METADATA_VERSION,
    txMetadata: mapMetadataFields(storedMetadata, version === 1),
    rawTxMetadata: storedMetadata,
  };
}
