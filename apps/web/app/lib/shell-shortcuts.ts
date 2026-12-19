import { isImeComposingEvent } from '@app/shared';

/** How long the `G` prefix stays armed before the sequence resets. */
export const SHELL_GO_SEQUENCE_TIMEOUT_MS = 1000;

export type ShellNavigationTarget = '/library' | '/discover' | '/settings' | '/search';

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

/** Modal dialogs and alertdialogs both carry `aria-modal="true"` in the design system. */
export function isModalDialogOpen(
  root: ParentNode | null = typeof document === 'undefined' ? null : document,
): boolean {
  if (root === null) return false;
  return (
    root.querySelector(
      '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]',
    ) !== null
  );
}

/** Keys a browser, IME or another handler already owns never trigger shell shortcuts. */
export function isShellShortcutEventBlocked(event: {
  readonly defaultPrevented?: boolean | undefined;
  readonly isComposing?: boolean | undefined;
  readonly key: string;
  readonly keyCode?: number | undefined;
  readonly repeat?: boolean | undefined;
}): boolean {
  return event.defaultPrevented === true || event.repeat === true || isImeComposingEvent(event);
}

export interface ShellShortcutBlockContext {
  readonly paletteOpen: boolean;
  readonly modalOpen: boolean;
  readonly target: EventTarget | null;
  readonly navSheetOpen?: boolean | undefined;
}

/** Overlays and typing targets own the keyboard while they are active. */
export function isShellShortcutContextBlocked(context: ShellShortcutBlockContext): boolean {
  return (
    context.paletteOpen ||
    context.modalOpen ||
    context.navSheetOpen === true ||
    isEditableShortcutTarget(context.target)
  );
}

/**
 * Cmd/Ctrl+B toggles the sidebar only as a bare primary-modifier chord: no Alt or
 * Shift, no repeat or composition, and not while a field or overlay owns the key.
 */
export function isSidebarToggleShortcut(event: KeyboardEvent): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return false;
  if (isShellShortcutEventBlocked(event)) return false;
  return event.key.toLowerCase() === 'b';
}

/**
 * Cmd/Ctrl+\ collapses or expands the desktop rail: the same bare primary-modifier
 * guards as Cmd/Ctrl+B, and the backslash key as either character or physical code.
 */
export function isSidebarExpandShortcut(event: KeyboardEvent): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return false;
  if (isShellShortcutEventBlocked(event)) return false;
  return event.key === '\\' || event.code === 'Backslash';
}
