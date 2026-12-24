import { useState, useCallback, memo, useEffect, useMemo, useRef, type UIEvent } from 'react';
import type { BlockchainEvent } from '../types/event';
import { EventExplorerCard } from './EventExplorerCard';
import type { ContractStatus } from '../services/eventsApi';
import {
  canMoveColumn,
  canonicalColumnIndex,
  defaultColumnLayout,
  findEmptyColumns,
  getColumnLabel,
  isColumnLocked,
  isDefaultColumnLayout,
  loadColumnLayout,
  moveColumn,
  persistColumnLayout,
  toggleColumnVisibility,
  visibleColumnsOf,
  type ColumnMoveDirection,
  type EventColumnId,
  type EventColumnLayout,
} from '../utils/eventTableColumns';
import type { AppearanceDensity } from '../utils/appearancePreferences';
import { useAppearanceDensity } from '../store/appearanceStore';

const STORAGE_KEY = 'notify-chain-event-table-widths';

/** Widths in canonical column order (see EVENT_COLUMN_IDS). */
export const DEFAULT_COLUMN_WIDTHS = [220, 160, 110, 180, 100, 160] as const;

export const MIN_COLUMN_WIDTH = 80;

/** Fixed row heights used by the virtualized event window, per density (#1297). */
export const ROW_HEIGHTS: Readonly<Record<AppearanceDensity, number>> = {
  compact: 72,
  comfortable: 88,
  spacious: 104,
};

/** Row height at the default (comfortable) density. */
export const ROW_HEIGHT = ROW_HEIGHTS.comfortable;

/** Extra rows rendered above and below the visible viewport. */
const OVERSCAN = 8;

/** Viewport height assumed before the real DOM measurement lands. */
const FALLBACK_VIEWPORT_HEIGHT = 600;

interface EventExplorerTableProps {
  events: BlockchainEvent[];
  onSelectEvent?: (event: BlockchainEvent) => void;
  contractStatuses?: ContractStatus[];
  onContractClick?: (contractAddress: string) => void;
  /** Opens the dedicated detail route for an event row (#1279). */
  onOpenDetail?: (event: BlockchainEvent) => void;
  /** Overrides the global interface density from appearance settings (#1297). */
  density?: AppearanceDensity;
}

export function loadColumnWidths(): number[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return [...DEFAULT_COLUMN_WIDTHS];
    }

    const parsed = JSON.parse(raw) as unknown;

    if (!Array.isArray(parsed) || parsed.length !== DEFAULT_COLUMN_WIDTHS.length) {
      return [...DEFAULT_COLUMN_WIDTHS];
    }

    return parsed.map((value, index) => {
      const n = Number(value);

      if (!Number.isFinite(n) || n < MIN_COLUMN_WIDTH) {
        return DEFAULT_COLUMN_WIDTHS[index];
      }

      return n;
    });
  } catch {
    return [...DEFAULT_COLUMN_WIDTHS];
  }
}

export function persistColumnWidths(widths: number[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(widths));
  } catch {
    // Ignore storage errors.
  }
}

export function widthsToGridTemplate(widths: number[]) {
  return widths.map((width) => `${width}px`).join(' ');
}

/**
 * Grid template for the visible columns, in display order (#1160, #1293).
 * `widths` is indexed by canonical column order.
 */
export function visibleGridTemplate(widths: number[], visible: readonly EventColumnId[]) {
  return widthsToGridTemplate(visible.map((id) => widths[canonicalColumnIndex(id)]));
}

function ColumnSettingsMenu({
  layout,
  emptyColumns,
  onToggle,
  onMove,
  onReset,
}: {
  layout: EventColumnLayout;
  emptyColumns: ReadonlySet<EventColumnId>;
  onToggle: (id: EventColumnId) => void;
  onMove: (id: EventColumnId, direction: ColumnMoveDirection) => void;
  onReset: () => void;
}) {
  const hidden = new Set(layout.hidden);

  return (
    <details className="event-explorer__columns-menu">
      <summary className="event-explorer__columns-toggle">Columns</summary>
      <fieldset className="event-explorer__columns-options">
        <legend className="event-explorer__columns-legend">Visible columns and order</legend>
        <ol className="event-explorer__columns-list" aria-label="Column order">
          {layout.order.map((id, position) => {
            const label = getColumnLabel(id);
            const locked = isColumnLocked(id);
            const inputId = `event-column-${id}`;
            return (
              <li key={id} className="event-explorer__columns-option" data-column-option={id}>
                <input
                  id={inputId}
                  type="checkbox"
                  checked={!hidden.has(id)}
                  disabled={locked}
                  aria-label={label}
                  onChange={() => onToggle(id)}
                />
                <label htmlFor={inputId} className="event-explorer__columns-label">
                  {label}
                </label>
                {locked && <span className="event-explorer__columns-note">(always shown)</span>}
                {!locked && emptyColumns.has(id) && (
                  <span className="event-explorer__columns-note">(no data on this page)</span>
                )}
                <span className="event-explorer__columns-move">
                  <button
                    type="button"
                    className="event-explorer__columns-move-button"
                    aria-label={`Move ${label} left`}
                    title={`Move ${label} left (position ${position + 1})`}
                    disabled={!canMoveColumn(layout, id, 'up')}
                    onClick={() => onMove(id, 'up')}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="event-explorer__columns-move-button"
                    aria-label={`Move ${label} right`}
                    title={`Move ${label} right (position ${position + 1})`}
                    disabled={!canMoveColumn(layout, id, 'down')}
                    onClick={() => onMove(id, 'down')}
                  >
                    ↓
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
        <button
          type="button"
          className="event-explorer__columns-reset"
          onClick={onReset}
          disabled={isDefaultColumnLayout(layout)}
        >
          Reset to defaults
        </button>
      </fieldset>
    </details>
  );
}

async function syncCopyText(text: string) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }

  const fallback = document.createElement('textarea');

  fallback.value = text;
  fallback.setAttribute('readonly', '');
  fallback.style.position = 'absolute';
  fallback.style.left = '-9999px';

  document.body.appendChild(fallback);
  fallback.select();

  const successful = document.execCommand('copy');

  document.body.removeChild(fallback);

  if (!successful) {
    throw new Error('Clipboard copy failed.');
  }
}

export const EventExplorerTable = memo(function EventExplorerTable({
  events,
  onSelectEvent,
  contractStatuses,
  onContractClick,
  onOpenDetail,
  density: densityOverride,
}: EventExplorerTableProps) {
  const globalDensity = useAppearanceDensity();
  const density = densityOverride ?? globalDensity;
  const rowHeight = ROW_HEIGHTS[density];

  const [columnLayout, setColumnLayout] = useState<EventColumnLayout>(loadColumnLayout);
  const [layoutAnnouncement, setLayoutAnnouncement] = useState('');
  const visibleColumns = useMemo(() => visibleColumnsOf(columnLayout), [columnLayout]);
  const emptyColumns = useMemo(() => findEmptyColumns(events), [events]);

  const updateLayout = useCallback((next: EventColumnLayout, announcement: string) => {
    persistColumnLayout(next);
    setColumnLayout(next);
    setLayoutAnnouncement(announcement);
  }, []);

  const handleToggleColumn = useCallback(
    (id: EventColumnId) => {
      const next = toggleColumnVisibility(columnLayout, id);
      const shown = !next.hidden.includes(id);
      updateLayout(next, `${getColumnLabel(id)} column ${shown ? 'shown' : 'hidden'}.`);
    },
    [columnLayout, updateLayout],
  );

  const handleMoveColumn = useCallback(
    (id: EventColumnId, direction: ColumnMoveDirection) => {
      const next = moveColumn(columnLayout, id, direction);
      const position = next.order.indexOf(id) + 1;
      updateLayout(
        next,
        `${getColumnLabel(id)} column moved to position ${position} of ${next.order.length}.`,
      );
    },
    [columnLayout, updateLayout],
  );

  const handleResetColumns = useCallback(() => {
    updateLayout(defaultColumnLayout(), 'Columns reset to the default layout.');
  }, [updateLayout]);

  const [columnWidths, setColumnWidths] = useState<number[]>(loadColumnWidths);
  const [copiedAddress, setCopiedAddress] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(FALLBACK_VIEWPORT_HEIGHT);

  const dragRef = useRef<{
    index: number;
    startX: number;
    startWidth: number;
  } | null>(null);

  const bodyRef = useRef<HTMLDivElement | null>(null);

  // Measure the scrollable body once it mounts so the virtualized window is
  // sized from the real viewport instead of the fallback estimate.
  const setBodyRef = useCallback((node: HTMLDivElement | null) => {
    bodyRef.current = node;

    if (node) {
      setViewportHeight(node.clientHeight || FALLBACK_VIEWPORT_HEIGHT);
    }
  }, []);

  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);

  const startResize = useCallback(
    (index: number, clientX: number) => {
      dragRef.current = {
        index,
        startX: clientX,
        startWidth: columnWidths[index],
      };

      document.body.classList.add('event-explorer--resizing');
    },
    [columnWidths],
  );

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      if (!dragRef.current) {
        return;
      }

      const { index, startX, startWidth } = dragRef.current;
      const difference = event.clientX - startX;

      const newWidth = Math.max(MIN_COLUMN_WIDTH, startWidth + difference);

      setColumnWidths((current) => {
        const updated = [...current];
        updated[index] = newWidth;
        return updated;
      });
    };

    const handleMouseUp = () => {
      if (!dragRef.current) {
        return;
      }

      dragRef.current = null;
      document.body.classList.remove('event-explorer--resizing');

      setColumnWidths((current) => {
        persistColumnWidths(current);
        return current;
      });
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.classList.remove('event-explorer--resizing');
    };
  }, []);

  // Reset the scroll window whenever the dataset identity changes.
  useEffect(() => {
    setScrollTop(0);

    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [events]);

  const handleCopyContract = useCallback(async (address: string) => {
    try {
      await syncCopyText(address);

      setCopiedAddress(address);

      window.setTimeout(() => {
        setCopiedAddress(null);
      }, 1800);
    } catch {
      setCopiedAddress(null);
    }
  }, []);

  const handleSelectEvent = useCallback(
    (event: BlockchainEvent) => {
      onSelectEvent?.(event);
    },
    [onSelectEvent],
  );

  const gridTemplate = visibleGridTemplate(columnWidths, visibleColumns);
  // Visible columns keep their full width; narrow screens scroll sideways
  // instead of dropping identifier columns (#1160).
  const minTableWidth = visibleColumns.reduce(
    (total, id) => total + columnWidths[canonicalColumnIndex(id)],
    0,
  );
  const lastVisible = visibleColumns[visibleColumns.length - 1];

  // Virtualization window: render only the rows that overlap the viewport
  // (plus overscan) while a spacer reserves the full dataset height.
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + OVERSCAN * 2;
  const maxScrollTop = Math.max(0, events.length * rowHeight - viewportHeight);
  const clampedScrollTop = Math.min(scrollTop, maxScrollTop);
  const startIndex = Math.max(0, Math.floor(clampedScrollTop / rowHeight) - OVERSCAN);
  const endIndex = Math.min(events.length, startIndex + visibleCount + OVERSCAN);

  const visibleEvents = events.slice(startIndex, endIndex);

  return (
    <section
      className={`event-explorer__table-wrapper event-explorer__table-wrapper--${density}`}
      data-density={density}
    >
      <div className="event-explorer__table-toolbar">
        <ColumnSettingsMenu
          layout={columnLayout}
          emptyColumns={emptyColumns}
          onToggle={handleToggleColumn}
          onMove={handleMoveColumn}
          onReset={handleResetColumns}
        />
        <p className="sr-only" aria-live="polite">
          {layoutAnnouncement}
        </p>
      </div>

      <div
        className="event-explorer__table-scroll"
        role="table"
        aria-label="Contract events"
        aria-rowcount={events.length + 1}
        tabIndex={0}
      >
        <div
          className="event-explorer__table-header"
          role="rowgroup"
          style={{ gridTemplateColumns: gridTemplate, minWidth: minTableWidth }}
        >
          {visibleColumns.map((id) => {
            const label = getColumnLabel(id);
            const index = canonicalColumnIndex(id);
            return (
              <div
                key={id}
                className="event-explorer__column-header"
                role="columnheader"
                data-column={id}
              >
                <span>{label}</span>

                {id !== lastVisible && (
                  <button
                    type="button"
                    className="event-explorer__resize-handle"
                    aria-label={`Resize ${label} column`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      startResize(index, event.clientX);
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>

        <div
          ref={setBodyRef}
          className="event-explorer__table-body event-explorer__table-body--virtualized"
          role="rowgroup"
          onScroll={handleScroll}
          style={{
            ['--event-explorer-columns' as string]: gridTemplate,
            ['--event-row-height' as string]: `${rowHeight}px`,
            minWidth: minTableWidth,
          }}
        >
          <div
            className="event-explorer__table-spacer"
            style={{ height: `${events.length * rowHeight}px` }}
          >
            <div
              className="event-explorer__table-window"
              style={{ transform: `translateY(${startIndex * rowHeight}px)` }}
            >
              {visibleEvents.map((event) => (
                <EventExplorerCard
                  key={event.eventId}
                  event={event}
                  visibleColumns={visibleColumns}
                  onCopyContract={handleCopyContract}
                  isCopied={copiedAddress === event.contractAddress}
                  onSelect={onSelectEvent ? handleSelectEvent : undefined}
                  contractStatuses={contractStatuses}
                  onContractClick={onContractClick}
                  onOpenDetail={onOpenDetail}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
});
