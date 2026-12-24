import http from 'http';
import { brotliCompressSync, deflateSync, gzipSync } from 'zlib';

export type SupportedResponseCompression = 'gzip' | 'deflate' | 'br';

export interface ResponseCompressionOptions {
  enabled?: boolean;
  thresholdBytes?: number;
}

export const DEFAULT_RESPONSE_COMPRESSION_THRESHOLD_BYTES = 1024;

interface NegotiatedEncoding {
  encoding: SupportedResponseCompression | 'identity';
  quality: number;
}

export function negotiateResponseCompression(
  acceptEncoding: string | string[] | undefined,
): NegotiatedEncoding {
  if (!acceptEncoding) return { encoding: 'identity', quality: 1 };
  const raw = Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : acceptEncoding;
  const qualities = new Map<string, number>();
  let wildcardQuality: number | undefined;

  for (const part of raw.split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (!name) continue;
    let quality = 1;
    for (const param of params) {
      const [key, value] = param.trim().split('=');
      if (key === 'q' && value !== undefined) {
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
          quality = 0;
        } else {
          quality = parsed;
        }
      }
    }
    if (name === '*') {
      wildcardQuality = Math.max(wildcardQuality ?? 0, quality);
    } else if (name === 'gzip' || name === 'deflate' || name === 'br') {
      qualities.set(name, Math.max(qualities.get(name) ?? 0, quality));
    }
  }

  const candidates: Array<{ encoding: SupportedResponseCompression; quality: number }> = [];
  for (const encoding of ['gzip', 'deflate', 'br'] as const) {
    const quality = qualities.has(encoding) ? qualities.get(encoding)! : (wildcardQuality ?? 0);
    if (quality > 0) candidates.push({ encoding, quality });
  }

  if (candidates.length === 0) return { encoding: 'identity', quality: 1 };
  candidates.sort((a, b) =>
    b.quality - a.quality ||
    (a.encoding === 'gzip' ? -1 : b.encoding === 'gzip' ? 1 : 0),
  );
  return candidates[0];
}

export function applyResponseCompression(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  options: ResponseCompressionOptions = {},
): void {
  if (options.enabled === false) return;

  const threshold =
    Number.isFinite(options.thresholdBytes) && (options.thresholdBytes ?? 0) >= 0
      ? options.thresholdBytes!
      : DEFAULT_RESPONSE_COMPRESSION_THRESHOLD_BYTES;
  const originalWriteHead = res.writeHead.bind(res);
  const originalEnd = res.end.bind(res);
  const bufferedChunks: Buffer[] = [];
  let pendingStatusCode = 200;
  let pendingHeaders: http.OutgoingHttpHeaders | undefined;
  let writeHeadCalled = false;

  res.writeHead = ((statusCode: number, headersOrReason?: string | http.OutgoingHttpHeaders, reasonPhrase?: string) => {
    writeHeadCalled = true;
    pendingStatusCode = statusCode;
    res.statusCode = statusCode;
    pendingHeaders =
      typeof headersOrReason === 'object' ? headersOrReason : undefined;
    if (typeof headersOrReason === 'object') {
      for (const [name, value] of Object.entries(headersOrReason)) {
        res.setHeader(name, value as string | number | readonly string[]);
      }
    }
    void reasonPhrase;
    return res;
  }) as typeof res.writeHead;

  res.write = ((chunk: unknown, encoding?: unknown, callback?: unknown) => {
    if (typeof encoding === 'function') {
      callback = encoding;
      encoding = undefined;
    }
    if (Buffer.isBuffer(chunk)) {
      bufferedChunks.push(chunk);
    } else if (typeof chunk === 'string') {
      bufferedChunks.push(Buffer.from(chunk, typeof encoding === 'string' ? encoding as BufferEncoding : 'utf8'));
    } else if (chunk !== undefined && chunk !== null) {
      bufferedChunks.push(Buffer.from(String(chunk)));
    }
    if (typeof callback === 'function') callback();
    return true;
  }) as typeof res.write;

  const finish = (chunk: unknown, callback?: unknown): http.ServerResponse => {
    res.setHeader('Vary', mergeVary(res.getHeader('Vary'), 'Accept-Encoding'));
    if (writeHeadCalled) {
      if (pendingHeaders) {
        for (const [name, value] of Object.entries(pendingHeaders)) {
          res.setHeader(name, value as string | number | readonly string[]);
        }
      }
      originalWriteHead(pendingStatusCode);
      writeHeadCalled = false;
    }
    if (typeof callback === 'function') callback();
    return originalEnd(chunk as never);
  };

  res.end = ((chunk?: unknown, encoding?: unknown, callback?: unknown) => {
    if (typeof chunk === 'function') {
      callback = chunk;
      chunk = undefined;
    }
    if (typeof encoding === 'function') {
      callback = encoding;
      encoding = undefined;
    }
    const getBufferedChunk = (): unknown => {
      if (Buffer.isBuffer(chunk)) bufferedChunks.push(chunk);
      else if (typeof chunk === 'string') {
        bufferedChunks.push(Buffer.from(chunk, typeof encoding === 'string' ? encoding as BufferEncoding : 'utf8'));
      } else if (chunk !== undefined && chunk !== null) {
        bufferedChunks.push(Buffer.from(String(chunk)));
      }
      return bufferedChunks.length > 0 ? Buffer.concat(bufferedChunks) : chunk;
    };
    if (req.method === 'HEAD' || res.statusCode === 204 || res.statusCode === 304) {
      return finish(getBufferedChunk(), callback);
    }

    const contentType = String(res.getHeader('Content-Type') ?? '');
    const normalizedContentType = contentType.toLowerCase().split(';')[0].trim();
    const eligibleContentType =
      normalizedContentType === '' ||
      normalizedContentType.startsWith('text/') ||
      normalizedContentType === 'application/json' ||
      normalizedContentType.endsWith('+json') ||
      normalizedContentType === 'application/javascript' ||
      normalizedContentType === 'application/xml' ||
      normalizedContentType.endsWith('+xml') ||
      normalizedContentType === 'application/x-www-form-urlencoded' ||
      normalizedContentType === 'application/graphql';
    if (
      res.getHeader('Content-Encoding') ||
      contentType.includes('text/event-stream') ||
      contentType.includes('image/') ||
      contentType.includes('video/') ||
      contentType.includes('audio/') ||
      contentType.includes('application/octet-stream') ||
      contentType.includes('application/pdf') ||
      contentType.includes('application/zip') ||
      !eligibleContentType
    ) {
      return finish(getBufferedChunk(), callback);
    }

    const negotiated = negotiateResponseCompression(req.headers['accept-encoding']);
    if (negotiated.encoding === 'identity') {
      return finish(getBufferedChunk(), callback);
    }

    if (Buffer.isBuffer(chunk)) {
      bufferedChunks.push(chunk);
    } else if (typeof chunk === 'string') {
      bufferedChunks.push(Buffer.from(chunk, typeof encoding === 'string' ? encoding as BufferEncoding : 'utf8'));
    } else if (chunk !== undefined && chunk !== null) {
      bufferedChunks.push(Buffer.from(String(chunk)));
    }

    const body = Buffer.concat(bufferedChunks);
    bufferedChunks.length = 0;

    if (body.length < threshold) {
      return finish(body.length > 0 ? body : chunk, callback);
    }

    const compressed =
      negotiated.encoding === 'gzip'
        ? gzipSync(body)
        : negotiated.encoding === 'br'
          ? brotliCompressSync(body)
          : deflateSync(body);
    res.setHeader('Content-Encoding', negotiated.encoding);
    res.setHeader('Content-Length', compressed.length);
    res.removeHeader('Transfer-Encoding');
    return finish(compressed, callback);
  }) as typeof res.end;
}

function mergeVary(existing: string | number | string[] | undefined, value: string): string {
  const parts = Array.isArray(existing)
    ? existing
    : typeof existing === 'string'
      ? existing.split(',')
      : typeof existing === 'number'
        ? [String(existing)]
        : [];
  const normalized = new Set(parts.map((part) => part.trim()).filter(Boolean));
  normalized.add(value);
  return Array.from(normalized).join(', ');
}
