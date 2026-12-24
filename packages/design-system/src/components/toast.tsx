import type { CSSProperties } from 'react';
import { toast as sonner, Toaster as SonnerToaster } from 'sonner';

/**
 * Clears the mobile bottom nav, at every width, and an open `ActionBar` above it (`--toast-lift`,
 * set by the stylesheet while one is open), so a toast never covers the main action.
 */
const BOTTOM_OFFSET =
  'calc(3.5rem + env(safe-area-inset-bottom) + 0.75rem + var(--toast-lift, 0px))';
const SAVING_TOAST_ID = 'saving';

const SEMANTIC_TOKENS = {
  '--normal-bg': 'var(--popover)',
  '--normal-text': 'var(--popover-foreground)',
  '--normal-border': 'var(--edge)',
  '--border-radius': 'var(--radius-box)',
} as CSSProperties;

/**
 * DESIGN.md §2.6: the toast carries the theme's edge and lifted elevation step. Sonner's own
 * stylesheet is unlayered and fixes a 1px border and its own shadow, which no variable reaches,
 * so these two win by importance; colours and radius still come through the variables above.
 */
const TOAST_CLASS_NAMES = {
  toast: 'edge! shadow-lg!',
  // Sonner fixes its action at 24px; a finger needs 44 (DESIGN.md §6).
  actionButton: 'pointer-coarse:h-11! pointer-coarse:px-4!',
};

/** Long enough to read, decide and reach the button; hovering or focusing the toast pauses it. */
const UNDO_DURATION_MS = 8_000;

/**
 * The app's only toast host. Sonner's stylesheet removes all motion for
 * `prefers-reduced-motion`.
 */
export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-right"
      visibleToasts={3}
      offset={{ bottom: BOTTOM_OFFSET }}
      mobileOffset={{ bottom: BOTTOM_OFFSET }}
      style={SEMANTIC_TOKENS}
      toastOptions={{ classNames: TOAST_CLASS_NAMES }}
    />
  );
}

interface NotifyAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface NotifyFailureInput {
  /** Failures with the same key share one toast, however often they repeat. */
  readonly key: string;
  readonly message: string;
  readonly onRetry?: () => void;
  /** Replaces the retry action, for a failure whose next step is not a retry. */
  readonly action?: NotifyAction;
  /** Localised label for the retry action; defaults to English "Retry". */
  readonly retryLabel?: string;
}

export interface NotifyUndoableInput {
  readonly key: string;
  readonly message: string;
  readonly undoLabel: string;
  readonly onUndo: () => void;
}

// react-doctor-disable-next-line react-doctor/only-export-components -- ruling: toast-single-module: spec F4 keeps Sonner behind one wrapper file, and no fast-refresh boundary depends on this module.
export const notify = {
  /** Sonner replaces a toast that keeps its id, which is what deduplicates. */
  failure(this: void, { key, message, onRetry, action, retryLabel }: NotifyFailureInput): void {
    const resolvedAction =
      action ??
      (onRetry === undefined ? undefined : { label: retryLabel ?? 'Retry', onClick: onRetry });
    sonner.error(message, {
      id: `failure:${key}:${message}`,
      ...(resolvedAction === undefined ? {} : { action: resolvedAction }),
    });
  },
  success(this: void, message: string): void {
    sonner.success(message, { id: `success:${message}` });
  },
  /** An action that already happened on screen, with a way back. One toast per `key`. */
  undoable(this: void, { key, message, undoLabel, onUndo }: NotifyUndoableInput): void {
    sonner.success(message, {
      id: `undo:${key}`,
      duration: UNDO_DURATION_MS,
      action: { label: undoLabel, onClick: onUndo },
    });
  },
  /** The action did not hold (its save failed), so there is nothing left to undo. */
  dismissUndoable(this: void, key: string): void {
    sonner.dismiss(`undo:${key}`);
  },
  /** `label` is the localised "Saving…"; English when omitted. */
  saving(this: void, label = 'Saving…'): void {
    sonner.loading(label, { id: SAVING_TOAST_ID });
  },
  /** `label` is the localised "Saved"; English when omitted. */
  saved(this: void, label = 'Saved'): void {
    sonner.success(label, { id: SAVING_TOAST_ID });
  },
  dismissSaving(this: void): void {
    sonner.dismiss(SAVING_TOAST_ID);
  },
};
