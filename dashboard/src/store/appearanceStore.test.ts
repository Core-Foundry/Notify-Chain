import { act } from '@testing-library/react';
import { syncAppearanceAcrossTabs, useAppearanceStore } from './appearanceStore';
import { DENSITY_STORAGE_KEY, THEME_STORAGE_KEY } from '../utils/appearancePreferences';

// Issue #1297: global appearance state.

const root = () => document.documentElement;

describe('appearance store', () => {
  beforeEach(() => {
    localStorage.clear();
    act(() => useAppearanceStore.getState().hydrate());
  });

  it('applies the theme and density to the document root on change', () => {
    act(() => useAppearanceStore.getState().setTheme('light'));
    act(() => useAppearanceStore.getState().setDensity('compact'));

    expect(useAppearanceStore.getState()).toMatchObject({ theme: 'light', density: 'compact' });
    expect(root()).toHaveAttribute('data-theme', 'light');
    expect(root()).toHaveAttribute('data-density', 'compact');
  });

  it('persists every change so it survives a reload', () => {
    act(() => useAppearanceStore.getState().setTheme('light'));
    act(() => useAppearanceStore.getState().setDensity('spacious'));

    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBe('spacious');

    // Simulate a reload: state is rebuilt from storage.
    act(() => useAppearanceStore.setState({ theme: 'dark', density: 'comfortable' }));
    act(() => useAppearanceStore.getState().hydrate());
    expect(useAppearanceStore.getState()).toMatchObject({ theme: 'light', density: 'spacious' });
  });

  it('toggles between light and dark', () => {
    act(() => useAppearanceStore.getState().setTheme('dark'));
    act(() => useAppearanceStore.getState().toggleTheme());
    expect(useAppearanceStore.getState().theme).toBe('light');

    act(() => useAppearanceStore.getState().toggleTheme());
    expect(useAppearanceStore.getState().theme).toBe('dark');
    expect(root()).toHaveAttribute('data-theme', 'dark');
  });

  it('rejects unsupported values', () => {
    act(() => useAppearanceStore.getState().setDensity('compact'));
    act(() => useAppearanceStore.getState().setDensity('huge' as never));
    act(() => useAppearanceStore.getState().setTheme('sepia' as never));

    expect(useAppearanceStore.getState().density).toBe('compact');
    expect(['light', 'dark']).toContain(useAppearanceStore.getState().theme);
  });

  it('resets to the defaults and forgets saved preferences', () => {
    act(() => useAppearanceStore.getState().setDensity('spacious'));
    act(() => useAppearanceStore.getState().resetAppearance());

    expect(useAppearanceStore.getState().density).toBe('comfortable');
    expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBeNull();
    expect(root()).toHaveAttribute('data-density', 'comfortable');
  });

  it('picks up changes saved in another tab', () => {
    const stop = syncAppearanceAcrossTabs();
    try {
      localStorage.setItem(THEME_STORAGE_KEY, 'light');
      localStorage.setItem(DENSITY_STORAGE_KEY, 'compact');
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', { key: DENSITY_STORAGE_KEY }));
      });

      expect(useAppearanceStore.getState()).toMatchObject({ theme: 'light', density: 'compact' });
    } finally {
      stop();
    }
  });
});
