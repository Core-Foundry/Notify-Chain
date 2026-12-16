import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export interface IdempotencyRecord {
  fingerprint: string;
  statusCode: number;
  body: unknown;
  expiresAt: number;
}

export interface IdempotencyOptions {
  /** Time-to-live in milliseconds for stored idempotency records (default: 24h). */
  ttlMs?: number;
  /** Header name to read the idempotency key from (default: 'idempotency-key'). */
  headerName?: string;
}

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function computeRequestFingerprint(req: Pick<Request, 'method' | 'originalUrl' | 'body'>): string {
  const payload = JSON.stringify({
    method: req.method,
    url: req.originalUrl,
    body: req.body ?? null,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function createIdempotencyMiddleware(options: IdempotencyOptions = {}) {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const headerName = (options.headerName ?? 'idempotency-key').toLowerCase();
  const store = new Map<string, IdempotencyRecord>();

  return function idempotencyMiddleware(req: Request, res: Response, next: NextFunction): void {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const rawKey = req.headers[headerName];
    const key = Array.isArray(rawKey) ? rawKey[0]?.trim() : rawKey?.trim();
    if (!key) {
      next();
      return;
    }

    const now = Date.now();
    const existing = store.get(key);
    const fingerprint = computeRequestFingerprint(req);

    if (existing && existing.expiresAt > now) {
      if (existing.fingerprint !== fingerprint) {
        res.status(409).json({
          error: 'IDEMPOTENCY_KEY_MISMATCH',
          message: 'Idempotency-Key was already used with a different request payload.',
        });
        return;
      }

      res.status(existing.statusCode).json(existing.body);
      return;
    }

    if (existing && existing.expiresAt <= now) {
      store.delete(key);
    }

    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode < 500) {
        store.set(key, {
          fingerprint,
          statusCode: res.statusCode,
          body,
          expiresAt: Date.now() + ttlMs,
        });
      }
      return originalJson(body);
    }) as Response['json'];

    next();
  };
}
