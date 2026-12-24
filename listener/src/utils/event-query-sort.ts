import { DisplayEvent } from '../types/display-event';
import { ValidationError } from './validation';

/** Metadata fields supported by event list query sorting. */
export const SUPPORTED_EVENT_SORT_FIELDS = [
  'ledger',
  'receivedAt',
  'eventName',
  'eventId',
  'contractAddress',
  'type',
] as const;

export type EventSortField = (typeof SUPPORTED_EVENT_SORT_FIELDS)[number];
export type EventSortOrder = 'asc' | 'desc';

export interface EventSortOptions {
  sortBy: EventSortField;
  sortOrder: EventSortOrder;
}

export const DEFAULT_EVENT_SORT: EventSortOptions = {
  sortBy: 'receivedAt',
  sortOrder: 'desc',
};

function normalizeSortField(raw: string | null): EventSortField | null {
  if (raw === null) return null;
  const aliases: Record<string, EventSortField> = {
    ledger: 'ledger',
    receivedAt: 'receivedAt',
    received_at: 'receivedAt',
    eventName: 'eventName',
    event_name: 'eventName',
    eventId: 'eventId',
    event_id: 'eventId',
    contractAddress: 'contractAddress',
    contract_address: 'contractAddress',
    type: 'type',
  };
  return aliases[raw] ?? null;
}

export function parseEventSortParams(
  rawSortBy: string | null,
  rawSortOrder: string | null,
): EventSortOptions {
  if (rawSortBy === null || rawSortBy === '') {
    const order = rawSortOrder === null || rawSortOrder === '' ? 'desc' : rawSortOrder.toLowerCase();
    if (order !== 'asc' && order !== 'desc') {
      throw new ValidationError({
        field: 'sortOrder',
        message: "must be 'asc' or 'desc'",
      });
    }
    return { ...DEFAULT_EVENT_SORT, sortOrder: order };
  }

  const sortBy = normalizeSortField(rawSortBy);
  if (!sortBy) {
    throw new ValidationError({
      field: 'sortBy',
      message: `unsupported sort field '${rawSortBy}'; supported fields: ${SUPPORTED_EVENT_SORT_FIELDS.join(', ')}`,
    });
  }

  const order =
    rawSortOrder === null || rawSortOrder === ''
      ? 'desc'
      : rawSortOrder.toLowerCase();
  if (order !== 'asc' && order !== 'desc') {
    throw new ValidationError({
      field: 'sortOrder',
      message: "must be 'asc' or 'desc'",
    });
  }

  return { sortBy, sortOrder: order };
}

function compareString(a: string, b: string): number {
  return a.localeCompare(b);
}

export function sortEventRecords(
  events: readonly DisplayEvent[],
  options: EventSortOptions = DEFAULT_EVENT_SORT,
): DisplayEvent[] {
  const sorted = [...events];
  const direction = options.sortOrder === 'asc' ? 1 : -1;

  sorted.sort((a, b) => {
    let comparison = 0;
    switch (options.sortBy) {
      case 'ledger':
        comparison = a.ledger - b.ledger;
        break;
      case 'receivedAt':
        comparison = a.receivedAt - b.receivedAt;
        break;
      case 'eventName':
        comparison = compareString(a.eventName ?? '', b.eventName ?? '');
        break;
      case 'eventId':
        comparison = compareString(a.eventId, b.eventId);
        break;
      case 'contractAddress':
        comparison = compareString(a.contractAddress, b.contractAddress);
        break;
      case 'type':
        comparison = compareString(a.type, b.type);
        break;
    }
    if (comparison !== 0) return comparison * direction;

    // Stable deterministic tie-breaker independent of the selected sort direction.
    const ledgerTie = a.ledger - b.ledger;
    if (ledgerTie !== 0) return ledgerTie;
    return compareString(a.eventId, b.eventId);
  });

  return sorted;
}
