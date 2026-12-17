// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act, type ReactNode } from 'react';
import { getDefaultReaderSettings, type KeyboardShortcut } from '@app/shared';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type {
  ReaderEngineSettings,
  ReaderNavigationAction,
  ReaderSessionInput,
} from '../core/types.js';
import { HotkeyManager, HotkeysProvider } from './hotkeys/index.js';
import { useReaderKeyboard } from './use-reader-listeners.js';

type ProviderPlatform = 'mac' | 'windows' | 'linux';

interface HarnessOptions {
  readonly actions: ReaderNavigationAction[];
  readonly disabled?: boolean | undefined;
  readonly settings?: ReaderEngineSettings | undefined;
  readonly onClose?: (() => void) | undefined;
  readonly onToggleChrome?: (() => void) | undefined;
  readonly onToggleFullscreen?: (() => void) | undefined;
  readonly onPreviousChapter?: (() => void) | undefined;
  readonly onNextChapter?: (() => void) | undefined;
  readonly onShowShortcuts?: (() => void) | undefined;
  readonly providerPlatform?: ProviderPlatform | undefined;
  readonly suspendCharacterKeys?: boolean | undefined;
  readonly sessionInput?: ReaderSessionInput | null | undefined;
}

const defaultEngineSettings = toReaderEngineSettings(getDefaultReaderSettings());

function settingsWith(overrides: Partial<ReaderEngineSettings> = {}): ReaderEngineSettings {
  return { ...defaultEngineSettings, ...overrides };
}

function shortcuts(bindings: readonly KeyboardShortcut[]): ReaderEngineSettings {
  return settingsWith({ keyboardShortcuts: bindings });
}

function makeSessionInput(
  settings: ReaderEngineSettings = defaultEngineSettings,
  pageCount = 3,
): ReaderSessionInput {
  return {
    chapter: {
      id: 'chapter-1' as ReaderSessionInput['chapter']['id'],
      mangaId: 'manga-1' as ReaderSessionInput['chapter']['mangaId'],
      title: 'Chapter 1',
      pages: [],
      pageCount,
    },
    viewport: { width: 800, height: 600, orientation: 'portrait' },
    settings,
  };
}

function Harness({
  actions,
  disabled = false,
  settings = defaultEngineSettings,
  onClose,
  onToggleChrome,
  onToggleFullscreen,
  onPreviousChapter,
  onNextChapter,
  onShowShortcuts,
  sessionInput,
}: Omit<HarnessOptions, 'providerPlatform'>) {
  useReaderKeyboard({
    sessionInput: sessionInput === undefined ? makeSessionInput(settings) : sessionInput,
    navigate: (action) => actions.push(action),
    reducedMotion: true,
    scrollHandleRef: { current: null },
    verticalTargetRef: { current: 0 },
    verticalTargetPendingRef: { current: false },
    disabled,
    onClose,
    onToggleChrome,
    onToggleFullscreen,
    onPreviousChapter,
    onNextChapter,
    onShowShortcuts,
  });
  return null;
}

const mounted: { root: Root; container: HTMLElement }[] = [];

function mount(options: HarnessOptions): {
  actions: ReaderNavigationAction[];
  rerender: (next: Partial<HarnessOptions>) => void;
} {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const actions = options.actions;
  let current = options;

  const render = (next: HarnessOptions): void => {
    const element = <Harness {...next} />;
    const wrapped: ReactNode =
      next.providerPlatform === undefined && next.suspendCharacterKeys === undefined ? (
        element
      ) : (
        <HotkeysProvider
          defaultOptions={
            next.providerPlatform === undefined ? {} : { platform: next.providerPlatform }
          }
          {...(next.suspendCharacterKeys !== undefined
            ? { suspendCharacterKeys: next.suspendCharacterKeys }
            : {})}
        >
          {element}
        </HotkeysProvider>
      );
    act(() => root.render(wrapped));
  };

  render(current);
  mounted.push({ root, container });
  return {
    actions,
    rerender: (next) => {
      current = { ...current, ...next };
      render(current);
    },
  };
}

function press(
  key: string,
  target: EventTarget = document.body,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function pressWithKeyCode(
  key: string,
  keyCode: number,
  target: EventTarget = document.body,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  Object.defineProperty(event, 'keyCode', { value: keyCode });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function createElementFromMarkup(markup: string): Element {
  const holder = document.createElement('div');
  holder.innerHTML = markup;
  const element = holder.firstElementChild;
  if (element === null) throw new Error(`Could not parse ${markup}`);
  document.body.append(holder);
  return element;
}

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
  document.body.innerHTML = '';
  HotkeyManager.resetInstance();
});

describe('reader hotkeys through TanStack', () => {
  it('Given default bindings, When navigation keys are pressed, Then each resolves to its action', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions });

    press('ArrowRight');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });
    press('ArrowLeft');
    expect(actions.at(-1)).toEqual({ type: 'prevPage' });
    press('ArrowDown');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });
    press('PageDown');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });
    press('ArrowUp');
    expect(actions.at(-1)).toEqual({ type: 'prevPage' });
    press('PageUp');
    expect(actions.at(-1)).toEqual({ type: 'prevPage' });
    press(' ');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });
    press('Home');
    expect(actions.at(-1)).toEqual({ type: 'firstPage' });
    press('End');
    expect(actions.at(-1)).toEqual({ type: 'lastPage' });
    expect(actions).toHaveLength(9);
  });

  it('Given default bindings, When chapter, chrome or fullscreen keys are pressed, Then their callbacks fire instead of paging', () => {
    const actions: ReaderNavigationAction[] = [];
    const onNextChapter = vi.fn<() => void>();
    const onPreviousChapter = vi.fn<() => void>();
    const onToggleChrome = vi.fn<() => void>();
    const onToggleFullscreen = vi.fn<() => void>();
    mount({
      actions,
      onNextChapter,
      onPreviousChapter,
      onToggleChrome,
      onToggleFullscreen,
    });

    const nextChapter = press('ArrowRight', document.body, { shiftKey: true });
    const prevChapter = press('ArrowLeft', document.body, { shiftKey: true });
    const chrome = press('h');
    const fullscreen = press('f');

    expect(onNextChapter).toHaveBeenCalledTimes(1);
    expect(onPreviousChapter).toHaveBeenCalledTimes(1);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    expect(actions).toEqual([]);
    for (const event of [nextChapter, prevChapter, chrome, fullscreen]) {
      expect(event.defaultPrevented).toBe(true);
    }
  });

  const directionCases = [
    { readingMode: 'ltr', navigationDirection: 'default', next: 'ArrowRight', prev: 'ArrowLeft' },
    { readingMode: 'ltr', navigationDirection: 'inverted', next: 'ArrowLeft', prev: 'ArrowRight' },
    { readingMode: 'rtl', navigationDirection: 'default', next: 'ArrowLeft', prev: 'ArrowRight' },
    { readingMode: 'rtl', navigationDirection: 'inverted', next: 'ArrowRight', prev: 'ArrowLeft' },
  ] as const;

  it.each(directionCases)(
    'Given $readingMode/$navigationDirection, When arrows are pressed, Then they follow the tap zones',
    ({ readingMode, navigationDirection, next, prev }) => {
      const actions: ReaderNavigationAction[] = [];
      mount({ actions, settings: settingsWith({ readingMode, navigationDirection }) });
      press(next);
      press(prev);
      expect(actions).toEqual([{ type: 'nextPage' }, { type: 'prevPage' }]);
    },
  );

  it('Given a saved binding on a built-in key, When pressed, Then the saved action wins and defaults are replaced', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    mount({
      actions,
      settings: shortcuts([{ action: 'prevPage', key: 'ArrowRight' }]),
      onToggleChrome,
    });

    press('ArrowRight');
    expect(actions).toEqual([{ type: 'prevPage' }]);

    // No saved defaults remain: h is no longer toggleChrome.
    press('h');
    expect(onToggleChrome).not.toHaveBeenCalled();

    // Shift is not part of the old built-in gate: the Shift fallback remains.
    press('ArrowRight', document.body, { shiftKey: true });
    expect(actions).toEqual([{ type: 'prevPage' }, { type: 'nextPage' }]);
  });

  it('Given a custom binding, When a modifier matches or misses, Then only the exact modifier set fires', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    mount({
      actions,
      onToggleChrome,
      settings: shortcuts([{ action: 'toggleChrome', key: 'h', modifiers: ['Shift'] }]),
    });

    const plain = press('h');
    const shifted = press('H', document.body, { shiftKey: true });
    const extra = press('h', document.body, { shiftKey: true, ctrlKey: true });

    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(plain.defaultPrevented).toBe(false);
    expect(shifted.defaultPrevented).toBe(true);
    expect(extra.defaultPrevented).toBe(false);
    expect(actions).toEqual([]);
  });

  it('Given default bindings, When a built-in arrow has Control, Meta or Alt, Then the built-in gate ignores it', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions });

    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const event = press('ArrowRight', document.body, init);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(actions).toEqual([]);
  });

  it('Given custom RTL/inverted settings, When runtime settings change, Then the keymap re-registers and the old custom binding stops firing', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    const mountedReader = mount({ actions, onToggleChrome });

    press('ArrowRight');
    expect(actions).toEqual([{ type: 'nextPage' }]);

    mountedReader.rerender({
      settings: settingsWith({ readingMode: 'rtl' }),
      onToggleChrome: undefined,
    });
    press('ArrowRight');
    expect(actions).toEqual([{ type: 'nextPage' }, { type: 'prevPage' }]);
    press('ArrowLeft');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });

    mountedReader.rerender({
      settings: shortcuts([{ action: 'nextPage', key: 'n' }]),
      onToggleChrome,
    });
    press('n');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });
    press('h');
    expect(onToggleChrome).not.toHaveBeenCalled();

    mountedReader.rerender({
      settings: shortcuts([{ action: 'toggleChrome', key: 'm' }]),
    });
    press('n');
    expect(actions).toHaveLength(4);
    press('m');
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
  });

  it('Given changed callbacks, When a binding fires after a rerender, Then the latest callback runs', () => {
    const actions: ReaderNavigationAction[] = [];
    const first = vi.fn<() => void>();
    const second = vi.fn<() => void>();
    const mountedReader = mount({ actions, onToggleChrome: first });
    press('h');
    expect(first).toHaveBeenCalledTimes(1);
    mountedReader.rerender({ onToggleChrome: second });
    press('h');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('Given custom ? binding without help and primary-modifier ? binding with help, Then the right handler wins', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    const mountedReader = mount({
      actions,
      onToggleChrome,
      settings: shortcuts([
        { action: 'toggleChrome', key: '?' },
        { action: 'prevPage', key: '?', modifiers: ['Control'] },
      ]),
    });

    press('?', document.body, { shiftKey: true });
    expect(onToggleChrome).toHaveBeenCalledTimes(1);

    mountedReader.rerender({ onShowShortcuts });
    press('?', document.body, { shiftKey: true });
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);

    press('?', document.body, { ctrlKey: true });
    expect(actions.at(-1)).toEqual({ type: 'prevPage' });
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
  });
});

describe('reader hotkeys layout and key edge cases', () => {
  it('Given macOS Option+F, When the event reports ƒ on KeyF, Then an Alt+F binding fires', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleFullscreen = vi.fn<() => void>();
    mount({
      actions,
      providerPlatform: 'mac',
      onToggleFullscreen,
      settings: shortcuts([{ action: 'toggleFullscreen', key: 'f', modifiers: ['Alt'] }]),
    });

    const withKeyCode = pressWithKeyCode('ƒ', 70, document.body, {
      code: 'KeyF',
      altKey: true,
    });
    const withoutKeyCode = press('ƒ', document.body, { code: 'KeyF', altKey: true });

    expect(onToggleFullscreen).toHaveBeenCalledTimes(2);
    expect(withKeyCode.defaultPrevented).toBe(true);
    expect(withoutKeyCode.defaultPrevented).toBe(true);
  });

  it('Given a non-Latin layout, When KeyJ types Cyrillic о, Then the J binding matches by position and other keys do not', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions, settings: shortcuts([{ action: 'nextPage', key: 'j' }]) });

    const matched = press('о', document.body, { code: 'KeyJ' });
    const unmatched = press('л', document.body, { code: 'KeyK' });

    expect(actions).toEqual([{ type: 'nextPage' }]);
    expect(matched.defaultPrevented).toBe(true);
    expect(unmatched.defaultPrevented).toBe(false);
  });

  it('Given macOS Option+E dead key, When the key is Dead on KeyE, Then an Alt+E binding fires', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    mount({
      actions,
      providerPlatform: 'mac',
      onToggleChrome,
      settings: shortcuts([{ action: 'toggleChrome', key: 'e', modifiers: ['Alt'] }]),
    });

    const event = pressWithKeyCode('Dead', 69, document.body, {
      code: 'KeyE',
      altKey: true,
    });

    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Given dead keys, Then conventional positions stand in for the bound base key while unsupported numpad positions do not', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    const onToggleFullscreen = vi.fn<() => void>();
    mount({
      actions,
      onToggleChrome,
      onToggleFullscreen,
      settings: shortcuts([
        { action: 'toggleChrome', key: "'" },
        { action: 'toggleFullscreen', key: '2' },
      ]),
    });

    press('Dead', document.body, { code: 'Quote' });
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    // TanStack's digit-row position fallback applies to a dead key on a digit.
    press('Dead', document.body, { code: 'Digit2' });
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    // Numpad positions are excluded from the dead-key position fallback.
    press('Dead', document.body, { code: 'Numpad2' });
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    expect(actions).toEqual([]);
  });

  it('Given shifted symbols and Space, Then exact modifier matching is preserved', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    const onToggleFullscreen = vi.fn<() => void>();
    mount({
      actions,
      onToggleChrome,
      onToggleFullscreen,
      settings: shortcuts([
        { action: 'toggleChrome', key: '?', modifiers: ['Shift'] },
        { action: 'toggleFullscreen', key: ' ', modifiers: ['Shift'] },
      ]),
    });

    const wrongShift = press('?');
    const rightShift = press('?', document.body, { shiftKey: true });
    const plainSpace = press(' ');
    const shiftedSpace = press(' ', document.body, { shiftKey: true });

    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    expect(rightShift.defaultPrevented).toBe(true);
    expect(wrongShift.defaultPrevented).toBe(false);
    // Custom Shift+Space wins; plain Space falls to the built-in nextPage.
    expect(shiftedSpace.defaultPrevented).toBe(true);
    expect(plainSpace.defaultPrevented).toBe(true);
    expect(actions).toEqual([{ type: 'nextPage' }]);
  });

  it('Given a held arrow, When repeat keydowns arrive, Then every repeat still turns the page', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions });

    press('ArrowRight');
    const repeated = press('ArrowRight', document.body, { repeat: true });
    press('ArrowRight', document.body, { repeat: true });

    expect(actions).toEqual([{ type: 'nextPage' }, { type: 'nextPage' }, { type: 'nextPage' }]);
    expect(repeated.defaultPrevented).toBe(true);
  });

  it('Given no outer HotkeysProvider, When a navigation key is pressed, Then the seam still registers and navigates', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions });
    press('ArrowRight');
    expect(actions).toEqual([{ type: 'nextPage' }]);
  });

  it('Given an outer macOS HotkeysProvider, When a navigation key is pressed, Then it still navigates with the provider platform', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions, providerPlatform: 'mac' });
    press('ArrowRight');
    expect(actions).toEqual([{ type: 'nextPage' }]);
  });
});

describe('reader keyboard guards', () => {
  it('Given a form field, contenteditable, combobox or slider, When a navigation key is pressed, Then the reader stays put', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions });

    for (const markup of [
      '<input value="" />',
      '<textarea></textarea>',
      '<select></select>',
      '<div contenteditable="true"></div>',
      '<div role="combobox"></div>',
      '<div role="slider" aria-valuenow="1"></div>',
    ]) {
      const target = createElementFromMarkup(markup);
      const event = press('ArrowRight', target);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(actions).toEqual([]);
  });

  it('Given a focused button, link or role button, When arrows and Space are pressed, Then arrows page and Space belongs to the control', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions });

    for (const markup of [
      '<button type="button">Go</button>',
      '<a href="#x">Go</a>',
      '<div role="button">Go</div>',
    ]) {
      const target = createElementFromMarkup(markup);
      press('ArrowRight', target);
      const space = press(' ', target);
      expect(space.defaultPrevented).toBe(false);
    }
    expect(actions).toEqual([{ type: 'nextPage' }, { type: 'nextPage' }, { type: 'nextPage' }]);
  });

  it('Given a saved Shift+/ binding, When help is active, Then ? help wins over the binding', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    const mountedReader = mount({
      actions,
      onToggleChrome,
      settings: shortcuts([{ action: 'toggleChrome', key: '/', modifiers: ['Shift'] }]),
    });

    press('?', document.body, { shiftKey: true });
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(actions).toEqual([]);

    mountedReader.rerender({ onShowShortcuts });
    const event = press('?', document.body, { shiftKey: true });
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Given a modal dialog or alertdialog, When keys are pressed anywhere, Then the reader blocks navigation, Escape and ?', () => {
    const actions: ReaderNavigationAction[] = [];
    const onClose = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    const mountedReader = mount({ actions, onClose, onShowShortcuts });

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);

    const arrowWithDialog = press('ArrowRight');
    const escapeWithDialog = press('Escape');
    const helpWithDialog = press('?', document.body, { shiftKey: true });
    expect(actions).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onShowShortcuts).not.toHaveBeenCalled();
    expect(arrowWithDialog.defaultPrevented).toBe(false);
    expect(escapeWithDialog.defaultPrevented).toBe(false);
    expect(helpWithDialog.defaultPrevented).toBe(false);

    dialog.remove();
    const alertdialog = document.createElement('div');
    alertdialog.setAttribute('role', 'alertdialog');
    alertdialog.setAttribute('aria-modal', 'true');
    document.body.append(alertdialog);

    press('ArrowRight', alertdialog);
    press('Escape', alertdialog);
    press('?', alertdialog, { shiftKey: true });
    expect(actions).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onShowShortcuts).not.toHaveBeenCalled();

    alertdialog.remove();
    mountedReader.rerender({ onClose, onShowShortcuts });
    press('ArrowRight');
    expect(actions).toEqual([{ type: 'nextPage' }]);
  });

  it('Given IME composition shapes, When keys are pressed, Then navigation, Escape and ? are ignored', () => {
    const actions: ReaderNavigationAction[] = [];
    const onClose = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    mount({ actions, onClose, onShowShortcuts });

    for (const event of [
      press('ArrowRight', document.body, { isComposing: true }),
      press('Escape', document.body, { isComposing: true }),
      press('?', document.body, { isComposing: true, shiftKey: true }),
      press('Process'),
      press('Unidentified'),
      pressWithKeyCode('ArrowRight', 229),
      pressWithKeyCode('Escape', 229),
      pressWithKeyCode('?', 229, document.body, { shiftKey: true }),
    ]) {
      expect(event.defaultPrevented).toBe(false);
    }
    expect(actions).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onShowShortcuts).not.toHaveBeenCalled();
  });

  it('Given an already-defaultPrevented event, When keys are pressed, Then the reader leaves them alone', () => {
    const actions: ReaderNavigationAction[] = [];
    const onClose = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    mount({ actions, onClose, onShowShortcuts });

    for (const key of ['ArrowRight', 'Escape', '?']) {
      const event = new KeyboardEvent('keydown', {
        key,
        shiftKey: key === '?',
        bubbles: true,
        cancelable: true,
      });
      event.preventDefault();
      act(() => {
        document.body.dispatchEvent(event);
      });
    }

    expect(actions).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onShowShortcuts).not.toHaveBeenCalled();
  });

  it('Given a disabled session, When keys are pressed, Then actions, Escape and ? are ignored', () => {
    const actions: ReaderNavigationAction[] = [];
    const onClose = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    const onToggleChrome = vi.fn<() => void>();
    mount({ actions, disabled: true, onClose, onShowShortcuts, onToggleChrome });

    press('ArrowRight');
    press('Escape');
    press('?', document.body, { shiftKey: true });
    press('h');

    expect(actions).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onShowShortcuts).not.toHaveBeenCalled();
    expect(onToggleChrome).not.toHaveBeenCalled();
  });

  it('Given Escape with a close action, When pressed on a non-modal field, Then the reader still closes and the field keeps arrows', () => {
    const actions: ReaderNavigationAction[] = [];
    const onClose = vi.fn<() => void>();
    mount({ actions, onClose });
    const field = createElementFromMarkup('<input value="" />');

    const arrow = press('ArrowRight', field);
    const escape = press('Escape', field);

    expect(actions).toEqual([]);
    expect(arrow.defaultPrevented).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(escape.defaultPrevented).toBe(true);
  });

  it('Given a saved Escape binding next to the close listener, When Escape is pressed, Then only close runs', () => {
    const actions: ReaderNavigationAction[] = [];
    const onClose = vi.fn<() => void>();
    const onToggleChrome = vi.fn<() => void>();
    mount({
      actions,
      onClose,
      onToggleChrome,
      settings: shortcuts([{ action: 'toggleChrome', key: 'Escape' }]),
    });

    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onToggleChrome).not.toHaveBeenCalled();
    expect(actions).toEqual([]);
  });

  it('Given ? help, When pressed with modifiers or in a field, Then it checks the same guards as before', () => {
    const actions: ReaderNavigationAction[] = [];
    const onShowShortcuts = vi.fn<() => void>();
    mount({ actions, onShowShortcuts });
    const field = createElementFromMarkup('<input value="" />');

    press('?', field, { shiftKey: true });
    press('?', document.body, { shiftKey: true, ctrlKey: true });
    press('?', document.body, { shiftKey: true, metaKey: true });
    press('?', document.body, { shiftKey: true, altKey: true });
    expect(onShowShortcuts).not.toHaveBeenCalled();

    const opened = press('?', document.body, { shiftKey: true });
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
    expect(opened.defaultPrevented).toBe(true);
  });

  it('Given an unhandled key or a missing action callback, When pressed, Then the reader does not preventDefault', () => {
    const actions: ReaderNavigationAction[] = [];
    mount({ actions });

    const unhandled = press('a');
    const chromeWithNoCallback = press('h');

    expect(unhandled.defaultPrevented).toBe(false);
    expect(chromeWithNoCallback.defaultPrevented).toBe(false);
    expect(actions).toEqual([]);
  });

  it('Given no reader session, When Escape or ? is pressed, Then close and help still work while navigation does nothing', () => {
    const actions: ReaderNavigationAction[] = [];
    const onClose = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    mount({ actions, onClose, onShowShortcuts, sessionInput: null });

    press('ArrowRight');
    expect(actions).toEqual([]);
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    press('?', document.body, { shiftKey: true });
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
  });

  it('Given a clickable control, When ? or Escape is pressed, Then help and close still follow the old ordering', () => {
    const onClose = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    const actions: ReaderNavigationAction[] = [];
    mount({ actions, onClose, onShowShortcuts });
    const button = createElementFromMarkup('<button type="button">Go</button>');

    press('?', button, { shiftKey: true });
    press('Escape', button);

    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('reader hotkeys: WCAG 2.1.4 character-key suspension', () => {
  it('Given suspended default bindings, When keys are pressed, Then h/f/?/Space are suspended while arrows, paging keys, Shift+Arrow chapter and Escape work', () => {
    const actions: ReaderNavigationAction[] = [];
    const onClose = vi.fn<() => void>();
    const onToggleChrome = vi.fn<() => void>();
    const onToggleFullscreen = vi.fn<() => void>();
    const onNextChapter = vi.fn<() => void>();
    const onPreviousChapter = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    mount({
      actions,
      providerPlatform: 'linux',
      suspendCharacterKeys: true,
      onClose,
      onToggleChrome,
      onToggleFullscreen,
      onNextChapter,
      onPreviousChapter,
      onShowShortcuts,
    });

    for (const event of [
      press('h'),
      press('f'),
      press('?', document.body, { shiftKey: true }),
      press(' '),
    ]) {
      expect(event.defaultPrevented).toBe(false);
    }
    expect(onToggleChrome).not.toHaveBeenCalled();
    expect(onToggleFullscreen).not.toHaveBeenCalled();
    expect(onShowShortcuts).not.toHaveBeenCalled();
    expect(actions).toEqual([]);

    press('ArrowRight');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });
    press('ArrowLeft');
    expect(actions.at(-1)).toEqual({ type: 'prevPage' });
    press('ArrowDown');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });
    press('PageDown');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });
    press('ArrowUp');
    expect(actions.at(-1)).toEqual({ type: 'prevPage' });
    press('PageUp');
    expect(actions.at(-1)).toEqual({ type: 'prevPage' });
    press('Home');
    expect(actions.at(-1)).toEqual({ type: 'firstPage' });
    press('End');
    expect(actions.at(-1)).toEqual({ type: 'lastPage' });
    expect(actions).toHaveLength(8);

    const nextChapter = press('ArrowRight', document.body, { shiftKey: true });
    const prevChapter = press('ArrowLeft', document.body, { shiftKey: true });
    expect(onNextChapter).toHaveBeenCalledTimes(1);
    expect(onPreviousChapter).toHaveBeenCalledTimes(1);
    expect(nextChapter.defaultPrevented).toBe(true);
    expect(prevChapter.defaultPrevented).toBe(true);

    const escape = press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(escape.defaultPrevented).toBe(true);
    expect(actions).toHaveLength(8);
  });

  it('Given suspended custom bindings, Then letter and punctuation keys are suspended while modified chords still fire', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    const onToggleFullscreen = vi.fn<() => void>();
    mount({
      actions,
      providerPlatform: 'linux',
      suspendCharacterKeys: true,
      settings: shortcuts([
        { action: 'nextPage', key: 'j' },
        { action: 'prevPage', key: 'k' },
        { action: 'nextPage', key: 'l' },
        { action: 'prevPage', key: 'b' },
        { action: 'toggleChrome', key: '/' },
        { action: 'nextPage', key: 'k', modifiers: ['Shift'] },
        { action: 'toggleFullscreen', key: 'f', modifiers: ['Alt'] },
        { action: 'prevPage', key: '?', modifiers: ['Control'] },
      ]),
      onToggleChrome,
      onToggleFullscreen,
    });

    for (const event of [
      press('j'),
      press('k'),
      press('l'),
      press('b'),
      press('/'),
      press('K', document.body, { shiftKey: true }),
      press('h'),
    ]) {
      expect(event.defaultPrevented).toBe(false);
    }
    expect(actions).toEqual([]);
    expect(onToggleChrome).not.toHaveBeenCalled();

    const altF = press('f', document.body, { altKey: true });
    expect(altF.defaultPrevented).toBe(true);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);

    const ctrlQuestion = press('?', document.body, { ctrlKey: true });
    expect(ctrlQuestion.defaultPrevented).toBe(true);
    expect(actions).toEqual([{ type: 'prevPage' }]);
  });

  it('Given the setting changes while mounted, Then character shortcuts suspend and resume live', () => {
    const actions: ReaderNavigationAction[] = [];
    const onToggleChrome = vi.fn<() => void>();
    const onToggleFullscreen = vi.fn<() => void>();
    const onShowShortcuts = vi.fn<() => void>();
    const reader = mount({
      actions,
      providerPlatform: 'linux',
      suspendCharacterKeys: false,
      onToggleChrome,
      onToggleFullscreen,
      onShowShortcuts,
    });

    expect(press('h').defaultPrevented).toBe(true);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(press('f').defaultPrevented).toBe(true);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    const shown = press('?', document.body, { shiftKey: true });
    expect(shown.defaultPrevented).toBe(true);
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);

    reader.rerender({ suspendCharacterKeys: true });
    expect(press('h').defaultPrevented).toBe(false);
    expect(press('f').defaultPrevented).toBe(false);
    expect(press('?', document.body, { shiftKey: true }).defaultPrevented).toBe(false);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
    press('ArrowRight');
    expect(actions.at(-1)).toEqual({ type: 'nextPage' });

    reader.rerender({ suspendCharacterKeys: false });
    expect(press('h').defaultPrevented).toBe(true);
    expect(onToggleChrome).toHaveBeenCalledTimes(2);
    const restored = press('?', document.body, { shiftKey: true });
    expect(restored.defaultPrevented).toBe(true);
    expect(onShowShortcuts).toHaveBeenCalledTimes(2);
  });
});
