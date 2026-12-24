import http from 'http';
import type { DisplayEvent } from '../types/display-event';
import {
  EVENT_CSV_COLUMNS,
  EVENT_OUTPUT_FORMATS,
  resolveEventOutputFormat,
  sendEvents,
  sendUnsupportedFormat,
  serializeEvents,
} from './event-serializers';

const EVENTS: DisplayEvent[] = [
  {
    eventId: '0000000000000000-1',
    contractAddress: 'CCONTRACT',
    eventName: 'autoshare_created',
    ledger: 12345,
    type: 'contract',
    topic: ['autoshare_created', 'GABC'],
    value: 'AAAAAQ==',
    txHash: 'abc123',
    receivedAt: 1718640000000,
    rawPayload: {
      eventId: '0000000000000000-1',
      contractAddress: 'CCONTRACT',
      eventName: 'autoshare_created',
      ledger: 12345,
      type: 'contract',
      topic: ['autoshare_created', 'GABC'],
      value: 'AAAAAQ==',
      txHash: 'abc123',
    },
  },
  {
    eventId: '0000000000000000-2',
    contractAddress: 'CCONTRACT',
    eventName: null,
    ledger: 12346,
    type: 'contract',
    topic: ['memo, with "quotes"', 'line\nbreak'],
    value: '',
    receivedAt: 1718640001000,
  },
];

function fakeResponse() {
  const res = {
    setHeader: jest.fn(),
    writeHead: jest.fn(),
    end: jest.fn(),
  } as unknown as http.ServerResponse;
  return {
    res,
    status: () => (res.writeHead as jest.Mock).mock.calls[0][0],
    headers: () => (res.writeHead as jest.Mock).mock.calls[0][1],
    body: () => (res.end as jest.Mock).mock.calls[0][0] as string,
  };
}

/** Minimal RFC 4180 parser so the CSV round-trip is checked independently of the writer. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else field += ch;
  }
  return rows;
}

describe('event output formats (#1308)', () => {
  describe('resolveEventOutputFormat', () => {
    it.each([null, '', '  '])('defaults to json for %p', (param) => {
      expect(resolveEventOutputFormat(param)).toEqual({ ok: true, format: 'json' });
    });

    it.each(EVENT_OUTPUT_FORMATS)('accepts %s', (format) => {
      expect(resolveEventOutputFormat(format)).toEqual({ ok: true, format });
    });

    it('matches case-insensitively', () => {
      expect(resolveEventOutputFormat('CSV')).toEqual({ ok: true, format: 'csv' });
    });

    it.each(['xml', 'yaml', 'json5'])('rejects %s', (format) => {
      expect(resolveEventOutputFormat(format)).toEqual({ ok: false, requested: format });
    });
  });

  describe('json (default)', () => {
    it('sends the existing envelope unchanged', () => {
      const { res, status, body } = fakeResponse();
      sendEvents(res, 'json', EVENTS, { count: 2, events: EVENTS });

      expect(status()).toBe(200);
      expect(JSON.parse(body())).toMatchObject({
        success: true,
        data: { count: 2, events: EVENTS },
      });
    });
  });

  describe('ndjson', () => {
    it('writes one event per line with the same fields and values as json', () => {
      const { contentType, body } = serializeEvents('ndjson', EVENTS);

      expect(contentType).toBe('application/x-ndjson; charset=utf-8');
      const lines = body.split('\n');
      expect(lines.pop()).toBe('');
      expect(lines.map((line) => JSON.parse(line))).toEqual(JSON.parse(JSON.stringify(EVENTS)));
    });

    it('is empty for no events', () => {
      expect(serializeEvents('ndjson', []).body).toBe('');
    });
  });

  describe('csv', () => {
    it('writes a header and one row per event that parse back to the json values', () => {
      const { contentType, body } = serializeEvents('csv', EVENTS);
      expect(contentType).toBe('text/csv; charset=utf-8');

      const [header, ...rows] = parseCsv(body);
      expect(header).toEqual([...EVENT_CSV_COLUMNS]);
      expect(rows).toHaveLength(2);

      const first = Object.fromEntries(header.map((column, i) => [column, rows[0][i]]));
      expect(first).toEqual({
        eventId: '0000000000000000-1',
        contractAddress: 'CCONTRACT',
        eventName: 'autoshare_created',
        ledger: '12345',
        type: 'contract',
        topic: JSON.stringify(['autoshare_created', 'GABC']),
        value: 'AAAAAQ==',
        txHash: 'abc123',
        receivedAt: '1718640000000',
      });
      expect(Number(first.ledger)).toBe(EVENTS[0].ledger);
      expect(JSON.parse(first.topic)).toEqual(EVENTS[0].topic);
    });

    it('quotes commas, quotes and line breaks so they survive a round trip', () => {
      const [, , second] = parseCsv(serializeEvents('csv', EVENTS).body);
      const row = Object.fromEntries(EVENT_CSV_COLUMNS.map((column, i) => [column, second[i]]));

      expect(JSON.parse(row.topic)).toEqual(['memo, with "quotes"', 'line\nbreak']);
    });

    it('distinguishes null/missing (empty field) from an empty string ("")', () => {
      const lines = serializeEvents('csv', EVENTS).body.split('\r\n');
      // eventName null → empty; value "" → ""; txHash missing → empty
      expect(lines[2].startsWith('0000000000000000-2,CCONTRACT,,12346,contract,')).toBe(true);
      expect(lines[2].endsWith(',"",,1718640001000')).toBe(true);
    });

    it('writes only the header for no events', () => {
      expect(serializeEvents('csv', []).body).toBe(`${EVENT_CSV_COLUMNS.join(',')}\r\n`);
    });
  });

  it('sends non-json formats with their content type and status 200', () => {
    const { res, status, headers, body } = fakeResponse();
    sendEvents(res, 'csv', EVENTS, { ignored: true });

    expect(status()).toBe(200);
    expect(headers()).toEqual({ 'Content-Type': 'text/csv; charset=utf-8' });
    expect(res.setHeader).toHaveBeenCalledWith('X-API-Version', 'v1');
    expect(body()).toBe(serializeEvents('csv', EVENTS).body);
  });

  it('responds 400 with the supported formats for an unsupported format', () => {
    const { res, status, body } = fakeResponse();
    sendUnsupportedFormat(res, 'xml');

    expect(status()).toBe(400);
    expect(JSON.parse(body())).toMatchObject({
      success: false,
      error: {
        message: 'Unsupported format "xml"',
        details: { supportedFormats: ['json', 'ndjson', 'csv'] },
      },
    });
  });
});
