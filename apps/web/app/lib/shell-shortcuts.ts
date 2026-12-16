/** How long the `G` prefix stays armed before the sequence resets. */
export const SHELL_GO_SEQUENCE_TIMEOUT_MS = 1000;

export type ShellNavigationTarget = '/library' | '/discover' | '/settings' | '/search';

const GO_TARGETS: Readonly<Record<string, '/library' | '/discover' | '/settings'>> = {
  l: '/library',
  d: '/discover',
  s: '/settings',
};

export interface ShellShortcutEnvironment {
  readonly pathname: string;
  readonly paletteOpen: boolean;
  readonly modalOpen: boolean;
  readonly target: EventTarget | null;
}

export interface ShellShortcutActions {
  readonly navigate: (to: ShellNavigationTarget) => void;
  /** Focuses the search field on /search; returns false when it is not on screen yet. */
  readonly focusSearch: () => boolean;
  readonly openShortcutsHelp: () => void;
  readonly now?: () => number;
}

export interface ShellShortcutHandler {
  handleKeyDown(event: KeyboardEvent, environment: ShellShortcutEnvironment): void;
  resetSequence(): void;
}

const EDITABLE_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="combobox"]',
  '[role="textbox"]',
].join(', ');

/** Typing targets keep their keys: shortcuts never steal a literal /, ?, or G from a field. */
export function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest(EDITABLE_SELECTOR) !== null;
}

/** The reader owns its keyboard (including `?`), so shell shortcuts stay off its routes. */
export function isReaderShortcutPath(pathname: string): boolean {
  return pathname === '/reader' || pathname.startsWith('/reader/');
}

/**
 * Shell keyboard shortcuts beyond Cmd/Ctrl+K: `/` search, `G` then L/D/S navigation,
 * and `?` shortcut help. Nothing fires while typing, composing, repeating, with
 * Ctrl/Meta/Alt held, while the palette or a modal dialog is open, or on the reader.
 */
export function createShellShortcutHandler(actions: ShellShortcutActions): ShellShortcutHandler {
  const now = actions.now ?? Date.now;
  let goPressedAt: number | null = null;
  const resetSequence = () => {
    goPressedAt = null;
  };

  return {
    resetSequence,
    handleKeyDown(event, environment) {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (environment.paletteOpen || environment.modalOpen) {
        resetSequence();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) {
        resetSequence();
        return;
      }
      if (
        isReaderShortcutPath(environment.pathname) ||
        isEditableShortcutTarget(environment.target)
      ) {
        resetSequence();
        return;
      }

      const key = event.key;
      const lower = key.toLowerCase();
      if (lower === 'g' && key.length === 1) {
        goPressedAt = now();
        return;
      }
      if (goPressedAt !== null) {
        const elapsed = now() - goPressedAt;
        const target = elapsed <= SHELL_GO_SEQUENCE_TIMEOUT_MS ? GO_TARGETS[lower] : undefined;
        resetSequence();
        if (target !== undefined) {
          event.preventDefault();
          actions.navigate(target);
          return;
        }
      }
      if (key === '/') {
        event.preventDefault();
        if (environment.pathname === '/search' && actions.focusSearch()) return;
        actions.navigate('/search');
        return;
      }
      if (key === '?') {
        event.preventDefault();
        actions.openShortcutsHelp();
      }
    },
  };
}
