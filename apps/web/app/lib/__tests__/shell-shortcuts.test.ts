import { describe, expect, it } from 'vitest';
import {
  isEditableShortcutTarget,
  isModalDialogOpen,
  isReaderShortcutPath,
  isShellShortcutContextBlocked,
  isShellShortcutEventBlocked,
  isSidebarToggleShortcut,
} from '../shell-shortcuts.js';

function press(
  key: string,
  options: {
    readonly metaKey?: boolean;
    readonly ctrlKey?: boolean;
    readonly altKey?: boolean;
    readonly shiftKey?: boolean;
    readonly repeat?: boolean;
    readonly isComposing?: boolean;
    readonly keyCode?: number;
    readonly defaultPrevented?: boolean;
  } = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    cancelable: true,
    repeat: options.repeat ?? false,
    isComposing: options.isComposing ?? false,
    metaKey: options.metaKey ?? false,
    ctrlKey: options.ctrlKey ?? false,
    altKey: options.altKey ?? false,
    shiftKey: options.shiftKey ?? false,
  });
  if (options.keyCode !== undefined) {
    Object.defineProperty(event, 'keyCode', { value: options.keyCode });
  }
  if (options.defaultPrevented === true) event.preventDefault();
  return event;
}

describe('shell shortcut guards', () => {
  it('detects editable typing targets', () => {
    const input = document.createElement('input');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const combobox = document.createElement('div');
    combobox.setAttribute('role', 'combobox');
    expect(isEditableShortcutTarget(input)).toBe(true);
    expect(isEditableShortcutTarget(editable)).toBe(true);
    expect(isEditableShortcutTarget(combobox)).toBe(true);
    expect(isEditableShortcutTarget(document.body)).toBe(false);
  });

  it('detects dialog and alertdialog modals, and shared event/context blocks', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    expect(isModalDialogOpen()).toBe(true);
    dialog.setAttribute('role', 'alertdialog');
    expect(isModalDialogOpen()).toBe(true);
    expect(isModalDialogOpen(dialog.parentElement)).toBe(true);
    dialog.remove();
    expect(isModalDialogOpen()).toBe(false);

    expect(isShellShortcutEventBlocked(press('k', { repeat: true }))).toBe(true);
    expect(isShellShortcutEventBlocked(press('k', { isComposing: true }))).toBe(true);
    expect(isShellShortcutEventBlocked(press('k', { keyCode: 229 }))).toBe(true);
    expect(isShellShortcutEventBlocked(press('Process'))).toBe(true);
    expect(isShellShortcutEventBlocked(press('k'))).toBe(false);

    const input = document.createElement('input');
    expect(
      isShellShortcutContextBlocked({ paletteOpen: true, modalOpen: false, target: null }),
    ).toBe(true);
    expect(
      isShellShortcutContextBlocked({ paletteOpen: false, modalOpen: true, target: null }),
    ).toBe(true);
    expect(
      isShellShortcutContextBlocked({
        paletteOpen: false,
        modalOpen: false,
        navSheetOpen: true,
        target: null,
      }),
    ).toBe(true);
    expect(
      isShellShortcutContextBlocked({ paletteOpen: false, modalOpen: false, target: input }),
    ).toBe(true);
    expect(
      isShellShortcutContextBlocked({
        paletteOpen: false,
        modalOpen: false,
        target: document.body,
      }),
    ).toBe(false);
  });

  it('treats Cmd/Ctrl+B as a bare primary-modifier chord outside IME, repeat and Alt/Shift', () => {
    expect(isSidebarToggleShortcut(press('b', { metaKey: true }))).toBe(true);
    expect(isSidebarToggleShortcut(press('b', { ctrlKey: true }))).toBe(true);
    expect(isSidebarToggleShortcut(press('B', { metaKey: true }))).toBe(true);
    for (const event of [
      press('b'),
      press('b', { metaKey: true, altKey: true }),
      press('b', { metaKey: true, shiftKey: true }),
      press('b', { ctrlKey: true, shiftKey: true }),
      press('b', { metaKey: true, repeat: true }),
      press('b', { metaKey: true, isComposing: true }),
      press('b', { metaKey: true, keyCode: 229 }),
      press('Process', { metaKey: true }),
      press('k', { metaKey: true }),
    ]) {
      expect(isSidebarToggleShortcut(event)).toBe(false);
    }
    const prevented = press('b', { metaKey: true, defaultPrevented: true });
    expect(isSidebarToggleShortcut(prevented)).toBe(false);
  });

  it('stays off the reader routes so the reader owns its own ? handler', () => {
    expect(isReaderShortcutPath('/reader/ch-1')).toBe(true);
    expect(isReaderShortcutPath('/reader')).toBe(true);
    expect(isReaderShortcutPath('/library')).toBe(false);
  });
});
