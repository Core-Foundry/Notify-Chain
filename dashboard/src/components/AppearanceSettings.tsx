import { useId } from 'react';
import { useAppearanceStore } from '../store/appearanceStore';
import { APPEARANCE_DENSITIES, APPEARANCE_THEMES } from '../utils/appearancePreferences';

/**
 * Dashboard appearance controls (#1297): light/dark theme and interface
 * density. Changes apply immediately across every dashboard surface and are
 * remembered between visits.
 */
export function AppearanceSettings() {
  const id = useId();
  const theme = useAppearanceStore((state) => state.theme);
  const density = useAppearanceStore((state) => state.density);
  const setTheme = useAppearanceStore((state) => state.setTheme);
  const setDensity = useAppearanceStore((state) => state.setDensity);
  const resetAppearance = useAppearanceStore((state) => state.resetAppearance);

  return (
    <details className="appearance-settings" data-theme-choice={theme} data-density={density}>
      <summary className="appearance-settings__toggle" aria-label="Appearance settings">
        Appearance
      </summary>
      <div className="appearance-settings__panel">
        <fieldset className="appearance-settings__group">
          <legend className="appearance-settings__legend">Theme</legend>
          {APPEARANCE_THEMES.map((option) => (
            <label key={option.id} className="appearance-settings__option">
              <input
                type="radio"
                name={`${id}-theme`}
                value={option.id}
                checked={theme === option.id}
                onChange={() => setTheme(option.id)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="appearance-settings__group">
          <legend className="appearance-settings__legend">Density</legend>
          {APPEARANCE_DENSITIES.map((option) => {
            const labelId = `${id}-density-${option.id}-label`;
            const descriptionId = `${id}-density-${option.id}-description`;
            return (
              <label key={option.id} className="appearance-settings__option">
                <input
                  type="radio"
                  name={`${id}-density`}
                  value={option.id}
                  checked={density === option.id}
                  aria-labelledby={labelId}
                  aria-describedby={descriptionId}
                  onChange={() => setDensity(option.id)}
                />
                <span id={labelId}>{option.label}</span>
                <span id={descriptionId} className="appearance-settings__description">
                  {option.description}
                </span>
              </label>
            );
          })}
        </fieldset>

        <button type="button" className="appearance-settings__reset" onClick={resetAppearance}>
          Reset appearance
        </button>
      </div>
    </details>
  );
}
