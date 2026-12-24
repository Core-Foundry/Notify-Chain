import type { BlockchainEvent } from '../types/event';
import { downloadBlob } from './notificationExport';

export type EventExportFormat = 'json' | 'csv';

const CSV_HEADERS = [
  'eventId',
  'contractAddress',
  'eventName',
  'ledger',
  'type',
  'topic',
  'value',
  'txHash',
  'receivedAt',
  'notificationStatus',
  'relatedNotificationId',
] as const;

function escapeCsv(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function buildEventsCsv(events: BlockchainEvent[]): string {
  const rows = events.map((e) =>
    [
      e.eventId,
      e.contractAddress,
      e.eventName ?? '',
      String(e.ledger),
      e.type,
      JSON.stringify(e.topic ?? []),
      e.value ?? '',
      e.txHash ?? '',
      new Date(e.receivedAt).toISOString(),
      e.notificationStatus ?? '',
      e.relatedNotificationId ?? '',
    ]
      .map((v) => escapeCsv(String(v)))
      .join(','),
  );
  return [CSV_HEADERS.join(','), ...rows].join('\n');
}

export function buildEventsJson(events: BlockchainEvent[]): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      format: 'json',
      total: events.length,
      events,
    },
    null,
    2,
  );
}

export function exportSelectedEvents(events: BlockchainEvent[], format: EventExportFormat): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (format === 'csv') {
    downloadBlob(
      new Blob([buildEventsCsv(events)], { type: 'text/csv;charset=utf-8' }),
      `events_export_${stamp}.csv`,
    );
    return;
  }
  downloadBlob(
    new Blob([buildEventsJson(events)], { type: 'application/json;charset=utf-8' }),
    `events_export_${stamp}.json`,
  );
}
