/**
 * Output formats for event endpoints (issue #1308).
 *
 * `GET /api/events` and `GET /api/events/history` accept `?format=`:
 *
 * - `json` (default) — the standard `{ success, data }` envelope, unchanged.
 * - `ndjson` — one event per line, each the same object JSON would return
 *   (`application/x-ndjson`). Suited to streaming consumers and `jq`.
 * - `csv` — one row per event with a header row (`text/csv`, RFC 4180).
 *
 * Field meaning is the same in every format: the same names and values as the
 * JSON event objects. CSV is flat, so `topic` is written as a JSON array
 * string, `null`/missing values are empty fields, and the nested
 * `txMetadata` / `rawPayload` objects are left out; use `json` or `ndjson` for
 * those.
 *
 * Any other `format` value is rejected with 400 and the list of supported
 * formats.
 */

import http from 'http';
import type { DisplayEvent } from '../types/display-event';
import { sendErr, sendOk, ErrorCode } from '../utils/response';

export const EVENT_OUTPUT_FORMATS = ['json', 'ndjson', 'csv'] as const;

export type EventOutputFormat = (typeof EVENT_OUTPUT_FORMATS)[number];

export const DEFAULT_EVENT_OUTPUT_FORMAT: EventOutputFormat = 'json';

/** Columns written for `csv`, in order. Names match the JSON event fields. */
export const EVENT_CSV_COLUMNS = [
  'eventId',
  'contractAddress',
  'eventName',
  'ledger',
  'type',
  'topic',
  'value',
  'txHash',
  'receivedAt',
] as const satisfies readonly (keyof DisplayEvent)[];

interface TextSerializer {
  contentType: string;
  serialize(events: readonly DisplayEvent[]): string;
}

function csvField(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) || text === '' ? `"${text.replace(/"/g, '""')}"` : text;
}

const TEXT_SERIALIZERS: Record<Exclude<EventOutputFormat, 'json'>, TextSerializer> = {
  ndjson: {
    contentType: 'application/x-ndjson; charset=utf-8',
    serialize: (events) => events.map((event) => `${JSON.stringify(event)}\n`).join(''),
  },
  csv: {
    contentType: 'text/csv; charset=utf-8',
    serialize: (events) =>
      [
        EVENT_CSV_COLUMNS.join(','),
        ...events.map((event) =>
          EVENT_CSV_COLUMNS.map((column) => csvField(event[column])).join(','),
        ),
      ].join('\r\n') + '\r\n',
  },
};

/** Serialize events as `ndjson` or `csv`. */
export function serializeEvents(
  format: Exclude<EventOutputFormat, 'json'>,
  events: readonly DisplayEvent[],
): { contentType: string; body: string } {
  const serializer = TEXT_SERIALIZERS[format];
  return { contentType: serializer.contentType, body: serializer.serialize(events) };
}

export type EventFormatResolution =
  | { ok: true; format: EventOutputFormat }
  | { ok: false; requested: string };

/** Reads `?format=`. Missing or empty means the default (`json`); matching is case-insensitive. */
export function resolveEventOutputFormat(param: string | null): EventFormatResolution {
  const requested = (param ?? '').trim().toLowerCase();
  if (requested === '') return { ok: true, format: DEFAULT_EVENT_OUTPUT_FORMAT };
  return (EVENT_OUTPUT_FORMATS as readonly string[]).includes(requested)
    ? { ok: true, format: requested as EventOutputFormat }
    : { ok: false, requested: param as string };
}

/** 400 for an unsupported `?format=`, naming the supported values. */
export function sendUnsupportedFormat(res: http.ServerResponse, requested: string): void {
  sendErr(res, 400, `Unsupported format "${requested}"`, ErrorCode.BAD_REQUEST, {
    supportedFormats: [...EVENT_OUTPUT_FORMATS],
  });
}

/**
 * Write an event list in the chosen format. `json` sends `jsonData` in the
 * standard envelope, exactly as before; other formats serialize `events`.
 */
export function sendEvents(
  res: http.ServerResponse,
  format: EventOutputFormat,
  events: readonly DisplayEvent[],
  jsonData: unknown,
): void {
  if (format === 'json') {
    sendOk(res, 200, jsonData);
    return;
  }
  const { contentType, body } = serializeEvents(format, events);
  if (typeof res.setHeader === 'function') res.setHeader('X-API-Version', 'v1');
  res.writeHead(200, { 'Content-Type': contentType });
  res.end(body);
}
