import { create } from 'zustand';
import {
  applyAppearance,
  clearAppearancePreferences,
  defaultAppearance,
  DENSITY_STORAGE_KEY,
  isAppearanceDensity,
  isAppearanceTheme,
  loadAppearancePreferences,
  saveAppearancePreferences,
  THEME_STORAGE_KEY,
  type AppearanceDensity,
  type AppearancePreferences,
  type AppearanceTheme,
} from '../utils/appearancePreferences';

/**
 * Global appearance state (#1297). A single store keeps the header controls,
 * keyboard shortcuts, command palette and density-aware components such as
 * the event table in step.
 */
export interface AppearanceState extends AppearancePreferences {
  setTheme: (theme: AppearanceTheme) => void;
  toggleTheme: () => void;
  setDensity: (density: AppearanceDensity) => void;
  /** Forget saved preferences and return to the defaults. */
  resetAppearance: () => void;
  /** Re-read preferences from storage (another tab, or tests). */
  hydrate: () => void;
}

function commit(next: AppearancePreferences): AppearancePreferences {
  saveAppearancePreferences(next);
  applyAppearance(next);
  return next;
}

export const useAppearanceStore = create<AppearanceState>((set, get) => {
  const initial = loadAppearancePreferences();
  applyAppearance(initial);

  return {
    ...initial,
    setTheme: (theme) => {
      if (!isAppearanceTheme(theme)) return;
      set(commit({ theme, density: get().density }));
    },
    toggleTheme: () => {
      const theme = get().theme === 'dark' ? 'light' : 'dark';
      set(commit({ theme, density: get().density }));
    },
    setDensity: (density) => {
      if (!isAppearanceDensity(density)) return;
      set(commit({ theme: get().theme, density }));
    },
    resetAppearance: () => {
      clearAppearancePreferences();
      const defaults = defaultAppearance();
      applyAppearance(defaults);
      set(defaults);
    },
    hydrate: () => {
      const loaded = loadAppearancePreferences();
      applyAppearance(loaded);
      set(loaded);
    },
  };
});

/** Subscribe to the active interface density. */
export function useAppearanceDensity(): AppearanceDensity {
  return useAppearanceStore((state) => state.density);
}

let storageListenerAttached = false;

/**
 * Keep every open tab in sync: a change saved in one tab is applied in the
 * others through the `storage` event. Safe to call more than once.
 */
export function syncAppearanceAcrossTabs(): () => void {
  if (typeof window === 'undefined' || storageListenerAttached) return () => undefined;
  const handler = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === THEME_STORAGE_KEY ||
      event.key === DENSITY_STORAGE_KEY
    ) {
      useAppearanceStore.getState().hydrate();
    }
  };
  window.addEventListener('storage', handler);
  storageListenerAttached = true;
  return () => {
    window.removeEventListener('storage', handler);
    storageListenerAttached = false;
  };
}
