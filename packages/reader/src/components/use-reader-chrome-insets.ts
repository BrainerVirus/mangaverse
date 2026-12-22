import { useCallback, useMemo } from 'react';
import { useStateReducer } from '@app/design-system';
import type { ReaderSettings } from '@app/shared';
import {
  isPhoneViewportWidth,
  READER_PHONE_DECK_HEIGHT_PX,
  resolveReaderChromeInsets,
} from '../core/page-fit.js';
import type { ReaderOverlayInsets, ReaderViewport } from '../core/types.js';

export interface ReaderChromeInsets {
  readonly insets: ReaderOverlayInsets;
  /** The deck never hides, so the page is laid out above it instead of under it. */
  readonly deckPinned: boolean;
  /** Goes on the phone deck, or the loading stage's spacer: the pinned layout reserves its height. */
  readonly deckRef: (node: HTMLDivElement | null) => (() => void) | undefined;
}

/** The room the chrome claims from the page and the tap zones, for this viewport and setting. */
export function useReaderChromeInsets(
  viewport: ReaderViewport,
  chromeVisibility: ReaderSettings['chromeVisibility'] | undefined,
): ReaderChromeInsets {
  const [deckHeight, setDeckHeight] = useStateReducer<number, number>(
    // A node without layout (jsdom, a hidden container) keeps the last known height, which starts
    // at the default deck's: that constant is only the no-layout fallback.
    (current, next) => (next > 0 ? next : current),
    READER_PHONE_DECK_HEIGHT_PX,
  );
  // Measured as the deck or its spacer attaches, before paint; the observer follows text size and safe insets.
  const deckRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (node === null) return undefined;
      // The laid-out height keeps its fraction and ignores the chrome's transform. Rounded up, so the
      // page never ends under the deck; no layout computes to `auto`, which is no measurement.
      const measure = () =>
        setDeckHeight(Math.ceil(Number.parseFloat(getComputedStyle(node).height)) || 0);
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    },
    [setDeckHeight],
  );
  const deckPinned = chromeVisibility === 'always' && isPhoneViewportWidth(viewport.width);
  const insets = useMemo(
    () => resolveReaderChromeInsets(viewport.width, deckPinned ? deckHeight : undefined),
    [deckHeight, deckPinned, viewport.width],
  );
  return { insets, deckPinned, deckRef };
}
