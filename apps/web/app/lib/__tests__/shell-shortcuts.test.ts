import { describe, expect, it, vi } from 'vitest';
import {
  createShellShortcutHandler,
  isEditableShortcutTarget,
  isModalDialogOpen,
  isReaderShortcutPath,
  isShellShortcutContextBlocked,
  isShellShortcutEventBlocked,
  isSidebarToggleShortcut,
  SHELL_GO_SEQUENCE_TIMEOUT_MS,
  type ShellNavigationTarget,
  type ShellShortcutEnvironment,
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

function setup(start = 0) {
  let time = start;
  const navigate = vi.fn<(to: ShellNavigationTarget) => void>();
  const focusSearch = vi.fn<() => boolean>(() => true);
  const openShortcutsHelp = vi.fn<() => void>();
  const handler = createShellShortcutHandler({
    navigate,
    focusSearch,
    openShortcutsHelp,
    now: () => time,
  });
  const env = (overrides: Partial<ShellShortcutEnvironment> = {}): ShellShortcutEnvironment => ({
    pathname: '/library',
    paletteOpen: false,
    modalOpen: false,
    target: null,
    ...overrides,
  });
  return {
    navigate,
    focusSearch,
    openShortcutsHelp,
    handler,
    env,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe('shell shortcuts', () => {
  it('opens search with / from another route and focuses the field when already on /search', () => {
    const { handler, env, navigate, focusSearch } = setup();
    const fromLibrary = press('/');
    handler.handleKeyDown(fromLibrary, env({ pathname: '/library' }));
    expect(fromLibrary.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/search');
    expect(focusSearch).not.toHaveBeenCalled();

    const onSearch = press('/');
    handler.handleKeyDown(onSearch, env({ pathname: '/search' }));
    expect(onSearch.defaultPrevented).toBe(true);
    expect(focusSearch).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledTimes(1);

    focusSearch.mockReturnValue(false);
    handler.handleKeyDown(press('/'), env({ pathname: '/search' }));
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it('navigates on G then L/D/S within the timeout and resets after a timeout', () => {
    const { handler, env, navigate, advance } = setup();

    for (const [second, route] of [
      ['l', '/library'],
      ['d', '/discover'],
      ['s', '/settings'],
    ] as const) {
      handler.handleKeyDown(press('g'), env());
      const event = press(second);
      handler.handleKeyDown(event, env());
      expect(event.defaultPrevented).toBe(true);
      expect(navigate).toHaveBeenLastCalledWith(route);
    }
    expect(navigate).toHaveBeenCalledTimes(3);

    // G alone does nothing; after the timeout the second key is ignored.
    handler.handleKeyDown(press('g'), env());
    advance(SHELL_GO_SEQUENCE_TIMEOUT_MS + 1);
    const late = press('l');
    handler.handleKeyDown(late, env());
    expect(late.defaultPrevented).toBe(false);
    expect(navigate).toHaveBeenCalledTimes(3);

    // A second sequence works again.
    handler.handleKeyDown(press('g'), env());
    handler.handleKeyDown(press('l'), env());
    expect(navigate).toHaveBeenCalledTimes(4);
  });

  it('opens the shortcuts help dialog on ?', () => {
    const { handler, env, openShortcutsHelp } = setup();
    const event = press('?');
    handler.handleKeyDown(event, env());
    expect(event.defaultPrevented).toBe(true);
    expect(openShortcutsHelp).toHaveBeenCalledTimes(1);
  });

  it('ignores typing targets, modifiers, repeats, composition and modals', () => {
    const { handler, env, navigate, openShortcutsHelp, focusSearch } = setup();
    const input = document.createElement('input');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const combobox = document.createElement('div');
    combobox.setAttribute('role', 'combobox');
    expect(isEditableShortcutTarget(input)).toBe(true);
    expect(isEditableShortcutTarget(editable)).toBe(true);
    expect(isEditableShortcutTarget(combobox)).toBe(true);
    expect(isEditableShortcutTarget(document.body)).toBe(false);

    for (const target of [input, editable, combobox]) {
      handler.handleKeyDown(press('/'), env({ target }));
      handler.handleKeyDown(press('g'), env({ target }));
      handler.handleKeyDown(press('l'), env({ target }));
      const question = press('?');
      handler.handleKeyDown(question, env({ target }));
      expect(question.defaultPrevented).toBe(false);
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(openShortcutsHelp).not.toHaveBeenCalled();

    const modalQuestion = press('?');
    handler.handleKeyDown(modalQuestion, env({ modalOpen: true }));
    expect(modalQuestion.defaultPrevented).toBe(false);

    const paletteQuestion = press('?');
    handler.handleKeyDown(paletteQuestion, env({ paletteOpen: true }));
    expect(paletteQuestion.defaultPrevented).toBe(false);

    for (const kwargs of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      const event = press('/', kwargs);
      handler.handleKeyDown(event, env());
      expect(event.defaultPrevented).toBe(false);
    }
    for (const kwargs of [
      { repeat: true },
      { isComposing: true },
      { defaultPrevented: true },
      { keyCode: 229 },
    ]) {
      const event = press('?', kwargs);
      handler.handleKeyDown(event, env());
    }
    for (const key of ['Process', 'Unidentified']) {
      const event = press(key);
      handler.handleKeyDown(event, env());
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(focusSearch).not.toHaveBeenCalled();
    expect(openShortcutsHelp).not.toHaveBeenCalled();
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
    const { handler, env, navigate, openShortcutsHelp } = setup();
    expect(isReaderShortcutPath('/reader/ch-1')).toBe(true);
    expect(isReaderShortcutPath('/reader')).toBe(true);
    expect(isReaderShortcutPath('/library')).toBe(false);

    for (const pathname of ['/reader/ch-1', '/reader']) {
      const question = press('?');
      handler.handleKeyDown(question, env({ pathname }));
      const slash = press('/');
      handler.handleKeyDown(slash, env({ pathname }));
      handler.handleKeyDown(press('g'), env({ pathname }));
      handler.handleKeyDown(press('l'), env({ pathname }));
      expect(question.defaultPrevented).toBe(false);
      expect(slash.defaultPrevented).toBe(false);
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(openShortcutsHelp).not.toHaveBeenCalled();
  });
});
