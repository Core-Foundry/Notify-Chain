import {
  CURRENT_EVENT_METADATA_VERSION,
  InvalidEventMetadataError,
  mapEventMetadata,
  UnsupportedEventMetadataVersionError,
} from './event-metadata-mapping';

describe('mapEventMetadata', () => {
  it('maps legacy metadata to the current shape while preserving its original value', () => {
    const legacy = {
      txHash: 'tx-1',
      ledgerSequence: 10,
      transactionIndex: 2,
      operationIndex: 1,
      operationType: 'invoke_host_function',
      sourceAccount: 'GABC',
      ledgerClosedAt: '2026-01-01T00:00:00.000Z',
      inSuccessfulContractCall: true,
    };

    const result = mapEventMetadata(1, legacy);

    expect(result.metadataVersion).toBe(CURRENT_EVENT_METADATA_VERSION);
    expect(result.txMetadata).toMatchObject({
      txHash: 'tx-1',
      metadataStatus: 'complete',
      missingFields: [],
    });
    expect(result.rawTxMetadata).toBe(legacy);
  });

  it('accepts a complete current metadata record without changing its values', () => {
    const current = {
      txHash: 'tx-2',
      ledgerSequence: 11,
      transactionIndex: 0,
      operationIndex: 0,
      operationType: null,
      sourceAccount: null,
      ledgerClosedAt: null,
      inSuccessfulContractCall: null,
      metadataStatus: 'partial',
      missingFields: ['operationType'],
    };

    const result = mapEventMetadata(CURRENT_EVENT_METADATA_VERSION, current);

    expect(result.txMetadata).toMatchObject(current);
    expect(result.rawTxMetadata).toBe(current);
  });

  it('rejects malformed current metadata instead of silently inventing required fields', () => {
    expect(() => mapEventMetadata(2, { txHash: 'tx-1' })).toThrow(InvalidEventMetadataError);
  });

  it('reports unsupported metadata versions explicitly', () => {
    expect(() => mapEventMetadata(3, {})).toThrow(UnsupportedEventMetadataVersionError);
  });
});
