import { xdr } from '@stellar/stellar-sdk';
import { EventRegistry } from '../store/event-registry';
import { ValidationError } from './validation';
import {
  SUPPORTED_EVENT_SORT_FIELDS,
  parseEventSortParams,
  sortEventRecords,
} from './event-query-sort';

describe('event query sorting', () => {
  it('documents and accepts every supported sort field', () => {
    expect(SUPPORTED_EVENT_SORT_FIELDS).toContain('ledger');
    expect(SUPPORTED_EVENT_SORT_FIELDS).toContain('receivedAt');
    for (const sortBy of SUPPORTED_EVENT_SORT_FIELDS) {
      expect(parseEventSortParams(sortBy, 'asc')).toEqual({
        sortBy,
        sortOrder: 'asc',
      });
    }
  });

  it('uses predictable receivedAt descending defaults', () => {
    expect(parseEventSortParams(null, null)).toEqual({
      sortBy: 'receivedAt',
      sortOrder: 'desc',
    });
  });

  it('rejects invalid fields and orders clearly', () => {
    expect(() => parseEventSortParams('payload', 'asc')).toThrow(ValidationError);
    expect(() => parseEventSortParams('ledger', 'sideways')).toThrow(ValidationError);
  });

  it('sorts ledger ascending and descending', () => {
    const registry = new EventRegistry(10);
    registry.addFromInput({
      eventId: 'evt-3',
      contractAddress: 'CABC',
      eventName: 'Third',
      ledger: 30,
      type: 'contract',
      topic: [xdr.ScVal.scvSymbol('Third')],
      value: xdr.ScVal.scvU32(3),
    });
    registry.addFromInput({
      eventId: 'evt-1',
      contractAddress: 'CABC',
      eventName: 'First',
      ledger: 10,
      type: 'contract',
      topic: [xdr.ScVal.scvSymbol('First')],
      value: xdr.ScVal.scvU32(1),
    });

    const events = registry.getEvents();
    expect(sortEventRecords(events, { sortBy: 'ledger', sortOrder: 'asc' }).map((event) => event.ledger))
      .toEqual([10, 30]);
    expect(sortEventRecords(events, { sortBy: 'ledger', sortOrder: 'desc' }).map((event) => event.ledger))
      .toEqual([30, 10]);
  });
});
