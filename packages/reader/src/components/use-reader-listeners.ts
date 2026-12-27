import { useEffect } from 'react';
import { isImeComposingEvent, type KeyboardShortcutAction } from '@app/shared';
import { resolveWheelAction } from '../core/navigation.js';
import {
  computeScrollTargetTop,
  resolveVerticalNavigationTarget,
} from '../core/scroll-navigation.js';
import { applyPinchZoom, clampZoomTransform } from '../core/zoom.js';
import type { ReaderZoomController } from './use-reader-zoom.js';
import { measureZoomBox } from './zoom-box.js';
import type { ReaderNavigationAction, ReaderSessionInput } from '../core/types.js';
import type { ReaderScrollViewHandle } from './ReaderScrollView.js';
import {
  resolveReaderHotkeyBindings,
  useReaderHotkeys,
  useSuspendCharacterKeys,
} from './hotkeys/index.js';

const MODAL_DIALOG_SELECTOR =
  '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
const EDITABLE_TARGET_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="slider"]';
const BUTTON_SPACE_SELECTOR = 'button, a, [role="button"]';

function hasOpenModalDialog(): boolean {
  return document.querySelector(MODAL_DIALOG_SELECTOR) !== null;
}

function eventElement(target: EventTarget | null): Element | null {
  return target instanceof Element ? target : null;
}

/**
 * Keyboard navigation. Action bindings are matched and registered by TanStack
 * Hotkeys through the reader seam; the callback keeps the existing reader
 * guards and calls preventDefault only when it actually acts. Escape and `?`
 * stay in the window listener below for exact dialog/field ordering parity.
 *
 * The paged layer is the default; the continuous strip resolves its target
 * from the last press instead of the centre-based active page, because during
 * a smooth scroll the active page lags behind and rapid presses would
 * otherwise all resolve to the same index.
 */
export function useReaderKeyboard({
  sessionInput,
  navigate,
  reducedMotion,
  scrollHandleRef,
  verticalTargetRef,
  verticalTargetPendingRef,
  disabled = false,
  onClose,
  onToggleChrome,
  onUserNavigate,
  onToggleFullscreen,
  onPreviousChapter,
  onNextChapter,
  onShowShortcuts,
}: {
  readonly sessionInput: ReaderSessionInput | null;
  readonly navigate: (action: ReaderNavigationAction) => void;
  readonly reducedMotion: boolean;
  readonly scrollHandleRef: { readonly current: ReaderScrollViewHandle | null };
  readonly verticalTargetRef: { current: number };
  readonly verticalTargetPendingRef: { current: boolean };
  readonly disabled?: boolean;
  readonly onClose?: (() => void) | undefined;
  readonly onToggleChrome?: (() => void) | undefined;
  /** Fired on explicit keyboard page-turn navigation (including continuous-strip scrolls). */
  readonly onUserNavigate?: (() => void) | undefined;
  readonly onToggleFullscreen?: (() => void) | undefined;
  readonly onPreviousChapter?: (() => void) | undefined;
  readonly onNextChapter?: (() => void) | undefined;
  /** Opens the `?` shortcuts help; the key wins over a custom `?` binding. */
  readonly onShowShortcuts?: (() => void) | undefined;
}): void {
  const [characterKeysSuspended] = useSuspendCharacterKeys();

  const handleAction = (event: KeyboardEvent, action: KeyboardShortcutAction): void => {
    if (disabled || event.defaultPrevented) return;
    // Composition wins over every reader key, Escape included: Escape cancels
    // the IME candidate, and navigation keys belong to the composition.
    if (isImeComposingEvent(event)) return;
    if (hasOpenModalDialog()) return;
    const target = eventElement(event.target);
    // Typing and slider/select keys belong to the control. Arrows on a focused
    // button still page: closing the settings sheet returns focus to its
    // trigger and must not deaden the reader.
    if (target?.closest(EDITABLE_TARGET_SELECTOR)) return;
    if (event.key === ' ' && target?.closest(BUTTON_SPACE_SELECTOR)) return;
    if (!sessionInput) return;
    const pageCount = sessionInput.chapter.pageCount;

    if (action === 'toggleChrome') {
      if (!onToggleChrome) return;
      event.preventDefault();
      onToggleChrome();
      return;
    }
    if (action === 'toggleFullscreen') {
      if (!onToggleFullscreen) return;
      event.preventDefault();
      onToggleFullscreen();
      return;
    }
    if (action === 'prevChapter' || action === 'nextChapter') {
      const goToChapter = action === 'nextChapter' ? onNextChapter : onPreviousChapter;
      if (!goToChapter) return;
      event.preventDefault();
      goToChapter();
      return;
    }

    event.preventDefault();
    const navigationAction: ReaderNavigationAction = { type: action };
    if (sessionInput.settings.readingMode === 'vertical') {
      if (action === 'nextPage' && verticalTargetRef.current >= pageCount - 1) {
        navigate(navigationAction);
        return;
      }
      onUserNavigate?.();
      // In the continuous strip, navigation moves the scroll position to the
      // target page's centre; the target advances on the press itself, so a
      // burst of presses is never resolved from a stale (centre-based) index.
      const handle = scrollHandleRef.current;
      const targetPage = resolveVerticalNavigationTarget(
        verticalTargetRef.current,
        navigationAction,
        pageCount,
      );
      verticalTargetRef.current = targetPage;
      verticalTargetPendingRef.current = true;
      if (!handle) return;
      const container = handle.scrollContainer();
      if (container === null) return;
      const top = computeScrollTargetTop(
        handle.measurePages(),
        targetPage,
        container.clientHeight,
        container.scrollHeight,
      );
      // A jump across pages is instant: a smooth animation over a virtualised
      // strip keeps mounting rows whose real height lands mid-animation, and
      // a moving target can cancel the animation short of the page. One page
      // still animates, which is the only case where the motion is readable.
      const far = Math.abs(top - container.scrollTop) > container.clientHeight * 1.5;
      container.scrollTo({ top, behavior: reducedMotion || far ? 'auto' : 'smooth' });
      return;
    }
    navigate(navigationAction);
  };

  const hotkeyDefinitions =
    sessionInput === null
      ? []
      : resolveReaderHotkeyBindings(sessionInput.settings, {
          // The thin listener below owns these two keys; filtering their
          // bindings out here keeps a single handler per press.
          helpActive: onShowShortcuts !== undefined,
          closeActive: onClose !== undefined,
        }).map((binding) => ({
          hotkey: binding.hotkey,
          enabled: !disabled,
          callback: (event: KeyboardEvent) => handleAction(event, binding.action),
        }));
  useReaderHotkeys(hotkeyDefinitions);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: a window-level keydown listener for Escape and the `?` help key, bound and unbound with the session
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (disabled || event.defaultPrevented) return;
      // Composition wins over every reader key, Escape included: Escape cancels
      // the IME candidate, and navigation keys belong to the composition.
      if (isImeComposingEvent(event)) return;
      if (hasOpenModalDialog()) return;
      const target = eventElement(event.target);
      // Escape is the reader's leave key even when a non-modal control is focused;
      // in-reader text and select controls only exist inside modal sheets, which
      // the modal guard above already leaves to the dialog.
      if (event.key === 'Escape' && onClose) {
        event.preventDefault();
        onClose();
        return;
      }
      // Typing and slider/select keys belong to the control. Arrows on a focused
      // button still page: closing the settings sheet returns focus to its
      // trigger and must not deaden the reader.
      if (target?.closest(EDITABLE_TARGET_SELECTOR)) return;
      if (event.key === ' ' && target?.closest(BUTTON_SPACE_SELECTOR)) return;
      // `?` opens the shortcuts help (Shift+/ on most layouts). Checked after
      // the typing guards above, so a literal ? in a field still types.
      if (
        !characterKeysSuspended &&
        event.key === '?' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        onShowShortcuts
      ) {
        event.preventDefault();
        onShowShortcuts();
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [characterKeysSuspended, disabled, onClose, onShowShortcuts]);
}

/** How long the wheel must rest before the zoom is published to React state. */
const WHEEL_COMMIT_IDLE_MS = 150;

/**
 * Ctrl+wheel zoom (wheelBehavior 'zoom'). The paged layer owns the listener, so
 * the scroll strip keeps native wheel scrolling, and passive: false lets the
 * handler cancel the browser's own page zoom.
 */
export function useReaderWheelZoom({
  sessionInput,
  surface,
  zoom,
}: {
  readonly sessionInput: ReaderSessionInput | null;
  /** The surface the zoom layer fills; its rect is the layer's layout box. */
  readonly surface: HTMLDivElement | null;
  /** Gesture zoom: applied to the layer per frame and committed when idle. */
  readonly zoom: ReaderZoomController;
}): void {
  // The listener lives on the surface and only reacts to wheel events that
  // start on the paged zoom layer. Binding it to the layer element would need
  // the node as render state, and the node only exists in paged mode.
  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: a non-passive wheel listener on the reader surface
  useEffect(() => {
    if (surface === null || sessionInput === null) return;

    // Trackpads send many small deltas per frame; queue them and apply the whole
    // burst against one measured box. The layer is written directly, so a wheel
    // burst never renders the reader; one commit follows when the wheel rests.
    const initial = measureZoomBox(surface);
    if (initial === null) return;
    let box = initial;
    let steps: { readonly delta: number; readonly x: number; readonly y: number }[] = [];
    let frame: number | null = null;
    let commitTimer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      frame = null;
      const pending = steps;
      steps = [];
      if (pending.length === 0) return;
      zoom.apply((current) => {
        let next = current;
        for (const step of pending) {
          next = clampZoomTransform(
            // One ~100px wheel notch is ~22%; trackpads send many small deltas.
            applyPinchZoom(next, next.scale, next.scale * Math.exp(-step.delta * 0.002), {
              centerX: step.x,
              centerY: step.y,
            }),
            box.width,
            box.height,
            box.width,
            box.height,
          );
        }
        return next;
      });
      if (commitTimer !== null) clearTimeout(commitTimer);
      commitTimer = setTimeout(() => {
        commitTimer = null;
        zoom.commit();
      }, WHEEL_COMMIT_IDLE_MS);
    };

    const handleWheel = (event: WheelEvent) => {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        target.closest('[data-testid="reader-zoom-layer"]') === null
      )
        return;
      const action = resolveWheelAction(event, sessionInput.settings);
      if (action.type !== 'zoom') return;
      event.preventDefault();
      steps.push({
        delta: action.delta ?? 0,
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      });
      frame ??= window.requestAnimationFrame(flush);
    };

    const commitPending = (nextBox: typeof box) => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        flush();
      }
      if (commitTimer === null) return;
      clearTimeout(commitTimer);
      commitTimer = null;
      zoom.apply((current) =>
        clampZoomTransform(current, nextBox.width, nextBox.height, nextBox.width, nextBox.height),
      );
      zoom.commit();
    };

    const observer = new ResizeObserver(() => {
      box = measureZoomBox(surface) ?? box;
      // Commit a live wheel zoom in the same resize turn as useReaderViewport so the
      // session rebuild carries the new step instead of clamping and overwriting with the old one.
      commitPending(box);
    });
    observer.observe(surface);
    surface.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      observer.disconnect();
      surface.removeEventListener('wheel', handleWheel);
      // A page decoding rebuilds the session before the wheel rests:
      // publish the zoom now, kept on the page in the box the surface has by then.
      commitPending(measureZoomBox(surface) ?? box);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- zoom.apply/commit are read by the deferred frame flush, not in the effect body
  }, [sessionInput, surface, zoom]);
}
