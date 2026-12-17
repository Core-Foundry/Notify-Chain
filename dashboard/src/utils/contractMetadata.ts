/**
 * Contract metadata summary (issue #1299).
 *
 * Builds the data behind the contract summary cards from whatever is known:
 * the contract identifier (always), optional registry metadata (any field may
 * be missing) and the loaded events. Nothing here throws on partial input.
 */
import type { BlockchainEvent } from '../types/event';
import { resolveNetworkContext, buildNetworkExplorerUrl } from './networkContext';
import { getStellarNetworkName } from '../config/stellarNetwork';

/** Optional, possibly partial descriptive metadata for a contract. */
export interface ContractMetadata {
  name?: string | null;
  description?: string | null;
  version?: string | null;
  admin?: string | null;
  wasmHash?: string | null;
  paused?: boolean | null;
  deployedLedger?: number | null;
}

export interface ContractMetadataField {
  key: keyof ContractMetadata;
  label: string;
  /** Display value, or null when the metadata field is unavailable. */
  value: string | null;
}

export interface ContractActivitySummary {
  totalEvents: number;
  uniqueEventTypes: number;
  firstEventAt: number | null;
  lastEventAt: number | null;
  lastEventName: string | null;
  topEventTypes: { name: string; count: number }[];
}

export interface ContractSummary {
  address: string;
  shortAddress: string;
  explorerUrl: string | undefined;
  fields: ContractMetadataField[];
  /** Number of metadata fields that have a value. */
  availableFieldCount: number;
  activity: ContractActivitySummary;
}

export function shortenIdentifier(value: string, head = 8, tail = 8): string {
  return value.length <= head + tail + 3 ? value : `${value.slice(0, head)}...${value.slice(-tail)}`;
}

function cleanString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function cleanNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const FIELD_DEFS: { key: keyof ContractMetadata; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'description', label: 'Description' },
  { key: 'version', label: 'Version' },
  { key: 'admin', label: 'Admin' },
  { key: 'wasmHash', label: 'WASM hash' },
  { key: 'paused', label: 'Status' },
  { key: 'deployedLedger', label: 'Deployed at ledger' },
];

function fieldValue(key: keyof ContractMetadata, metadata: ContractMetadata | null | undefined): string | null {
  const raw = metadata?.[key];
  if (key === 'paused') return typeof raw === 'boolean' ? (raw ? 'Paused' : 'Active') : null;
  if (key === 'deployedLedger') {
    const n = cleanNumber(raw);
    return n === null ? null : n.toLocaleString();
  }
  return cleanString(raw);
}

export function summarizeActivity(events: readonly BlockchainEvent[]): ContractActivitySummary {
  const counts = new Map<string, number>();
  let first: number | null = null;
  let last: number | null = null;
  let lastEvent: BlockchainEvent | null = null;

  for (const event of events) {
    const name = cleanString(event?.eventName);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    const at = cleanNumber(event?.receivedAt);
    if (at !== null) {
      if (first === null || at < first) first = at;
      if (last === null || at >= last) {
        last = at;
        lastEvent = event;
      }
    }
  }

  return {
    totalEvents: events.length,
    uniqueEventTypes: counts.size,
    firstEventAt: first,
    lastEventAt: last,
    lastEventName: cleanString(lastEvent?.eventName),
    topEventTypes: [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([name, count]) => ({ name, count })),
  };
}

export function summarizeContract(
  address: string,
  events: readonly BlockchainEvent[] = [],
  metadata?: ContractMetadata | null,
  network: string | null = getStellarNetworkName(),
): ContractSummary {
  const fields = FIELD_DEFS.map(({ key, label }) => ({ key, label, value: fieldValue(key, metadata) }));
  return {
    address,
    shortAddress: shortenIdentifier(address),
    explorerUrl: buildNetworkExplorerUrl(resolveNetworkContext(network), 'contract', address),
    fields,
    availableFieldCount: fields.filter((f) => f.value !== null).length,
    activity: summarizeActivity(events),
  };
}
