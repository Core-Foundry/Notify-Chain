import type { BlockchainEvent } from '../types/event';

/**
 * Column configuration for the event explorer table.
 *
 * - #1160: users can hide optional columns. Identifier columns (contract,
 *   event name and the ledger cell that carries the copyable event ID) are
 *   locked visible so an event can always be identified and shared, and so
 *   the table can never end up with zero visible columns.
 * - #1293: users can also reorder columns, restore the default layout, and
 *   have the whole layout (order + visibility) persisted across sessions.
 */

export type EventColumnId = 'contract' | 'event' | 'kind' | 'received' | 'ledger' | 'transaction';

export interface EventColumnDefinition {
  id: EventColumnId;
  label: string;
  /** Locked columns are always shown and cannot be hidden (they can still be moved). */
  locked: boolean;
}

export const EVENT_COLUMNS: readonly EventColumnDefinition[] = [
  { id: 'contract', label: 'Contract', locked: true },
  { id: 'event', label: 'Event', locked: true },
  { id: 'kind', label: 'Kind', locked: false },
  { id: 'received', label: 'Received', locked: false },
  { id: 'ledger', label: 'Ledger', locked: true },
  { id: 'transaction', label: 'Transaction', locked: false },
];

/** Canonical (default) column order. Column widths are indexed by this order. */
export const EVENT_COLUMN_IDS: readonly EventColumnId[] = EVENT_COLUMNS.map((c) => c.id);

/** Every column is visible by default; narrow screens scroll horizontally. */
export const DEFAULT_VISIBLE_COLUMNS: readonly EventColumnId[] = EVENT_COLUMN_IDS;

/** Legacy (#1160) key holding only the visible column ids. Read for migration. */
export const COLUMN_VISIBILITY_STORAGE_KEY = 'notify-chain-event-table-columns';

/** Current (#1293) key holding the full layout: order and hidden columns. */
export const COLUMN_LAYOUT_STORAGE_KEY = 'notify-chain:event-table-layout:v1';

const LOCKED = new Set(EVENT_COLUMNS.filter((c) => c.locked).map((c) => c.id));
const LABELS = new Map(EVENT_COLUMNS.map((c) => [c.id, c.label]));

function isColumnId(value: unknown): value is EventColumnId {
  return typeof value === 'string' && (EVENT_COLUMN_IDS as readonly string[]).includes(value);
}

export function isColumnLocked(id: EventColumnId): boolean {
  return LOCKED.has(id);
}

export function getColumnLabel(id: EventColumnId): string {
  return LABELS.get(id) ?? id;
}

/** Index of a column in the canonical order (used to look up its width). */
export function canonicalColumnIndex(id: EventColumnId): number {
  return EVENT_COLUMN_IDS.indexOf(id);
}

// ---------------------------------------------------------------------------
// Visibility-only helpers (#1160). Kept for backwards compatibility.
// ---------------------------------------------------------------------------

/** Keep table order, drop unknown ids and always include locked columns. */
export function normalizeVisibleColumns(ids: readonly unknown[]): EventColumnId[] {
  const wanted = new Set(ids.filter(isColumnId));
  return EVENT_COLUMN_IDS.filter((id) => LOCKED.has(id) || wanted.has(id));
}

export function loadVisibleColumns(): EventColumnId[] {
  try {
    const raw = localStorage.getItem(COLUMN_VISIBILITY_STORAGE_KEY);
    if (!raw) return [...DEFAULT_VISIBLE_COLUMNS];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_VISIBLE_COLUMNS];
    return normalizeVisibleColumns(parsed);
  } catch {
    return [...DEFAULT_VISIBLE_COLUMNS];
  }
}

export function persistVisibleColumns(ids: readonly EventColumnId[]): void {
  try {
    localStorage.setItem(COLUMN_VISIBILITY_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage can be unavailable (private mode, quota); the choice then lasts
    // for the session only.
  }
}

/** Show or hide one column. Locked columns are never hidden. */
export function toggleColumn(
  visible: readonly EventColumnId[],
  id: EventColumnId,
): EventColumnId[] {
  if (LOCKED.has(id)) return normalizeVisibleColumns(visible);
  const next = visible.includes(id) ? visible.filter((c) => c !== id) : [...visible, id];
  return normalizeVisibleColumns(next);
}

// ---------------------------------------------------------------------------
// Full layout: order + visibility (#1293).
// ---------------------------------------------------------------------------

export interface EventColumnLayout {
  /** Every column id exactly once, in display order. */
  order: EventColumnId[];
  /** Hidden column ids. Never contains a locked column. */
  hidden: EventColumnId[];
}

export const DEFAULT_COLUMN_LAYOUT: Readonly<EventColumnLayout> = Object.freeze({
  order: [...EVENT_COLUMN_IDS],
  hidden: [],
});

/** A fresh, mutable copy of the default layout. */
export function defaultColumnLayout(): EventColumnLayout {
  return { order: [...DEFAULT_COLUMN_LAYOUT.order], hidden: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Turn any stored value into a valid layout: unknown and duplicate ids are
 * dropped, columns missing from the saved order (e.g. added in a later
 * release) are appended in their default position order, and locked columns
 * are never hidden. Never throws.
 */
export function normalizeColumnLayout(value: unknown): EventColumnLayout {
  if (!isRecord(value)) return defaultColumnLayout();

  const savedOrder = Array.isArray(value.order) ? value.order.filter(isColumnId) : [];
  const order = [...new Set(savedOrder)];
  for (const id of EVENT_COLUMN_IDS) {
    if (!order.includes(id)) order.push(id);
  }

  const savedHidden = Array.isArray(value.hidden) ? value.hidden.filter(isColumnId) : [];
  const hiddenSet = new Set(savedHidden.filter((id) => !LOCKED.has(id)));
  // Keep `hidden` in display order so the stored value is deterministic.
  const hidden = order.filter((id) => hiddenSet.has(id));

  return { order, hidden };
}

/** Visible columns, in display order. Always contains every locked column. */
export function visibleColumnsOf(layout: EventColumnLayout): EventColumnId[] {
  const hidden = new Set(layout.hidden);
  return layout.order.filter((id) => !hidden.has(id));
}

export function isDefaultColumnLayout(layout: EventColumnLayout): boolean {
  return (
    layout.hidden.length === 0 &&
    layout.order.length === EVENT_COLUMN_IDS.length &&
    layout.order.every((id, index) => id === EVENT_COLUMN_IDS[index])
  );
}

/** Show or hide a column in a layout. Locked columns are never hidden. */
export function toggleColumnVisibility(
  layout: EventColumnLayout,
  id: EventColumnId,
): EventColumnLayout {
  if (LOCKED.has(id)) return normalizeColumnLayout(layout);
  const hidden = layout.hidden.includes(id)
    ? layout.hidden.filter((c) => c !== id)
    : [...layout.hidden, id];
  return normalizeColumnLayout({ order: layout.order, hidden });
}

export type ColumnMoveDirection = 'up' | 'down';

/** Whether a column can move one position in the given direction. */
export function canMoveColumn(
  layout: EventColumnLayout,
  id: EventColumnId,
  direction: ColumnMoveDirection,
): boolean {
  const index = layout.order.indexOf(id);
  if (index === -1) return false;
  return direction === 'up' ? index > 0 : index < layout.order.length - 1;
}

/** Swap a column with its neighbour. Out-of-range moves return the layout unchanged. */
export function moveColumn(
  layout: EventColumnLayout,
  id: EventColumnId,
  direction: ColumnMoveDirection,
): EventColumnLayout {
  const normalized = normalizeColumnLayout(layout);
  if (!canMoveColumn(normalized, id, direction)) return normalized;
  const order = [...normalized.order];
  const from = order.indexOf(id);
  const to = direction === 'up' ? from - 1 : from + 1;
  [order[from], order[to]] = [order[to], order[from]];
  return { order, hidden: normalized.hidden };
}

/**
 * Load the saved layout. Falls back to the legacy #1160 visibility list so
 * users who hid columns before #1293 keep their choice, and to the default
 * layout when nothing valid is stored.
 */
export function loadColumnLayout(): EventColumnLayout {
  try {
    const raw = localStorage.getItem(COLUMN_LAYOUT_STORAGE_KEY);
    if (raw) return normalizeColumnLayout(JSON.parse(raw) as unknown);

    const legacy = localStorage.getItem(COLUMN_VISIBILITY_STORAGE_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as unknown;
      if (Array.isArray(parsed)) {
        const visible = new Set(normalizeVisibleColumns(parsed));
        return normalizeColumnLayout({
          order: EVENT_COLUMN_IDS,
          hidden: EVENT_COLUMN_IDS.filter((id) => !visible.has(id)),
        });
      }
    }
  } catch {
    // Corrupt JSON or unavailable storage: use the defaults below.
  }
  return defaultColumnLayout();
}

export function persistColumnLayout(layout: EventColumnLayout): void {
  try {
    localStorage.setItem(COLUMN_LAYOUT_STORAGE_KEY, JSON.stringify(normalizeColumnLayout(layout)));
  } catch {
    // Storage can be unavailable (private mode, quota); the layout then lasts
    // for the session only.
  }
}

/** Remove any saved layout so the next load returns the defaults. */
export function clearColumnLayout(): void {
  try {
    localStorage.removeItem(COLUMN_LAYOUT_STORAGE_KEY);
    localStorage.removeItem(COLUMN_VISIBILITY_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

// ---------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------

/** Whether a column has a value for the event. */
export function hasColumnValue(event: BlockchainEvent, id: EventColumnId): boolean {
  switch (id) {
    case 'contract':
      return Boolean(event.contractAddress);
    case 'event':
      return Boolean(event.eventName ?? event.type);
    case 'kind':
      return Boolean(event.type);
    case 'received':
      return (
        Number.isFinite(event.receivedAt) &&
        event.receivedAt > 0 &&
        !Number.isNaN(new Date(event.receivedAt).getTime())
      );
    case 'ledger':
      return Number.isFinite(event.ledger);
    case 'transaction':
      return Boolean(event.txHash);
  }
}

/** Columns with no value for any of the given events (e.g. no tx hashes on this page). */
export function findEmptyColumns(events: readonly BlockchainEvent[]): Set<EventColumnId> {
  const empty = new Set<EventColumnId>();
  if (events.length === 0) return empty;
  for (const id of EVENT_COLUMN_IDS) {
    if (!events.some((event) => hasColumnValue(event, id))) empty.add(id);
  }
  return empty;
}
