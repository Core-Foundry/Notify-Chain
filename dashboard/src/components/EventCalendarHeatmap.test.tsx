import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { EventCalendarHeatmap } from './EventCalendarHeatmap';
import type { BlockchainEvent } from '../types/event';

expect.extend(toHaveNoViolations);

const NOW = Date.UTC(2026, 2, 31, 15, 30); // Tue, Mar 31, 2026

function event(receivedAt: number, eventName: string, id: string): BlockchainEvent {
  return {
    eventId: id,
    contractAddress: 'CTEST',
    eventName,
    ledger: 1,
    type: 'contract',
    topic: [],
    value: '{}',
    receivedAt,
  };
}

const EVENTS: BlockchainEvent[] = [
  event(Date.UTC(2026, 2, 30, 1), 'transfer', 'a'),
  event(Date.UTC(2026, 2, 30, 2), 'transfer', 'b'),
  event(Date.UTC(2026, 2, 30, 3), 'transfer', 'c'),
  event(Date.UTC(2026, 2, 30, 4), 'mint', 'd'),
  event(Date.UTC(2026, 2, 31, 1), 'burn', 'e'),
  event(Date.UTC(2026, 0, 10), 'old', 'f'), // only inside the 90d+ windows
];

function cell(container: HTMLElement, date: string): HTMLButtonElement {
  const element = container.querySelector<HTMLButtonElement>(`[data-date="${date}"]`);
  if (!element) throw new Error(`No cell for ${date}`);
  return element;
}

function cells(container: HTMLElement) {
  return container.querySelectorAll<HTMLButtonElement>('button.calendar-heatmap__cell');
}

describe('EventCalendarHeatmap', () => {
  it('renders one cell per day with intensity levels following event volume', () => {
    const { container } = render(
      <EventCalendarHeatmap events={EVENTS} now={NOW} initialPeriod="30d" />,
    );

    expect(cells(container)).toHaveLength(30);
    expect(cell(container, '2026-03-30')).toHaveAttribute('data-level', '4');
    expect(cell(container, '2026-03-30')).toHaveAttribute('data-count', '4');
    expect(cell(container, '2026-03-31')).toHaveAttribute('data-level', '1');
    expect(cell(container, '2026-03-29')).toHaveAttribute('data-level', '0');
  });

  it('renders zero-activity days as distinct, labelled cells', () => {
    const { container } = render(
      <EventCalendarHeatmap events={EVENTS} now={NOW} initialPeriod="30d" />,
    );
    const empty = cell(container, '2026-03-15');
    expect(empty).toHaveClass('calendar-heatmap__cell--level-0');
    expect(empty).toHaveAccessibleName('Sun, Mar 15, 2026: no events');
  });

  it('shows an empty-period message when nothing happened', () => {
    const { container } = render(
      <EventCalendarHeatmap events={[]} now={NOW} initialPeriod="30d" />,
    );
    expect(screen.getByText('No events were recorded in this period.')).toBeInTheDocument();
    expect(
      Array.from(cells(container)).every((c) => c.getAttribute('data-level') === '0'),
    ).toBe(true);
  });

  it('switches historical periods', () => {
    const { container } = render(<EventCalendarHeatmap events={EVENTS} now={NOW} />);

    // Default period: 90 days, which includes the January event.
    expect(cells(container)).toHaveLength(90);
    expect(screen.getByRole('button', { name: '90 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('6')).toBeInTheDocument(); // total events

    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    expect(cells(container)).toHaveLength(30);
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('5')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '1 year' }));
    expect(cells(container)).toHaveLength(365);
  });

  it('shows a day summary with breakdown on hover and clears it on leave', () => {
    const { container } = render(
      <EventCalendarHeatmap events={EVENTS} now={NOW} initialPeriod="30d" />,
    );
    const summary = screen.getByTestId('calendar-summary');
    expect(summary).toHaveTextContent('Hover, focus or select a day');

    fireEvent.mouseEnter(cell(container, '2026-03-30'));
    expect(summary).toHaveTextContent('Mon, Mar 30, 2026');
    expect(summary).toHaveTextContent('4 events');
    expect(summary).toHaveTextContent('transfer3');
    expect(summary).toHaveTextContent('mint1');

    fireEvent.mouseLeave(container.querySelector('.calendar-heatmap__grid') as HTMLElement);
    expect(summary).toHaveTextContent('Hover, focus or select a day');
  });

  it('keeps the selected day summary after the pointer leaves', () => {
    const { container } = render(
      <EventCalendarHeatmap events={EVENTS} now={NOW} initialPeriod="30d" />,
    );
    const target = cell(container, '2026-03-31');

    fireEvent.click(target);
    expect(target).toHaveAttribute('aria-pressed', 'true');
    fireEvent.mouseLeave(container.querySelector('.calendar-heatmap__grid') as HTMLElement);
    expect(screen.getByTestId('calendar-summary')).toHaveTextContent('1 event');

    fireEvent.click(target);
    expect(target).toHaveAttribute('aria-pressed', 'false');
  });

  it('reports "No events" for a selected zero-activity day', () => {
    const { container } = render(
      <EventCalendarHeatmap events={EVENTS} now={NOW} initialPeriod="30d" />,
    );
    fireEvent.click(cell(container, '2026-03-10'));
    expect(screen.getByTestId('calendar-summary')).toHaveTextContent('No events');
  });

  it('supports keyboard navigation with a single tab stop', () => {
    const { container } = render(
      <EventCalendarHeatmap events={EVENTS} now={NOW} initialPeriod="30d" />,
    );
    const tabStops = Array.from(cells(container)).filter((c) => c.tabIndex === 0);
    expect(tabStops).toHaveLength(1);
    expect(tabStops[0]).toHaveAttribute('data-date', '2026-03-31');

    act(() => tabStops[0].focus());
    fireEvent.keyDown(tabStops[0], { key: 'ArrowUp' });
    expect(document.activeElement).toHaveAttribute('data-date', '2026-03-30');
    expect(screen.getByTestId('calendar-summary')).toHaveTextContent('4 events');

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' });
    expect(document.activeElement).toHaveAttribute('data-date', '2026-03-23');

    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    expect(document.activeElement).toHaveAttribute('data-date', '2026-03-02');

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' }); // clamped
    expect(document.activeElement).toHaveAttribute('data-date', '2026-03-02');

    fireEvent.keyDown(document.activeElement as Element, { key: 'End' });
    expect(document.activeElement).toHaveAttribute('data-date', '2026-03-31');
  });

  it('has no detectable accessibility violations', async () => {
    const { container } = render(
      <EventCalendarHeatmap events={EVENTS} now={NOW} initialPeriod="30d" />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
