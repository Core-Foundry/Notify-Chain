import {
  applyAppearance,
  clearAppearancePreferences,
  DENSITY_STORAGE_KEY,
  isAppearanceDensity,
  isAppearanceTheme,
  loadAppearancePreferences,
  saveAppearancePreferences,
  systemTheme,
  THEME_STORAGE_KEY,
} from './appearancePreferences';

// Issue #1297: user-configurable dashboard appearance.

function mockColorScheme(prefersLight: boolean | 'throws') {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: jest.fn((query: string) => {
      if (prefersLight === 'throws') throw new Error('unsupported');
      return {
        matches: prefersLight && query.includes('light'),
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      };
    }),
  });
}

describe('appearance preferences', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it('validates themes and densities', () => {
    expect(isAppearanceTheme('light')).toBe(true);
    expect(isAppearanceTheme('dark')).toBe(true);
    expect(isAppearanceTheme('sepia')).toBe(false);
    for (const density of ['compact', 'comfortable', 'spacious']) {
      expect(isAppearanceDensity(density)).toBe(true);
    }
    expect(isAppearanceDensity('dense')).toBe(false);
    expect(isAppearanceDensity(null)).toBe(false);
  });

  it('defaults to the OS theme and comfortable density', () => {
    mockColorScheme(true);
    expect(loadAppearancePreferences()).toEqual({ theme: 'light', density: 'comfortable' });

    mockColorScheme(false);
    expect(loadAppearancePreferences()).toEqual({ theme: 'dark', density: 'comfortable' });

    mockColorScheme('throws');
    expect(systemTheme()).toBe('dark');
  });

  it('persists and restores theme and density', () => {
    saveAppearancePreferences({ theme: 'light', density: 'spacious' });

    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBe('spacious');
    expect(loadAppearancePreferences()).toEqual({ theme: 'light', density: 'spacious' });
  });

  it('ignores invalid stored values', () => {
    mockColorScheme(false);
    localStorage.setItem(THEME_STORAGE_KEY, 'neon');
    localStorage.setItem(DENSITY_STORAGE_KEY, 'tiny');

    expect(loadAppearancePreferences()).toEqual({ theme: 'dark', density: 'comfortable' });
  });

  it('migrates the density from the earlier dashboard view preferences', () => {
    localStorage.setItem(
      'notify-chain:dashboard-preferences:v1',
      JSON.stringify({ density: 'compact', visibleColumns: [], defaultSort: 'newest' }),
    );
    expect(loadAppearancePreferences().density).toBe('compact');

    localStorage.setItem('notify-chain:dashboard-preferences:v1', '{broken');
    expect(loadAppearancePreferences().density).toBe('comfortable');
  });

  it('clears saved preferences', () => {
    saveAppearancePreferences({ theme: 'light', density: 'compact' });
    clearAppearancePreferences();

    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBeNull();
  });

  it('applies preferences as root attributes', () => {
    const root = document.createElement('html');
    applyAppearance({ theme: 'light', density: 'compact' }, root);

    expect(root).toHaveAttribute('data-theme', 'light');
    expect(root).toHaveAttribute('data-density', 'compact');
    expect(() => applyAppearance({ theme: 'dark', density: 'spacious' }, null)).not.toThrow();
  });
});
