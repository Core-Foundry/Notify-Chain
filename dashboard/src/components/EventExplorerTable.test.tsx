import {
  DEFAULT_COLUMN_WIDTHS,
  loadColumnWidths,
  persistColumnWidths,
  widthsToGridTemplate,
  visibleGridTemplate,
  MIN_COLUMN_WIDTH,
  ROW_HEIGHTS,
  EventExplorerTable,
} from './EventExplorerTable';
import { act, render as rtlRender, fireEvent, screen, within } from '@testing-library/react';
import type { BlockchainEvent } from '../types/event';
import {
  COLUMN_LAYOUT_STORAGE_KEY,
  COLUMN_VISIBILITY_STORAGE_KEY,
  type EventColumnLayout,
} from '../utils/eventTableColumns';
import { useAppearanceStore } from '../store/appearanceStore';

const STORAGE_KEY = 'notify-chain-event-table-widths';
const ROW_CELL_SELECTOR = '.event-explorer__row .event-explorer__cell';

/** Open every disclosure (settings menus live in <details>) so controls are reachable. */
function render(ui: Parameters<typeof rtlRender>[0]) {
  const result = rtlRender(ui);
  result.container.querySelectorAll('details').forEach((details) => {
    details.open = true;
  });
  return result;
}

const sampleEvent: BlockchainEvent = {
  eventId: 'evt-1',
  contractAddress: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ',
  eventName: 'Transfer',
  type: 'contract',
  ledger: 123,
  topic: ['Transfer'],
  value: '{}',
  txHash: 'abc123',
  receivedAt: Date.UTC(2026, 0, 1, 12),
};

function headerLabels() {
  return screen.getAllByRole('columnheader').map((header) => header.textContent);
}

function rowCellColumns(container: HTMLElement) {
  return Array.from(container.querySelectorAll(ROW_CELL_SELECTOR)).map((cell) =>
    cell.getAttribute('data-column'),
  );
}

function storedLayout(): EventColumnLayout | null {
  return JSON.parse(localStorage.getItem(COLUMN_LAYOUT_STORAGE_KEY) ?? 'null') as
    | EventColumnLayout
    | null;
}

beforeEach(() => {
  localStorage.clear();
  act(() => useAppearanceStore.getState().hydrate());
});

describe('EventExplorerTable column resizing helpers', () => {
  it('loads default widths when nothing is persisted', () => {
    expect(loadColumnWidths()).toEqual([...DEFAULT_COLUMN_WIDTHS]);
  });

  it('persists and restores column widths', () => {
    const widths = [240, 180, 120, 200, 110, 170];

    persistColumnWidths(widths);

    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual(widths);
    expect(loadColumnWidths()).toEqual(widths);
  });

  it('rejects corrupt persisted values and falls back to defaults', () => {
    localStorage.setItem(STORAGE_KEY, '{"bad":true}');
    expect(loadColumnWidths()).toEqual([...DEFAULT_COLUMN_WIDTHS]);

    localStorage.setItem(STORAGE_KEY, JSON.stringify([10, 20]));
    expect(loadColumnWidths()).toEqual([...DEFAULT_COLUMN_WIDTHS]);
  });

  it('clamps widths below the minimum when loading', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([40, 180, 120, 200, 110, 170]));

    const loaded = loadColumnWidths();

    expect(loaded[0]).toBe(DEFAULT_COLUMN_WIDTHS[0]);
    expect(loaded[0]).toBeGreaterThanOrEqual(MIN_COLUMN_WIDTH);
  });

  it('builds a stable grid template from widths', () => {
    expect(widthsToGridTemplate([100, 120, 80])).toBe('100px 120px 80px');
  });

  it('keeps each column width attached to its column when the order changes', () => {
    expect(visibleGridTemplate([...DEFAULT_COLUMN_WIDTHS], ['ledger', 'contract'])).toBe(
      '100px 220px',
    );
  });
});

describe('EventExplorerTable resizing UI', () => {
  it('renders resize handles and keeps layout stable while resizing', () => {
    const { getByLabelText, container } = render(
      <EventExplorerTable events={[sampleEvent]} contractStatuses={[]} />,
    );

    const handle = getByLabelText('Resize Contract column');
    expect(handle).toBeInTheDocument();

    const header = container.querySelector('.event-explorer__table-header') as HTMLElement;
    const before = header.style.gridTemplateColumns;

    fireEvent.mouseDown(handle, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 260 });
    fireEvent.mouseUp(window);

    const after = header.style.gridTemplateColumns;

    expect(after).not.toBe(before);
    expect(after.split(' ').length).toBe(DEFAULT_COLUMN_WIDTHS.length);
    expect(localStorage.getItem(STORAGE_KEY)).toBeTruthy();
  });

  it('renders invalid event timestamps without throwing', () => {
    render(
      <EventExplorerTable events={[{ ...sampleEvent, receivedAt: NaN }]} contractStatuses={[]} />,
    );

    expect(screen.getByText('Unknown time')).toBeInTheDocument();
    expect(screen.getByText('Unknown time').closest('time')).toBeNull();
  });
});

describe('EventExplorerTable column visibility (#1160)', () => {
  it('lets users hide an optional column and remembers it', () => {
    render(<EventExplorerTable events={[sampleEvent]} />);

    expect(screen.getByRole('columnheader', { name: /Kind/ })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Kind'));

    expect(screen.queryByRole('columnheader', { name: /Kind/ })).not.toBeInTheDocument();
    expect(document.querySelector('.event-explorer__row [data-column="kind"]')).toBeNull();
    expect(storedLayout()?.hidden).toEqual(['kind']);
  });

  it('keeps identifier columns locked visible so at least one column always shows', () => {
    render(<EventExplorerTable events={[sampleEvent]} />);

    for (const label of ['Contract', 'Event', 'Ledger']) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    for (const label of ['Kind', 'Received', 'Transaction']) {
      fireEvent.click(screen.getByLabelText(label));
    }

    expect(headerLabels()).toEqual(['Contract', 'Event', 'Ledger']);
    expect(screen.getByRole('button', { name: /copy event ID/i })).toBeInTheDocument();
  });

  it('marks unavailable values and empty columns', () => {
    render(<EventExplorerTable events={[{ ...sampleEvent, txHash: undefined }]} />);

    expect(screen.getByLabelText('Transaction hash not available')).toBeInTheDocument();
    expect(screen.getByText('(no data on this page)')).toBeInTheDocument();
  });

  it('wraps the table in a horizontally scrollable region', () => {
    render(<EventExplorerTable events={[sampleEvent]} />);

    const region = screen.getByRole('table', { name: 'Contract events' });
    expect(region).toHaveClass('event-explorer__table-scroll');
  });

  it('selects an event when its row is activated', () => {
    const onSelectEvent = jest.fn();
    render(<EventExplorerTable events={[sampleEvent]} onSelectEvent={onSelectEvent} />);

    fireEvent.click(screen.getByRole('button', { name: /View details for Transfer/ }));
    expect(onSelectEvent).toHaveBeenCalledWith(sampleEvent);
  });
});

describe('EventExplorerTable column customization (#1293)', () => {
  it('reorders columns in the header and in every row', () => {
    const { container } = render(<EventExplorerTable events={[sampleEvent]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Move Ledger left' }));

    expect(headerLabels()).toEqual([
      'Contract',
      'Event',
      'Kind',
      'Ledger',
      'Received',
      'Transaction',
    ]);
    expect(rowCellColumns(container)).toEqual([
      'contract',
      'event',
      'kind',
      'ledger',
      'received',
      'transaction',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Move Contract right' }));
    expect(headerLabels().slice(0, 2)).toEqual(['Event', 'Contract']);
  });

  it('disables moves past either end of the column list', () => {
    render(<EventExplorerTable events={[sampleEvent]} />);

    expect(screen.getByRole('button', { name: 'Move Contract left' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Transaction right' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Contract right' })).toBeEnabled();
  });

  it('lists columns in their current order inside the settings menu', () => {
    render(<EventExplorerTable events={[sampleEvent]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Move Transaction left' }));

    const list = screen.getByRole('list', { name: 'Column order' });
    const options = within(list)
      .getAllByRole('listitem')
      .map((item) => item.getAttribute('data-column-option'));
    expect(options).toEqual(['contract', 'event', 'kind', 'received', 'transaction', 'ledger']);
  });

  it('persists order and visibility and restores them on the next mount', () => {
    const first = render(<EventExplorerTable events={[sampleEvent]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Kind left' }));
    fireEvent.click(screen.getByLabelText('Received'));

    expect(storedLayout()).toEqual({
      order: ['contract', 'kind', 'event', 'received', 'ledger', 'transaction'],
      hidden: ['received'],
    });

    first.unmount();
    render(<EventExplorerTable events={[sampleEvent]} />);

    expect(headerLabels()).toEqual(['Contract', 'Kind', 'Event', 'Ledger', 'Transaction']);
    expect(screen.getByLabelText('Received')).not.toBeChecked();
  });

  it('restores the default columns and order with "Reset to defaults"', () => {
    render(<EventExplorerTable events={[sampleEvent]} />);

    const reset = screen.getByRole('button', { name: 'Reset to defaults' });
    expect(reset).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Move Ledger left' }));
    fireEvent.click(screen.getByLabelText('Transaction'));
    expect(reset).toBeEnabled();

    fireEvent.click(reset);

    expect(headerLabels()).toEqual([
      'Contract',
      'Event',
      'Kind',
      'Received',
      'Ledger',
      'Transaction',
    ]);
    expect(storedLayout()).toEqual({
      order: ['contract', 'event', 'kind', 'received', 'ledger', 'transaction'],
      hidden: [],
    });
    expect(reset).toBeDisabled();
  });

  it('migrates columns hidden with the previous visibility-only storage', () => {
    localStorage.setItem(
      COLUMN_VISIBILITY_STORAGE_KEY,
      JSON.stringify(['contract', 'event', 'ledger', 'transaction']),
    );

    render(<EventExplorerTable events={[sampleEvent]} />);

    expect(headerLabels()).toEqual(['Contract', 'Event', 'Ledger', 'Transaction']);
  });

  it('announces layout changes to assistive technology', () => {
    render(<EventExplorerTable events={[sampleEvent]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Move Ledger left' }));
    expect(screen.getByText('Ledger column moved to position 4 of 6.')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Kind'));
    expect(screen.getByText('Kind column hidden.')).toBeInTheDocument();
  });
});

describe('EventExplorerTable density (#1297)', () => {
  it('follows the global appearance density', () => {
    const { container } = render(<EventExplorerTable events={[sampleEvent]} />);
    const wrapper = container.querySelector('.event-explorer__table-wrapper');
    expect(wrapper).toHaveClass('event-explorer__table-wrapper--comfortable');

    act(() => useAppearanceStore.getState().setDensity('spacious'));

    expect(wrapper).toHaveClass('event-explorer__table-wrapper--spacious');
    const spacer = container.querySelector('.event-explorer__table-spacer') as HTMLElement;
    expect(spacer.style.height).toBe(`${ROW_HEIGHTS.spacious}px`);
  });

  it('lets an explicit density prop override the global setting', () => {
    const { container } = render(<EventExplorerTable events={[sampleEvent]} density="compact" />);

    expect(container.querySelector('.event-explorer__table-wrapper')).toHaveClass(
      'event-explorer__table-wrapper--compact',
    );
  });
});
