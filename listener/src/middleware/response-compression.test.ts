import http from 'http';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'zlib';
import {
  applyResponseCompression,
  DEFAULT_RESPONSE_COMPRESSION_THRESHOLD_BYTES,
  negotiateResponseCompression,
} from './response-compression';

function createResponseMock(): http.ServerResponse & {
  statusCode: number;
  body: Buffer;
  headers: Map<string, string | number | readonly string[]>;
} {
  const headers = new Map<string, string | number | readonly string[]>();
  const response: any = {
    statusCode: 200,
    body: Buffer.alloc(0),
    headers,
    writeHead(statusCode: number, headers?: http.OutgoingHttpHeaders) {
      (this as any).statusCode = statusCode;
      if (headers) {
        for (const [name, value] of Object.entries(headers)) {
          (this as any).headers.set(name.toLowerCase(), value as string | number | readonly string[]);
        }
      }
      return this;
    },
    end(chunk?: unknown) {
      (this as any).body = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(typeof chunk === 'string' ? chunk : String(chunk ?? ''));
      return this;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      headers.set(name.toLowerCase(), value);
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    removeHeader(name: string) {
      headers.delete(name.toLowerCase());
    },
  } as unknown as http.ServerResponse & {
    statusCode: number;
    body: Buffer;
    headers: Map<string, string | number | readonly string[]>;
  };
  return response;
}

describe('HTTP response compression', () => {
  it('negotiates gzip and deflate and keeps identity available', () => {
    expect(negotiateResponseCompression('gzip, deflate;q=0.5').encoding).toBe('gzip');
    expect(negotiateResponseCompression('deflate').encoding).toBe('deflate');
    expect(negotiateResponseCompression('identity').encoding).toBe('identity');
    expect(negotiateResponseCompression(undefined).encoding).toBe('identity');
  });

  it('honors quality values and rejects zero-quality formats', () => {
    expect(negotiateResponseCompression('gzip;q=0, deflate;q=0.8').encoding).toBe('deflate');
    expect(negotiateResponseCompression('gzip;q=0, deflate;q=0').encoding).toBe('identity');
  });

  it('supports wildcards and the br format', () => {
    expect(negotiateResponseCompression('*').encoding).toBe('gzip');
    expect(negotiateResponseCompression('gzip;q=0, deflate;q=0, *;q=0.5').encoding).toBe('br');
    expect(negotiateResponseCompression('br').encoding).toBe('br');
  });

  it('compresses a large JSON response without changing its decompressed content', () => {
    const req = { method: 'GET', headers: { 'accept-encoding': 'gzip' } } as http.IncomingMessage;
    const res = createResponseMock();
    applyResponseCompression(req, res, { enabled: true, thresholdBytes: 100 });

    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const original = JSON.stringify({ events: [{ id: '1' }], padding: 'x'.repeat(500) });
    res.end(original);

    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect(res.headers.get('vary')).toBe('Accept-Encoding');
    expect(gunzipSync(res.body).toString('utf8')).toBe(original);
  });

  it('does not compress small responses', () => {
    const req = { method: 'GET', headers: { 'accept-encoding': 'gzip' } } as http.IncomingMessage;
    const res = createResponseMock();
    applyResponseCompression(req, res, {
      enabled: true,
      thresholdBytes: DEFAULT_RESPONSE_COMPRESSION_THRESHOLD_BYTES,
    });

    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true }));

    expect(res.headers.has('content-encoding')).toBe(false);
  });

  it('compresses large deflate responses and preserves content', () => {
    const req = { method: 'GET', headers: { 'accept-encoding': 'deflate' } } as http.IncomingMessage;
    const res = createResponseMock();
    applyResponseCompression(req, res, { enabled: true, thresholdBytes: 100 });
    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    const original = JSON.stringify({ message: 'x'.repeat(500) });
    res.end(original);

    expect(res.headers.get('content-encoding')).toBe('deflate');
    expect(inflateSync(res.body).toString('utf8')).toBe(original);
  });

  it('compresses large br responses and preserves content', () => {
    const req = { method: 'GET', headers: { 'accept-encoding': 'br' } } as http.IncomingMessage;
    const res = createResponseMock();
    applyResponseCompression(req, res, { enabled: true, thresholdBytes: 100 });
    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    const original = JSON.stringify({ message: 'x'.repeat(500) });
    res.end(original);

    expect(res.headers.get('content-encoding')).toBe('br');
    expect(brotliDecompressSync(res.body).toString('utf8')).toBe(original);
  });

  it('does not compress binary or streaming content', () => {
    const req = { method: 'GET', headers: { 'accept-encoding': 'gzip' } } as http.IncomingMessage;
    const res = createResponseMock();
    applyResponseCompression(req, res, { enabled: true, thresholdBytes: 10 });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.end(Buffer.alloc(500));

    expect(res.headers.has('content-encoding')).toBe(false);
  });

  it('can disable compression and remain uncompressed', () => {
    const req = { method: 'GET', headers: { 'accept-encoding': 'gzip' } } as http.IncomingMessage;
    const res = createResponseMock();
    applyResponseCompression(req, res, { enabled: false });

    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    res.end('plain');

    expect(res.headers.has('content-encoding')).toBe(false);
  });
});
