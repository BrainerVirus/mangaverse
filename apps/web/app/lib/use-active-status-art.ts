import { useSyncExternalStore } from 'react';
import {
  DEFAULT_STATUS_ANIMATION,
  DEFAULT_STATUS_STYLE,
  isStatusAnimation,
  isStatusStyle,
  type StatusAnimation,
  type StatusStyle,
} from '@app/shared';

function subscribe(callback: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => undefined;
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-status-style', 'data-status-animation'],
  });
  return () => observer.disconnect();
}

/**
 * The status illustration style, read from the root `data-status-style` attribute that
 * `applyThemeToRoot` writes. Like `useActivePet`, reading the document (not the theme
 * context) lets the root crash page, which renders outside every provider, honour it.
 * Server render and a missing or unknown value fall back to Sumi & the Theme Pets.
 */
export function useActiveStatusStyle(): StatusStyle {
  return useSyncExternalStore(
    subscribe,
    () => {
      const value = document.documentElement.dataset.statusStyle;
      return isStatusStyle(value) ? value : DEFAULT_STATUS_STYLE;
    },
    () => DEFAULT_STATUS_STYLE,
  );
}

/** The status animation concept, read from the root `data-status-animation` attribute. */
export function useActiveStatusAnimation(): StatusAnimation {
  return useSyncExternalStore(
    subscribe,
    () => {
      const value = document.documentElement.dataset.statusAnimation;
      return isStatusAnimation(value) ? value : DEFAULT_STATUS_ANIMATION;
    },
    () => DEFAULT_STATUS_ANIMATION,
  );
}
