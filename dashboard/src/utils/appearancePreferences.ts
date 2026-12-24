/**
 * User-configurable dashboard appearance (#1297): colour theme and interface
 * density. Preferences are persisted in localStorage and applied to the root
 * element as `data-theme` / `data-density` attributes so every dashboard
 * surface adapts through CSS alone.
 */

export type AppearanceTheme = 'light' | 'dark';
export type AppearanceDensity = 'compact' | 'comfortable' | 'spacious';

export interface AppearancePreferences {
  theme: AppearanceTheme;
  density: AppearanceDensity;
}

export const APPEARANCE_THEMES: readonly { id: AppearanceTheme; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

export const APPEARANCE_DENSITIES: readonly {
  id: AppearanceDensity;
  label: string;
  description: string;
}[] = [
  { id: 'compact', label: 'Compact', description: 'More rows on screen, tighter spacing' },
  { id: 'comfortable', label: 'Comfortable', description: 'Balanced spacing (default)' },
  { id: 'spacious', label: 'Spacious', description: 'Larger spacing and touch targets' },
];

/**
 * Shared with the pre-existing `useTheme` hook so a theme chosen before #1297
 * is honoured, and so both code paths read and write the same value.
 */
export const THEME_STORAGE_KEY = 'notify-chain-theme';
export const DENSITY_STORAGE_KEY = 'notify-chain:density';
/** Older dashboard view preferences that carried a two-level table density. */
const LEGACY_DASHBOARD_PREFERENCES_KEY = 'notify-chain:dashboard-preferences:v1';

export const DEFAULT_DENSITY: AppearanceDensity = 'comfortable';

export function isAppearanceTheme(value: unknown): value is AppearanceTheme {
  return value === 'light' || value === 'dark';
}

export function isAppearanceDensity(value: unknown): value is AppearanceDensity {
  return value === 'compact' || value === 'comfortable' || value === 'spacious';
}

/** Theme from the OS preference, or dark when unknown (the dashboard default). */
export function systemTheme(): AppearanceTheme {
  try {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: light)').matches
    ) {
      return 'light';
    }
  } catch {
    // matchMedia may be unavailable or throw in some embedded browsers.
  }
  return 'dark';
}

export function defaultAppearance(): AppearancePreferences {
  return { theme: systemTheme(), density: DEFAULT_DENSITY };
}

function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readLegacyDensity(): AppearanceDensity | null {
  const raw = readItem(LEGACY_DASHBOARD_PREFERENCES_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { density?: unknown } | null;
    return isAppearanceDensity(parsed?.density) ? parsed.density : null;
  } catch {
    return null;
  }
}

/** Load saved preferences. Invalid or missing values fall back to defaults. Never throws. */
export function loadAppearancePreferences(): AppearancePreferences {
  const storedTheme = readItem(THEME_STORAGE_KEY);
  const storedDensity = readItem(DENSITY_STORAGE_KEY);

  return {
    theme: isAppearanceTheme(storedTheme) ? storedTheme : systemTheme(),
    density: isAppearanceDensity(storedDensity)
      ? storedDensity
      : (readLegacyDensity() ?? DEFAULT_DENSITY),
  };
}

export function saveAppearancePreferences(preferences: AppearancePreferences): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preferences.theme);
    localStorage.setItem(DENSITY_STORAGE_KEY, preferences.density);
  } catch {
    // Storage may be unavailable (private mode, quota); preferences still
    // apply for the current session.
  }
}

export function clearAppearancePreferences(): void {
  try {
    localStorage.removeItem(THEME_STORAGE_KEY);
    localStorage.removeItem(DENSITY_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

/** Reflect preferences on the root element for CSS consumption. */
export function applyAppearance(
  preferences: AppearancePreferences,
  root: HTMLElement | null = typeof document === 'undefined' ? null : document.documentElement,
): void {
  if (!root) return;
  root.setAttribute('data-theme', preferences.theme);
  root.setAttribute('data-density', preferences.density);
}
