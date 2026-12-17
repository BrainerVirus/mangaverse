// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { getDefaultReaderSettings } from '@app/shared';
import type { KeyboardShortcut } from '@app/shared';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderNavigationAction, ReaderSessionInput } from '../core/types.js';
import { useReaderKeyboard } from './use-reader-listeners.js';

const sessionInput: ReaderSessionInput = {
  chapter: {
    id: 'chapter-1' as ReaderSessionInput['chapter']['id'],
    mangaId: 'manga-1' as ReaderSessionInput['chapter']['mangaId'],
    title: 'Chapter 1',
    pages: [],
    pageCount: 3,
  },
  viewport: { width: 800, height: 600, orientation: 'portrait' },
  settings: toReaderEngineSettings(getDefaultReaderSettings()),
};

function Harness({
  actions,
  disabled = false,
  onClose,
  settings,
  onToggleChrome,
  onToggleFullscreen,
  onPreviousChapter,
  onNextChapter,
  onShowShortcuts,
}: {
  actions: ReaderNavigationAction[];
  disabled?: boolean;
  onClose?: (() => void) | undefined;
  settings?: ReaderSessionInput['settings'];
  onToggleChrome?: (() => void) | undefined;
  onToggleFullscreen?: (() => void) | undefined;
  onPreviousChapter?: (() => void) | undefined;
  onNextChapter?: (() => void) | undefined;
  onShowShortcuts?: (() => void) | undefined;
}) {
  useReaderKeyboard({
    sessionInput: { ...sessionInput, settings: settings ?? sessionInput.settings },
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

function mount(
  options: {
    disabled?: boolean;
    onClose?: () => void;
    settings?: ReaderSessionInput['settings'];
    onToggleChrome?: () => void;
    onToggleFullscreen?: () => void;
    onPreviousChapter?: () => void;
    onNextChapter?: () => void;
    onShowShortcuts?: () => void;
  } = {},
): {
  root: Root;
  container: HTMLElement;
  actions: ReaderNavigationAction[];
} {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const actions: ReaderNavigationAction[] = [];
  act(() => {
    root.render(<Harness actions={actions} {...options} />);
  });
  return { root, container, actions };
}

function unmount({ root, container }: { root: Root; container: HTMLElement }) {
  act(() => root.unmount());
  container.remove();
}

function press(key: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
}

function pressWithKeyCode(key: string, keyCode: number) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'keyCode', { value: keyCode });
  act(() => {
    document.body.dispatchEvent(event);
  });
}

describe('useReaderKeyboard', () => {
  it('Given reader focus, When an arrow key is pressed, Then the page navigates', () => {
    const mounted = mount();
    press('ArrowRight');
    expect(mounted.actions).toEqual([{ type: 'nextPage' }]);
    unmount(mounted);
  });

  it('Given a focused button, When an arrow key or Space is pressed, Then only the arrow pages', () => {
    const mounted = mount();
    const button = document.createElement('button');
    mounted.container.append(button);

    press('ArrowRight', button);
    expect(mounted.actions).toEqual([{ type: 'nextPage' }]);

    press(' ', button);
    expect(mounted.actions).toEqual([{ type: 'nextPage' }]);
    unmount(mounted);
  });

  it('Given a form field or slider, When a navigation key is pressed, Then the reader stays put', () => {
    const mounted = mount();
    for (const markup of [
      '<input value="" />',
      '<textarea></textarea>',
      '<div role="slider" aria-valuenow="1"></div>',
      '<div role="combobox"></div>',
    ]) {
      const holder = document.createElement('div');
      holder.innerHTML = markup;
      const field = holder.firstElementChild;
      if (field === null) throw new Error('control did not parse');
      mounted.container.append(holder);
      press('ArrowRight', field);
      expect(mounted.actions).toEqual([]);
    }
    unmount(mounted);
  });

  it('Given an open dialog or a disabled session, When a key is pressed, Then the reader ignores it', () => {
    const disabled = mount({ disabled: true });
    press('ArrowRight');
    expect(disabled.actions).toEqual([]);
    unmount(disabled);

    const modal = mount();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    modal.container.append(dialog);
    press('ArrowRight', dialog);
    expect(modal.actions).toEqual([]);
    unmount(modal);
  });

  it('Given an open alertdialog, When a key or Escape is pressed, Then the reader ignores it', () => {
    const onClose = vi.fn<() => void>();
    const modal = mount({ onClose });
    const alertdialog = document.createElement('div');
    alertdialog.setAttribute('role', 'alertdialog');
    alertdialog.setAttribute('aria-modal', 'true');
    modal.container.append(alertdialog);
    press('ArrowRight', alertdialog);
    press('Escape', alertdialog);
    expect(modal.actions).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    unmount(modal);
  });

  it('Given IME composition, When keys arrive, Then navigation and Escape are ignored', () => {
    const onClose = vi.fn<() => void>();
    const mounted = mount({ onClose });

    press('ArrowRight', document.body, { isComposing: true });
    press('Escape', document.body, { isComposing: true });
    press('Process');
    press('Unidentified');
    pressWithKeyCode('ArrowRight', 229);
    pressWithKeyCode('Escape', 229);

    expect(mounted.actions).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    unmount(mounted);
  });

  it('Given a non-modal focused field, When Escape is pressed, Then the reader still closes while arrows stay put', () => {
    const onClose = vi.fn<() => void>();
    const mounted = mount({ onClose });
    const field = document.createElement('input');
    mounted.container.append(field);
    press('ArrowRight', field);
    expect(mounted.actions).toEqual([]);
    press('Escape', field);
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount(mounted);
  });

  it('Given a shortcuts action, When ? is pressed, Then the help opens instead of paging', () => {
    const onShowShortcuts = vi.fn<() => void>();
    const mounted = mount({ onShowShortcuts });
    press('?', document.body, { shiftKey: true });
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
    expect(mounted.actions).toEqual([]);
    unmount(mounted);
  });

  it('Given a form field, When ? is pressed, Then it types instead of opening the help', () => {
    const onShowShortcuts = vi.fn<() => void>();
    const mounted = mount({ onShowShortcuts });
    const field = document.createElement('input');
    mounted.container.append(field);
    press('?', field, { shiftKey: true });
    expect(onShowShortcuts).not.toHaveBeenCalled();
    unmount(mounted);
  });

  it('Given a modifier, When ? is pressed with Control, Then the help stays closed', () => {
    const onShowShortcuts = vi.fn<() => void>();
    const mounted = mount({ onShowShortcuts });
    press('?', document.body, { shiftKey: true, ctrlKey: true });
    expect(onShowShortcuts).not.toHaveBeenCalled();
    unmount(mounted);
  });

  it('Given a close action, When Escape is pressed, Then the reader closes', () => {
    const onClose = vi.fn<() => void>();
    const mounted = mount({ onClose });
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mounted.actions).toEqual([]);
    unmount(mounted);
  });

  it('Given inverted navigation, When the arrows are pressed, Then they follow the tap zones', () => {
    const settings = toReaderEngineSettings({
      ...getDefaultReaderSettings(),
      navigationDirection: 'inverted',
    });
    const mounted = mount({ settings });
    press('ArrowLeft');
    press('ArrowRight');
    expect(mounted.actions).toEqual([{ type: 'nextPage' }, { type: 'prevPage' }]);
    unmount(mounted);
  });

  it('Given a saved page shortcut, When its key is pressed, Then that action runs', () => {
    const settings = {
      ...toReaderEngineSettings(getDefaultReaderSettings()),
      keyboardShortcuts: [{ action: 'nextPage' as const, key: 'n' }],
    };
    const mounted = mount({ settings });
    press('n');
    expect(mounted.actions).toEqual([{ type: 'nextPage' }]);
    unmount(mounted);
  });

  it('Given chapter and chrome bindings, When pressed, Then they reach their callbacks instead of paging', () => {
    const onNextChapter = vi.fn<() => void>();
    const onToggleChrome = vi.fn<() => void>();
    const onToggleFullscreen = vi.fn<() => void>();
    const bindings: KeyboardShortcut[] = [
      { action: 'nextChapter', key: 'ArrowRight', modifiers: ['Shift'] },
      { action: 'toggleChrome', key: 'h' },
      { action: 'toggleFullscreen', key: 'f' },
    ];
    const settings = {
      ...toReaderEngineSettings(getDefaultReaderSettings()),
      keyboardShortcuts: bindings,
    };
    const mounted = mount({
      settings,
      onNextChapter,
      onToggleChrome,
      onToggleFullscreen,
    });
    press('ArrowRight', document.body, { shiftKey: true });
    press('h');
    press('f');
    expect(onNextChapter).toHaveBeenCalledTimes(1);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    expect(mounted.actions).toEqual([]);
    unmount(mounted);
  });

  it('Given an unbound modifier combination, When pressed, Then the reader ignores it', () => {
    const mounted = mount();
    press('ArrowRight', document.body, { ctrlKey: true });
    expect(mounted.actions).toEqual([]);
    unmount(mounted);
  });
});
