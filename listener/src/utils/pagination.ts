export interface PaginationMetadata {
  itemCount: number;
  totalPages: number;
  limit: number;
  offset: number;
}

export interface CursorData {
  executionTime: string;
  id: number;
}

export function encodeCursor(executionTime: string, id: number): string {
  return Buffer.from(`${executionTime},${id}`).toString('base64');
}

export function decodeCursor(cursor: string): CursorData | null {
  try {
    const decoded = Buffer.from(cursor, 'base64').toString('utf-8');
    const [executionTime, idStr] = decoded.split(',');
    if (!executionTime || !idStr) return null;
    const id = parseInt(idStr, 10);
    if (isNaN(id)) return null;
    return { executionTime, id };
  } catch {
    return null;
  }
}

export interface PaginationQueryParams {
  limit: number;
  offset: number;
}

export interface CursorPaginationQueryParams {
  limit: number;
  cursor?: string;
}

export interface CursorPaginationMetadata {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ContractCollectionCursor {
  /** Deterministic ordering key (e.g. ledger sequence or execution time). */
  orderKey: string;
  /** Tie-breaker id for records sharing the same ordering key. */
  id: number;
}

export type CursorDecodeResult =
  | { ok: true; cursor: ContractCollectionCursor }
  | { ok: false; error: string };

/**
 * Encodes a contract collection cursor using deterministic ordering keys.
 */
export function encodeContractCursor(orderKey: string, id: number): string {
  return Buffer.from(`${orderKey},${id}`, 'utf-8').toString('base64');
}

/**
 * Decodes a contract collection cursor. Returns a structured error for any
 * malformed, empty, or non-canonical cursor so callers can reject it.
 */
export function decodeContractCursor(cursor: string): CursorDecodeResult {
  if (typeof cursor !== 'string' || cursor.trim().length === 0) {
    return { ok: false, error: 'Cursor must be a non-empty string' };
  }

  const decoded = Buffer.from(cursor, 'base64').toString('utf-8');
  // Reject inputs that are not valid base64 of the original cursor.
  if (Buffer.from(decoded, 'utf-8').toString('base64') !== cursor) {
    return { ok: false, error: 'Cursor is not valid base64' };
  }

  const separatorIndex = decoded.lastIndexOf(',');
  if (separatorIndex <= 0 || separatorIndex === decoded.length - 1) {
    return { ok: false, error: 'Cursor is missing required fields' };
  }

  const orderKey = decoded.slice(0, separatorIndex);
  const idStr = decoded.slice(separatorIndex + 1);

  if (!orderKey || !/^-?\d+$/.test(idStr)) {
    return { ok: false, error: 'Cursor contains invalid field values' };
  }

  const id = parseInt(idStr, 10);
  if (!Number.isSafeInteger(id)) {
    return { ok: false, error: 'Cursor id is out of range' };
  }

  return { ok: true, cursor: { orderKey, id } };
}

/**
 * Normalizes cursor pagination query params before database retrieval.
 */
export function normalizeCursorPaginationParams(
  limit?: number,
  cursor?: string,
): CursorPaginationQueryParams {
  const parsedLimit = Number.isFinite(limit) ? Math.trunc(limit!) : DEFAULT_PAGE_SIZE;
  const normalized: CursorPaginationQueryParams = {
    limit: Math.min(Math.max(1, parsedLimit), MAX_PAGE_SIZE),
  };

  if (cursor !== undefined && cursor !== null && cursor !== '') {
    normalized.cursor = cursor;
  }

  return normalized;
}

/**
 * Builds cursor pagination metadata from a fetched page of records.
 * `nextCursor` is derived from the last item when more records exist.
 */
export function buildCursorPaginationMetadata(
  items: ContractCollectionCursor[],
  limit: number,
  hasMore: boolean,
): CursorPaginationMetadata {
  const normalizedLimit = Math.max(1, limit);
  const lastItem = items.length > 0 ? items[items.length - 1] : null;

  return {
    limit: normalizedLimit,
    hasMore: Boolean(hasMore) && lastItem !== null,
    nextCursor:
      Boolean(hasMore) && lastItem !== null
        ? encodeContractCursor(lastItem.orderKey, lastItem.id)
        : null,
  };
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

/**
 * Normalizes limit/offset query params before database pagination.
 */
export function normalizePaginationParams(
  limit?: number,
  offset?: number,
): PaginationQueryParams {
  const parsedLimit = Number.isFinite(limit) ? Math.trunc(limit!) : DEFAULT_PAGE_SIZE;
  const parsedOffset = Number.isFinite(offset) ? Math.trunc(offset!) : 0;

  return {
    limit: Math.min(Math.max(1, parsedLimit), MAX_PAGE_SIZE),
    offset: Math.max(0, parsedOffset),
  };
}

/**
 * Builds standardized pagination metadata for offset/limit list responses.
 */
export function buildPaginationMetadata(
  itemCount: number,
  limit: number,
  offset: number,
): PaginationMetadata {
  const normalizedItemCount = Math.max(0, itemCount);
  const normalizedLimit = Math.max(1, limit);
  const normalizedOffset = Math.max(0, offset);

  return {
    itemCount: normalizedItemCount,
    totalPages: calculateTotalPages(normalizedItemCount, normalizedLimit),
    limit: normalizedLimit,
    offset: normalizedOffset,
  };
}

export function calculateTotalPages(itemCount: number, limit: number): number {
  if (itemCount <= 0 || limit <= 0) {
    return 0;
  }

  return Math.ceil(itemCount / limit);
}
