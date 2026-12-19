import { useSyncExternalStore } from 'react';
import { isThemePetId, type ThemePetId } from '@app/shared';

function subscribe(callback: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => undefined;
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-pet'] });
  return () => observer.disconnect();
}

function readPet(): ThemePetId | undefined {
  const value = document.documentElement.dataset.pet;
  return isThemePetId(value) ? value : undefined;
}

/**
 * The pet the active theme (or the Appearance override) resolved to, read from the root
 * `data-pet` attribute that `applyThemeToRoot` writes. Reading the document instead of the
 * theme context lets the root crash page, which renders outside every provider, wear the
 * same pet. `undefined` falls back to Sumi inside `ThemePet`.
 */
export function useActivePet(): ThemePetId | undefined {
  return useSyncExternalStore(subscribe, readPet, () => undefined);
}
