import {
  buildEventSourceMetadata,
  eventSourceMetadataFromProvenance,
} from './event-source-metadata';

describe('event source metadata', () => {
  it('keeps missing fields as null and trims supplied identifiers', () => {
    expect(buildEventSourceMetadata({})).toEqual({
      network: null,
      contract: null,
      ledger: null,
      ingestionPath: null,
    });

    expect(
      buildEventSourceMetadata({
        network: '  testnet ',
        contract: ' CABC ',
        ledger: 12,
        ingestionPath: 'rpc-poll',
      }),
    ).toEqual({
      network: 'testnet',
      contract: 'CABC',
      ledger: 12,
      ingestionPath: 'rpc-poll',
    });
  });

  it('maps persisted provenance into queryable source metadata', () => {
    expect(
      eventSourceMetadataFromProvenance({
        network: 'mainnet',
        contract: 'CABC',
        ledger: 100,
        ingestionPath: 'backfill',
      }),
    ).toEqual({
      network: 'mainnet',
      contract: 'CABC',
      ledger: 100,
      ingestionPath: 'backfill',
    });
    expect(eventSourceMetadataFromProvenance(null)).toBeNull();
  });
});
