import type { BlockchainEvent } from '../types/event';

/**
 * Field-level comparison of two events (#1289).
 *
 * Metadata fields and the JSON payload are flattened into paths
 * (`amount`, `recipient.address`, `items[2].id`) and every path is classified
 * as unchanged, changed, added (only in the second event) or removed (only
 * in the first event).
 */

export type DiffKind = 'unchanged' | 'changed' | 'added' | 'removed';

export interface DiffEntry {
  path: string;
  kind: DiffKind;
  /** Display value in the first event; undefined when absent. */
  left?: string;
  /** Display value in the second event; undefined when absent. */
  right?: string;
}

export interface DiffSummary {
  unchanged: number;
  changed: number;
  added: number;
  removed: number;
}

export interface EventComparison {
  metadata: DiffEntry[];
  payload: DiffEntry[];
  /** Whether each payload parsed as JSON (otherwise it is compared as text). */
  payloadIsJson: { left: boolean; right: boolean };
  summary: DiffSummary;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type ParsedPayload = { json: true; value: Json } | { json: false; value: string };

export function parsePayload(raw: string | null | undefined): ParsedPayload {
  if (typeof raw !== 'string') return { json: false, value: '' };
  try {
    return { json: true, value: JSON.parse(raw) as Json };
  } catch {
    return { json: false, value: raw };
  }
}

function isPlainObject(value: unknown): value is { [key: string]: Json } {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Leaf display value: strings as-is, everything else as JSON. */
export function displayValue(value: Json | undefined): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function joinPath(parent: string, key: string | number): string {
  if (typeof key === 'number') return `${parent}[${key}]`;
  const safe = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
  if (!parent) return safe === key ? key : `[${safe}]`;
  return safe === key ? `${parent}.${key}` : `${parent}[${safe}]`;
}

/**
 * Deep structural diff. Objects are compared key by key (union of keys,
 * sorted), arrays index by index. A value whose type differs between the two
 * sides is reported as a single change at that path. Empty containers are
 * reported as leaves so they are never silently dropped.
 */
export function diffJson(
  left: Json | undefined,
  right: Json | undefined,
  path = '',
  out: DiffEntry[] = [],
): DiffEntry[] {
  const label = path || '(root)';

  if (left === undefined && right === undefined) return out;
  if (left === undefined) {
    out.push({ path: label, kind: 'added', right: displayValue(right) });
    return out;
  }
  if (right === undefined) {
    out.push({ path: label, kind: 'removed', left: displayValue(left) });
    return out;
  }

  if (isPlainObject(left) && isPlainObject(right)) {
    const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
    if (keys.length === 0) {
      out.push({ path: label, kind: 'unchanged', left: '{}', right: '{}' });
      return out;
    }
    for (const key of keys) {
      diffJson(
        Object.prototype.hasOwnProperty.call(left, key) ? left[key] : undefined,
        Object.prototype.hasOwnProperty.call(right, key) ? right[key] : undefined,
        joinPath(path, key),
        out,
      );
    }
    return out;
  }

  if (Array.isArray(left) && Array.isArray(right)) {
    const length = Math.max(left.length, right.length);
    if (length === 0) {
      out.push({ path: label, kind: 'unchanged', left: '[]', right: '[]' });
      return out;
    }
    for (let index = 0; index < length; index += 1) {
      diffJson(
        index < left.length ? left[index] : undefined,
        index < right.length ? right[index] : undefined,
        joinPath(path, index),
        out,
      );
    }
    return out;
  }

  const leftText = displayValue(left);
  const rightText = displayValue(right);
  const sameType = typeof left === typeof right && Array.isArray(left) === Array.isArray(right);
  out.push({
    path: label,
    kind: sameType && leftText === rightText ? 'unchanged' : 'changed',
    left: leftText,
    right: rightText,
  });
  return out;
}

interface MetadataField {
  label: string;
  get: (event: BlockchainEvent) => string | undefined;
}

const METADATA_FIELDS: MetadataField[] = [
  { label: 'Event ID', get: (e) => e.eventId },
  { label: 'Event name', get: (e) => e.eventName ?? undefined },
  { label: 'Type', get: (e) => e.type },
  { label: 'Contract', get: (e) => e.contractAddress },
  { label: 'Ledger', get: (e) => (Number.isFinite(e.ledger) ? String(e.ledger) : undefined) },
  { label: 'Transaction', get: (e) => e.txHash },
  {
    label: 'Received at (UTC)',
    get: (e) =>
      Number.isFinite(e.receivedAt) && !Number.isNaN(new Date(e.receivedAt).getTime())
        ? new Date(e.receivedAt).toISOString()
        : undefined,
  },
  { label: 'Notification status', get: (e) => e.notificationStatus },
  { label: 'Topic', get: (e) => (e.topic ? JSON.stringify(e.topic) : undefined) },
];

function diffMetadata(left: BlockchainEvent, right: BlockchainEvent): DiffEntry[] {
  return METADATA_FIELDS.flatMap<DiffEntry>(({ label, get }) => {
    const a = get(left);
    const b = get(right);
    if (a === undefined && b === undefined) return [];
    if (a === undefined) return [{ path: label, kind: 'added', right: b }];
    if (b === undefined) return [{ path: label, kind: 'removed', left: a }];
    return [{ path: label, kind: a === b ? 'unchanged' : 'changed', left: a, right: b }];
  });
}

export function summarizeDiff(entries: readonly DiffEntry[]): DiffSummary {
  const summary: DiffSummary = { unchanged: 0, changed: 0, added: 0, removed: 0 };
  for (const entry of entries) summary[entry.kind] += 1;
  return summary;
}

export function compareEvents(left: BlockchainEvent, right: BlockchainEvent): EventComparison {
  const leftPayload = parsePayload(left.value);
  const rightPayload = parsePayload(right.value);

  let payload: DiffEntry[];
  if (leftPayload.json && rightPayload.json) {
    payload = diffJson(leftPayload.value, rightPayload.value);
  } else {
    // At least one side is not JSON: compare the payloads as whole text values.
    const leftText = displayValue(leftPayload.value);
    const rightText = displayValue(rightPayload.value);
    payload = [
      {
        path: '(payload)',
        kind: leftText === rightText ? 'unchanged' : 'changed',
        left: leftText,
        right: rightText,
      },
    ];
  }

  const metadata = diffMetadata(left, right);
  return {
    metadata,
    payload,
    payloadIsJson: { left: leftPayload.json, right: rightPayload.json },
    summary: summarizeDiff([...metadata, ...payload]),
  };
}

/** Pretty-printed payload for the side-by-side panes. */
export function formatPayloadForDisplay(raw: string | null | undefined): string {
  const parsed = parsePayload(raw);
  return parsed.json ? JSON.stringify(parsed.value, null, 2) : parsed.value;
}
