import { act, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { AppearanceSettings } from './AppearanceSettings';
import { EventExplorerTable } from './EventExplorerTable';
import { ThemeToggle } from './ThemeToggle';
import { useAppearanceStore } from '../store/appearanceStore';
import { DENSITY_STORAGE_KEY, THEME_STORAGE_KEY } from '../utils/appearancePreferences';
import type { BlockchainEvent } from '../types/event';

// Issue #1297: user-configurable dashboard appearance settings.

expect.extend(toHaveNoViolations);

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
  topic: [],
  value: '{}',
  receivedAt: Date.UTC(2026, 0, 1),
};

/** ThemeToggle wired to the same store, as in the app header. */
function ConnectedThemeToggle() {
  const theme = useAppearanceStore((state) => state.theme);
  const toggleTheme = useAppearanceStore((state) => state.toggleTheme);
  return <ThemeToggle theme={theme} onToggle={toggleTheme} />;
}

describe('AppearanceSettings', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    act(() => useAppearanceStore.getState().hydrate());
  });

  it('offers light/dark themes and three density levels', () => {
    render(<AppearanceSettings />);

    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Light' })).not.toBeChecked();

    expect(screen.getByRole('group', { name: 'Density' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Comfortable' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Compact' })).toHaveAccessibleDescription(
      'More rows on screen, tighter spacing',
    );
    expect(screen.getByRole('radio', { name: 'Spacious' })).toBeInTheDocument();
  });

  it('switches theme, applies it to the dashboard and persists it', () => {
    render(<AppearanceSettings />);

    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));

    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('switches density, applies it to the dashboard and persists it', () => {
    render(<AppearanceSettings />);

    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));

    expect(screen.getByRole('radio', { name: 'Compact' })).toBeChecked();
    expect(document.documentElement).toHaveAttribute('data-density', 'compact');
    expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBe('compact');
  });

  it('restores saved preferences after a reload', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    localStorage.setItem(DENSITY_STORAGE_KEY, 'spacious');
    act(() => useAppearanceStore.getState().hydrate());

    render(<AppearanceSettings />);

    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Spacious' })).toBeChecked();
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(document.documentElement).toHaveAttribute('data-density', 'spacious');
  });

  it('keeps other dashboard components in step with the selection', () => {
    const { container } = render(
      <>
        <AppearanceSettings />
        <ConnectedThemeToggle />
        <EventExplorerTable events={[sampleEvent]} />
      </>,
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Spacious' }));
    expect(container.querySelector('.event-explorer__table-wrapper')).toHaveClass(
      'event-explorer__table-wrapper--spacious',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument();
  });

  it('resets appearance to the defaults', () => {
    render(<AppearanceSettings />);
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));

    fireEvent.click(screen.getByRole('button', { name: 'Reset appearance' }));

    expect(screen.getByRole('radio', { name: 'Comfortable' })).toBeChecked();
    expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBeNull();
  });

  it('has no detectable accessibility violations', async () => {
    const { container } = render(<AppearanceSettings />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
