import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformRuntime } from '@app/platform';
import { HotkeyManager, HotkeysProvider, type HotkeyPlatform } from '../../lib/hotkeys/index.js';
import {
  SHELL_GO_SEQUENCE_TIMEOUT_MS,
  type ShellNavigationTarget,
} from '../../lib/shell-shortcuts.js';
import { useCommandPaletteStore } from '../../stores/useCommandPaletteStore.js';
import { useLayoutStore } from '../../stores/useLayoutStore.js';
import { useShortcutsHelpStore } from '../../stores/useShortcutsHelpStore.js';
import { useShellHotkeys } from '../shell/use-shell-hotkeys.js';
import { useSidebarToggleHotkey } from '../shell/use-sidebar-toggle-hotkey.js';

interface KeyOptions extends KeyboardEventInit {
  readonly target?: EventTarget;
  readonly keyCode?: number;
  readonly beforeDispatch?: (event: KeyboardEvent) => void;
}

function dispatchKey(key: string, options: KeyOptions = {}): KeyboardEvent {
  const { target = document.body, keyCode, beforeDispatch, ...init } = options;
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  if (keyCode !== undefined) Object.defineProperty(event, 'keyCode', { value: keyCode });
  beforeDispatch?.(event);
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function Harness({
  runtime,
  pathname,
  navigate,
}: {
  readonly runtime: PlatformRuntime;
  readonly pathname: string;
  readonly navigate: (to: ShellNavigationTarget) => void;
}) {
  useShellHotkeys({ runtime, pathname, navigate });
  return null;
}

function SidebarHotkeyProbe() {
  useSidebarToggleHotkey();
  return null;
}

interface RenderShellOptions {
  readonly runtime?: PlatformRuntime;
  readonly pathname?: string;
  readonly platform?: HotkeyPlatform;
  readonly suspendCharacterKeys?: boolean | undefined;
}

function renderShell({
  runtime = 'web',
  pathname = '/library',
  platform = 'linux',
  suspendCharacterKeys,
}: RenderShellOptions = {}) {
  const navigate = vi.fn<(to: ShellNavigationTarget) => void>();
  let currentPathname = pathname;
  let currentSuspend = suspendCharacterKeys;
  const tree = () => (
    <HotkeysProvider platform={platform} suspendCharacterKeys={currentSuspend}>
      <SidebarHotkeyProbe />
      <Harness
        key={`${runtime}:${currentPathname}`}
        runtime={runtime}
        pathname={currentPathname}
        navigate={navigate}
      />
    </HotkeysProvider>
  );
  const result = render(tree());
  return {
    ...result,
    navigate,
    setPathname: (next: string) => {
      currentPathname = next;
      result.rerender(tree());
    },
    setSuspendCharacterKeys: (next: boolean) => {
      currentSuspend = next;
      result.rerender(tree());
    },
  };
}

function appendElement(tag: string, attributes: Record<string, string> = {}): HTMLElement {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.appendChild(element);
  return element;
}

afterEach(() => {
  cleanup();
  HotkeyManager.resetInstance();
  vi.useRealTimers();
  document
    .querySelectorAll(
      '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-testid="search-input"]',
    )
    .forEach((element) => element.remove());
  useCommandPaletteStore.setState({ isOpen: false, query: '' });
  useShortcutsHelpStore.setState({ isOpen: false, pending: false });
  useLayoutStore.setState({
    deviceLayout: 'desktop',
    sidebarOpen: true,
    sidebarExpanded: false,
    navSheetOpen: false,
  });
});

const PALETTE_MODIFIERS: readonly KeyboardEventInit[] = [
  { metaKey: true },
  { ctrlKey: true },
  { metaKey: true, ctrlKey: true },
  { metaKey: true, altKey: true },
  { ctrlKey: true, altKey: true },
  { metaKey: true, ctrlKey: true, altKey: true },
  { metaKey: true, shiftKey: true },
  { ctrlKey: true, shiftKey: true },
  { metaKey: true, ctrlKey: true, shiftKey: true },
  { metaKey: true, altKey: true, shiftKey: true },
  { ctrlKey: true, altKey: true, shiftKey: true },
  { metaKey: true, ctrlKey: true, altKey: true, shiftKey: true },
];

describe('shell hotkeys: Cmd/Ctrl+K palette toggle', () => {
  for (const platform of ['mac', 'windows', 'linux'] as const) {
    it(`keeps the full #697 modifier matrix on ${platform}, preventing default only when toggling`, () => {
      renderShell({ platform, pathname: '/library' });

      for (const modifiers of PALETTE_MODIFIERS) {
        const opened = dispatchKey('k', modifiers);
        expect(opened.defaultPrevented).toBe(true);
        expect(useCommandPaletteStore.getState().isOpen).toBe(true);

        const closed = dispatchKey('k', modifiers);
        expect(closed.defaultPrevented).toBe(true);
        expect(useCommandPaletteStore.getState().isOpen).toBe(false);
      }

      const capsLock = dispatchKey('K', { metaKey: true });
      expect(capsLock.defaultPrevented).toBe(true);
      expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    });
  }

  it('closes the open palette on a second press and clears its query', () => {
    renderShell();
    expect(dispatchKey('k', { metaKey: true }).defaultPrevented).toBe(true);
    act(() => {
      useCommandPaletteStore.getState().setQuery('theme');
    });
    expect(dispatchKey('K', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState()).toMatchObject({ isOpen: false, query: '' });
  });

  it('works in form fields and over the nav sheet, dialog and alertdialog', () => {
    renderShell();
    const input = appendElement('input');
    const textarea = appendElement('textarea');
    const select = appendElement('select');
    const editable = appendElement('div', { contenteditable: 'true' });
    const combobox = appendElement('div', { role: 'combobox' });
    const dialog = appendElement('div', { role: 'dialog', 'aria-modal': 'true' });
    const alertdialog = appendElement('div', { role: 'alertdialog', 'aria-modal': 'true' });

    for (const target of [input, textarea, select, editable, combobox, dialog, alertdialog]) {
      const event = dispatchKey('k', { metaKey: true, target });
      expect(event.defaultPrevented).toBe(true);
      expect(useCommandPaletteStore.getState().isOpen).toBe(true);
      dispatchKey('k', { metaKey: true, target });
      expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    }

    act(() => {
      useLayoutStore.setState({ navSheetOpen: true });
    });
    const overSheet = dispatchKey('k', { ctrlKey: true });
    expect(overSheet.defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);

    input.remove();
    textarea.remove();
    select.remove();
    editable.remove();
    combobox.remove();
    dialog.remove();
    alertdialog.remove();
  });

  it('leaves the key un-prevented on a phone layout where no palette is drawn, unless the palette is already open', () => {
    renderShell({ platform: 'mac' });
    act(() => {
      useLayoutStore.setState({ deviceLayout: 'mobile' });
    });

    const first = dispatchKey('k', { metaKey: true });
    expect(first.defaultPrevented).toBe(false);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);

    act(() => {
      useCommandPaletteStore.setState({ isOpen: true });
    });
    const close = dispatchKey('k', { metaKey: true });
    expect(close.defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it('shows the palette on a phone layout in Electron', () => {
    renderShell({ runtime: 'electron', platform: 'mac' });
    act(() => {
      useLayoutStore.setState({ deviceLayout: 'mobile' });
    });
    const event = dispatchKey('k', { metaKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it('ignores plain keys, Alt/Shift alone, repeats, composition, Process/Unidentified and already-prevented events', () => {
    renderShell();
    const events = [
      dispatchKey('k'),
      dispatchKey('k', { altKey: true }),
      dispatchKey('k', { shiftKey: true }),
      dispatchKey('k', { metaKey: true, repeat: true }),
      dispatchKey('k', { metaKey: true, isComposing: true }),
      dispatchKey('k', { metaKey: true, keyCode: 229 }),
      dispatchKey('Process', { metaKey: true }),
      dispatchKey('Unidentified', { metaKey: true }),
    ];
    expect(events.every((event) => !event.defaultPrevented)).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);

    const prevented = dispatchKey('k', {
      metaKey: true,
      beforeDispatch: (event) => event.preventDefault(),
    });
    expect(prevented.defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it('leaves event propagation alone', () => {
    const windowListener = vi.fn<(event: KeyboardEvent) => void>();
    window.addEventListener('keydown', windowListener);
    try {
      renderShell();
      dispatchKey('k', { metaKey: true });
      expect(windowListener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', windowListener);
    }
  });

  it('keeps the palette toggle available on the reader route, where the reader owns ? and /', () => {
    const { navigate } = renderShell({ platform: 'mac', pathname: '/reader/ch-1' });
    expect(dispatchKey('?').defaultPrevented).toBe(false);
    expect(dispatchKey('/').defaultPrevented).toBe(false);
    expect(dispatchKey('g').defaultPrevented).toBe(false);
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    const palette = dispatchKey('k', { metaKey: true });
    expect(palette.defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });
});

describe('shell hotkeys: / search', () => {
  it('navigates to search from another route and prevents default', () => {
    const { navigate } = renderShell({ pathname: '/library' });
    const event = dispatchKey('/');
    expect(event.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/search');
  });

  it('focuses the search field when already on /search, navigating only when the field is missing', () => {
    const { navigate, setPathname } = renderShell({ pathname: '/library' });

    const input = appendElement('input', { 'data-testid': 'search-input' });
    setPathname('/search');
    const focused = dispatchKey('/');
    expect(focused.defaultPrevented).toBe(true);
    expect(input).toHaveFocus();
    expect(navigate).not.toHaveBeenCalled();

    input.remove();
    const fallback = dispatchKey('/');
    expect(fallback.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/search');
  });

  it('accepts the Shift+/ symbolic key reported as / while ignoring Meta, Ctrl and Alt', () => {
    const { navigate } = renderShell();
    const shifted = dispatchKey('/', { shiftKey: true });
    expect(shifted.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/search');

    navigate.mockClear();
    for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      const event = dispatchKey('/', modifiers);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(navigate).not.toHaveBeenCalled();
  });

  it('ignores editable targets, overlays and modals without preventing default', () => {
    const { navigate } = renderShell();
    const targets = [
      appendElement('input'),
      appendElement('textarea'),
      appendElement('select'),
      appendElement('div', { contenteditable: 'true' }),
      appendElement('div', { role: 'combobox' }),
      appendElement('div', { role: 'textbox' }),
    ];
    for (const target of targets) {
      const event = dispatchKey('/', { target });
      expect(event.defaultPrevented).toBe(false);
    }
    targets.forEach((target) => target.remove());

    const dialog = appendElement('div', { role: 'dialog', 'aria-modal': 'true' });
    expect(dispatchKey('/').defaultPrevented).toBe(false);
    dialog.setAttribute('role', 'alertdialog');
    expect(dispatchKey('/').defaultPrevented).toBe(false);
    dialog.remove();

    act(() => {
      useCommandPaletteStore.setState({ isOpen: true });
    });
    expect(dispatchKey('/').defaultPrevented).toBe(false);
    act(() => {
      useCommandPaletteStore.setState({ isOpen: false });
    });

    act(() => {
      useLayoutStore.setState({ navSheetOpen: true });
    });
    expect(dispatchKey('/').defaultPrevented).toBe(false);

    expect(navigate).not.toHaveBeenCalled();
  });

  it('ignores repeats, composition, defaultPrevented and non-character events', () => {
    const { navigate } = renderShell();
    expect(dispatchKey('/', { repeat: true }).defaultPrevented).toBe(false);
    expect(dispatchKey('/', { isComposing: true }).defaultPrevented).toBe(false);
    expect(dispatchKey('/', { keyCode: 229 }).defaultPrevented).toBe(false);
    for (const key of ['Process', 'Unidentified']) {
      expect(dispatchKey(key).defaultPrevented).toBe(false);
    }
    const alreadyPrevented = dispatchKey('/', {
      beforeDispatch: (event) => event.preventDefault(),
    });
    expect(alreadyPrevented.defaultPrevented).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('stays off the reader routes', () => {
    for (const pathname of ['/reader', '/reader/ch-1']) {
      const { navigate, unmount } = renderShell({ pathname });
      expect(dispatchKey('/').defaultPrevented).toBe(false);
      expect(navigate).not.toHaveBeenCalled();
      unmount();
      HotkeyManager.resetInstance();
    }
  });
});

describe('shell hotkeys: ? shortcut help', () => {
  it('opens the shortcuts help dialog and prevents default', () => {
    renderShell();
    const event = dispatchKey('?');
    expect(event.defaultPrevented).toBe(true);
    expect(useShortcutsHelpStore.getState().isOpen).toBe(true);
  });

  it('accepts ? with or without the Shift modifier flag', () => {
    renderShell();
    expect(dispatchKey('?', { shiftKey: true }).defaultPrevented).toBe(true);
    act(() => {
      useShortcutsHelpStore.setState({ isOpen: false });
    });
    expect(dispatchKey('?').defaultPrevented).toBe(true);
    expect(useShortcutsHelpStore.getState().isOpen).toBe(true);
  });

  it('ignores editable targets, overlays, modals, modifiers, repeats and composition', () => {
    renderShell();
    const targets = [
      appendElement('input'),
      appendElement('textarea'),
      appendElement('select'),
      appendElement('div', { contenteditable: 'true' }),
      appendElement('div', { role: 'combobox' }),
      appendElement('div', { role: 'textbox' }),
    ];
    for (const target of targets) {
      expect(dispatchKey('?', { target }).defaultPrevented).toBe(false);
    }
    targets.forEach((target) => target.remove());

    for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      expect(dispatchKey('?', modifiers).defaultPrevented).toBe(false);
    }
    for (const options of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }] as const) {
      expect(dispatchKey('?', options).defaultPrevented).toBe(false);
    }
    for (const key of ['Process', 'Unidentified']) {
      expect(dispatchKey(key).defaultPrevented).toBe(false);
    }
    const alreadyPrevented = dispatchKey('?', {
      beforeDispatch: (event) => event.preventDefault(),
    });
    expect(alreadyPrevented.defaultPrevented).toBe(true);
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);

    const dialog = appendElement('div', { role: 'dialog', 'aria-modal': 'true' });
    expect(dispatchKey('?').defaultPrevented).toBe(false);
    dialog.setAttribute('role', 'alertdialog');
    expect(dispatchKey('?').defaultPrevented).toBe(false);
    dialog.remove();

    act(() => {
      useCommandPaletteStore.setState({ isOpen: true });
    });
    expect(dispatchKey('?').defaultPrevented).toBe(false);
    act(() => {
      useCommandPaletteStore.setState({ isOpen: false });
    });

    act(() => {
      useLayoutStore.setState({ navSheetOpen: true });
    });
    expect(dispatchKey('?').defaultPrevented).toBe(false);
    act(() => {
      useLayoutStore.setState({ navSheetOpen: false });
    });

    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
  });

  it('leaves ? to the reader plugin on reader routes', () => {
    for (const pathname of ['/reader', '/reader/ch-1']) {
      const { unmount } = renderShell({ pathname });
      expect(dispatchKey('?').defaultPrevented).toBe(false);
      expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
      unmount();
      HotkeyManager.resetInstance();
    }
  });
});

describe('shell hotkeys: G then L/D/S sequences', () => {
  it('navigates on G then L/D/S within the timeout and never prevents G itself', () => {
    const { navigate } = renderShell({ pathname: '/library' });

    for (const [second, route] of [
      ['l', '/library'],
      ['d', '/discover'],
      ['s', '/settings'],
    ] as const) {
      const prefix = dispatchKey('g');
      expect(prefix.defaultPrevented).toBe(false);
      const event = dispatchKey(second);
      expect(event.defaultPrevented).toBe(true);
      expect(navigate).toHaveBeenLastCalledWith(route);
      expect(navigate).toHaveBeenCalledTimes(1);
      navigate.mockClear();
    }
  });

  it('honours the 1000ms timeout boundary, resets after it, and allows repeated sequences', () => {
    const { navigate } = renderShell();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000);

    dispatchKey('g');
    vi.setSystemTime(1_000 + SHELL_GO_SEQUENCE_TIMEOUT_MS);
    expect(dispatchKey('l').defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/library');
    navigate.mockClear();

    dispatchKey('g');
    vi.setSystemTime(1_000 + SHELL_GO_SEQUENCE_TIMEOUT_MS + SHELL_GO_SEQUENCE_TIMEOUT_MS + 1);
    const late = dispatchKey('l');
    expect(late.defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    dispatchKey('g');
    expect(dispatchKey('l').defaultPrevented).toBe(true);
    dispatchKey('g');
    expect(dispatchKey('d').defaultPrevented).toBe(true);
    expect(navigate.mock.calls).toEqual([['/library'], ['/discover']]);
  });

  it('resets on a wrong key and on modified keys', () => {
    const { navigate } = renderShell();

    dispatchKey('g');
    const wrong = dispatchKey('x');
    expect(wrong.defaultPrevented).toBe(false);
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    dispatchKey('g');
    const modified = dispatchKey('l', { metaKey: true });
    expect(modified.defaultPrevented).toBe(false);
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('shares the G prefix without double navigation and re-arms on G then G', () => {
    const { navigate } = renderShell();

    dispatchKey('g');
    dispatchKey('l');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/library');

    navigate.mockClear();
    dispatchKey('g');
    dispatchKey('g');
    dispatchKey('d');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/discover');
  });

  it('keeps CapsLock and Shift letter variants from the pre-migration handler', () => {
    const { navigate } = renderShell();

    dispatchKey('G');
    dispatchKey('L');
    expect(navigate).toHaveBeenLastCalledWith('/library');

    dispatchKey('G', { shiftKey: true });
    dispatchKey('L', { shiftKey: true });
    expect(navigate).toHaveBeenLastCalledWith('/library');

    dispatchKey('g');
    dispatchKey('D', { shiftKey: true });
    expect(navigate).toHaveBeenLastCalledWith('/discover');

    dispatchKey('g', { shiftKey: true });
    dispatchKey('s');
    expect(navigate).toHaveBeenLastCalledWith('/settings');
    expect(navigate).toHaveBeenCalledTimes(4);
  });

  it('never arms in blocked contexts and resets when the second key is blocked', () => {
    const { navigate } = renderShell();
    const input = appendElement('input');

    dispatchKey('g', { target: input });
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    dispatchKey('g');
    expect(dispatchKey('l', { target: input }).defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    act(() => {
      useCommandPaletteStore.setState({ isOpen: true });
    });
    dispatchKey('g');
    act(() => {
      useCommandPaletteStore.setState({ isOpen: false });
    });
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    dispatchKey('g');
    act(() => {
      useCommandPaletteStore.setState({ isOpen: true });
    });
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    act(() => {
      useCommandPaletteStore.setState({ isOpen: false });
    });
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    act(() => {
      useLayoutStore.setState({ navSheetOpen: true });
    });
    dispatchKey('g');
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    act(() => {
      useLayoutStore.setState({ navSheetOpen: false });
    });
    expect(dispatchKey('l').defaultPrevented).toBe(false);

    const dialog = appendElement('div', { role: 'dialog', 'aria-modal': 'true' });
    dispatchKey('g');
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    dialog.setAttribute('role', 'alertdialog');
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    dialog.remove();
    expect(dispatchKey('l').defaultPrevented).toBe(false);

    input.remove();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('stays off the reader routes and resets sequence state on navigation', () => {
    const { navigate, setPathname } = renderShell({ pathname: '/library' });

    dispatchKey('g');
    setPathname('/reader/ch-1');
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(dispatchKey('?').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    setPathname('/library');
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    dispatchKey('g');
    expect(dispatchKey('l').defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/library');
  });

  it('leaves event propagation alone for both steps', () => {
    const windowListener = vi.fn<(event: KeyboardEvent) => void>();
    window.addEventListener('keydown', windowListener);
    try {
      renderShell();
      dispatchKey('g');
      dispatchKey('l');
      expect(windowListener).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener('keydown', windowListener);
    }
  });
});

describe('shell hotkeys: WCAG 2.1.4 character-key suspension', () => {
  it('suspends /, ?, G sequences and bare letters while Mod+K, Mod+B, Escape and field typing still work', async () => {
    const user = userEvent.setup();
    const { navigate } = renderShell({
      platform: 'mac',
      pathname: '/library',
      suspendCharacterKeys: true,
    });

    for (const event of [
      dispatchKey('/'),
      dispatchKey('?', { shiftKey: true }),
      dispatchKey('g'),
      dispatchKey('l'),
      dispatchKey('d'),
      dispatchKey('s'),
      dispatchKey('G'),
      dispatchKey('L'),
      dispatchKey('g', { shiftKey: true }),
      dispatchKey('s', { shiftKey: true }),
    ]) {
      expect(event.defaultPrevented).toBe(false);
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);

    // Modified shell chords stay active.
    expect(dispatchKey('k', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    expect(dispatchKey('Escape').defaultPrevented).toBe(false);
    expect(dispatchKey('k', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);

    expect(dispatchKey('b', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(false);
    expect(dispatchKey('b', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);

    // Field typing is not intercepted or prevented.
    const input = appendElement('input');
    input.focus();
    await user.keyboard('/?gl');
    expect(input).toHaveValue('/?gl');
    expect(navigate).not.toHaveBeenCalled();
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it('restores shortcuts when toggled off live and suspends them again when toggled back on', () => {
    const { navigate, setSuspendCharacterKeys } = renderShell({
      platform: 'mac',
      pathname: '/library',
      suspendCharacterKeys: true,
    });

    expect(dispatchKey('/').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    setSuspendCharacterKeys(false);
    expect(dispatchKey('/').defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenLastCalledWith('/search');
    navigate.mockClear();
    expect(dispatchKey('?').defaultPrevented).toBe(true);
    expect(useShortcutsHelpStore.getState().isOpen).toBe(true);
    act(() => {
      useShortcutsHelpStore.setState({ isOpen: false });
    });

    setSuspendCharacterKeys(true);
    expect(dispatchKey('/').defaultPrevented).toBe(false);
    expect(dispatchKey('?').defaultPrevented).toBe(false);
    dispatchKey('g');
    expect(dispatchKey('l').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);

    expect(dispatchKey('k', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });
});
