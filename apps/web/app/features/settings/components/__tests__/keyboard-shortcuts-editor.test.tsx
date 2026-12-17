// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultReaderSettings, type ReaderSettings } from '@app/shared';
import { HotkeyManager, HotkeysProvider, hotkey, useHotkey } from '@/lib/hotkeys';
import { KeyboardShortcutsEditor } from '../ReaderSettingsPage.js';

afterEach(() => {
  cleanup();
  HotkeyManager.resetInstance();
});

const PROBE_HOTKEY = hotkey({ default: 'Mod+K' });

function Probe({ onFire }: { readonly onFire: () => void }) {
  useHotkey(PROBE_HOTKEY, onFire);
  return null;
}

interface KeyInit extends KeyboardEventInit {
  readonly keyCode?: number;
  readonly repeat?: boolean;
  readonly isComposing?: boolean;
}

function pressKey(
  key: string,
  init: KeyInit = {},
  target: Element | Document = document.body,
): KeyboardEvent {
  const { keyCode, repeat, isComposing, ...eventInit } = init;
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...eventInit,
  });
  if (keyCode !== undefined) Object.defineProperty(event, 'keyCode', { value: keyCode });
  if (repeat !== undefined) Object.defineProperty(event, 'repeat', { value: repeat });
  if (isComposing !== undefined)
    Object.defineProperty(event, 'isComposing', { value: isComposing });
  fireEvent(target, event);
  fireEvent(
    target,
    new KeyboardEvent('keyup', {
      key,
      bubbles: true,
      cancelable: true,
      ...eventInit,
    }),
  );
  return event;
}

function settings(overrides: Partial<ReaderSettings> = {}): ReaderSettings {
  return { ...getDefaultReaderSettings(), ...overrides };
}

describe('KeyboardShortcutsEditor', () => {
  it('Given no saved bindings, Then the defaults are shown for every action', () => {
    render(<KeyboardShortcutsEditor settings={settings()} onChange={() => {}} />);

    expect(screen.getByRole('button', { name: 'Change shortcut for Next page' })).toHaveTextContent(
      '→',
    );
    expect(
      screen.getByRole('button', { name: 'Change shortcut for Show or hide controls' }),
    ).toHaveTextContent('H');
  });

  it('Given a captured key, When it is unused, Then the whole binding list is saved', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);

    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);
    expect(next).toHaveTextContent('Press keys…');
    fireEvent.keyDown(next, { key: 'n' });

    const patch = onChange.mock.calls[0]?.[0];
    const bindings = patch?.keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'nextPage')).toMatchObject({ key: 'n' });
    // The editor materializes every default so what is displayed is what is saved.
    expect(bindings).toHaveLength(8);
  });

  it('Given a key owned by another action, Then the editor refuses it and explains why', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(
      <KeyboardShortcutsEditor
        settings={settings({
          keyboardShortcuts: [
            { action: 'nextPage', key: 'n' },
            { action: 'prevPage', key: 'p' },
          ],
        })}
        onChange={onChange}
      />,
    );

    const prev = screen.getByRole('button', { name: 'Change shortcut for Previous page' });
    fireEvent.click(prev);
    fireEvent.keyDown(prev, { key: 'n' });

    expect(screen.getByRole('alert')).toHaveTextContent('already used for Next page');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Given capture and Tab, Then focus moves on without preventing it or recording an error', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);

    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    await user.click(next);
    expect(next).toHaveTextContent('Press keys…');
    await user.tab();

    expect(next).not.toHaveFocus();
    expect(screen.getByRole('button', { name: 'Change shortcut for Previous page' })).toHaveFocus();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(next).toHaveTextContent('→');
  });

  it('Given saved bindings, When reset, Then the empty list falls back to direction-aware defaults', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    const onCommit = vi.fn<() => void>();
    render(
      <KeyboardShortcutsEditor
        settings={settings({ keyboardShortcuts: [{ action: 'nextPage', key: 'n' }] })}
        onChange={onChange}
        onCommit={onCommit}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(onChange).toHaveBeenCalledWith({ keyboardShortcuts: [] });
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('Given a captured key, When saved, Then the binding persists, reloads and shows aria-pressed only while armed', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    const onCommit = vi.fn<() => void>();
    const initial = settings();
    const view = render(
      <KeyboardShortcutsEditor settings={initial} onChange={onChange} onCommit={onCommit} />,
    );
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    expect(next).toHaveAttribute('aria-pressed', 'false');
    expect(next).toHaveTextContent('→');

    fireEvent.click(next);
    expect(next).toHaveAttribute('aria-pressed', 'true');
    expect(next).toHaveTextContent('Press keys…');
    pressKey('j');

    expect(onCommit).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0]?.[0] ?? {};
    const saved: ReaderSettings = { ...initial, ...patch };
    expect(saved.keyboardShortcuts.find((binding) => binding.action === 'nextPage')).toMatchObject({
      action: 'nextPage',
      key: 'j',
    });

    view.rerender(
      <KeyboardShortcutsEditor settings={saved} onChange={onChange} onCommit={onCommit} />,
    );
    expect(screen.getByRole('button', { name: 'Change shortcut for Next page' })).toHaveTextContent(
      'J',
    );
    expect(screen.getByRole('button', { name: 'Change shortcut for Next page' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    view.unmount();
    render(<KeyboardShortcutsEditor settings={saved} onChange={onChange} onCommit={onCommit} />);
    expect(screen.getByRole('button', { name: 'Change shortcut for Next page' })).toHaveTextContent(
      'J',
    );
  });

  it('arms only one action at a time and switches capture when another Change button is clicked', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    const prev = screen.getByRole('button', { name: 'Change shortcut for Previous page' });

    fireEvent.click(next);
    expect(next).toHaveAttribute('aria-pressed', 'true');
    expect(prev).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(prev);
    expect(next).toHaveAttribute('aria-pressed', 'false');
    expect(prev).toHaveAttribute('aria-pressed', 'true');
    pressKey('b');

    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'prevPage')).toMatchObject({
      action: 'prevPage',
      key: 'b',
    });
    expect(bindings.find((binding) => binding.action === 'nextPage')?.key).toBe('ArrowRight');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('ignores modifier-only lock and function keys, Dead, composition and repeat while staying armed', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);

    for (const key of ['CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'Dead']) {
      pressKey(key);
    }
    pressKey('k', { isComposing: true });
    pressKey('k', { keyCode: 229 });
    pressKey('k', { repeat: true });

    expect(next).toHaveTextContent('Press keys…');
    expect(next).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('rejects reserved shortcuts with the existing message and keeps capture active', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);

    pressKey('Escape', { shiftKey: true });
    expect(screen.getByRole('alert')).toHaveTextContent('Escape is reserved by the reader.');
    expect(next).toHaveAttribute('aria-pressed', 'true');
    expect(next).toHaveTextContent('Press keys…');
    expect(onChange).not.toHaveBeenCalled();

    pressKey('Escape');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(next).toHaveAttribute('aria-pressed', 'false');
  });

  it('records arrows and Space as a single chord', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    const initial = settings();
    const view = render(<KeyboardShortcutsEditor settings={initial} onChange={onChange} />);
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);
    pressKey(' ', { code: 'Space' });

    const firstPatch = onChange.mock.calls[0]?.[0] ?? {};
    const withSpace: ReaderSettings = { ...initial, ...firstPatch };
    expect(withSpace.keyboardShortcuts.find((binding) => binding.action === 'nextPage')).toEqual({
      action: 'nextPage',
      key: 'Space',
    });
    view.rerender(<KeyboardShortcutsEditor settings={withSpace} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Change shortcut for Next page' })).toHaveTextContent(
      'Space',
    );

    const last = screen.getByRole('button', { name: 'Change shortcut for Last page' });
    fireEvent.click(last);
    pressKey('ArrowUp', { code: 'ArrowUp' });
    const secondPatch = onChange.mock.calls[1]?.[0] ?? {};
    const withArrow: ReaderSettings = { ...withSpace, ...secondPatch };
    expect(withArrow.keyboardShortcuts.find((binding) => binding.action === 'lastPage')).toEqual({
      action: 'lastPage',
      key: 'ArrowUp',
    });
    view.rerender(<KeyboardShortcutsEditor settings={withArrow} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Change shortcut for Last page' })).toHaveTextContent(
      '↑',
    );
  });

  it('records Control+Alt+K with canonical shared modifiers', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change shortcut for Next page' }));
    pressKey('k', { code: 'KeyK', ctrlKey: true, altKey: true });

    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'nextPage')).toEqual({
      action: 'nextPage',
      key: 'k',
      modifiers: ['Control', 'Alt'],
    });
  });

  it('records macOS Option+F from the keycap letter as Alt+F', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(
      <HotkeysProvider platform="mac">
        <KeyboardShortcutsEditor settings={settings()} onChange={onChange} />
      </HotkeysProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Change shortcut for First page' }));
    pressKey('ƒ', { code: 'KeyF', altKey: true, keyCode: 70 });

    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'firstPage')).toEqual({
      action: 'firstPage',
      key: 'f',
      modifiers: ['Alt'],
    });
  });

  it('records a non-Latin layout letter by its base key position', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(
      <HotkeysProvider platform="linux">
        <KeyboardShortcutsEditor settings={settings()} onChange={onChange} />
      </HotkeysProvider>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Change shortcut for Show or hide controls' }),
    );
    pressKey('ы', { code: 'KeyS' });

    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'toggleChrome')).toEqual({
      action: 'toggleChrome',
      key: 's',
    });
  });

  it('recording a multi-step sequence stores only the first chord', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);

    pressKey('g', { code: 'KeyG' });
    pressKey('g', { code: 'KeyG' });

    expect(onChange).toHaveBeenCalledTimes(1);
    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'nextPage')).toEqual({
      action: 'nextPage',
      key: 'g',
    });
    expect(bindings.some((binding) => Array.isArray(binding.key))).toBe(false);
    expect(next).toHaveAttribute('aria-pressed', 'false');
    expect(next).not.toHaveTextContent('Press keys…');
  });

  it('pauses other registered hotkeys while armed, records the press, and resumes after cancel', () => {
    const onFire = vi.fn<() => void>();
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(
      <HotkeysProvider platform="linux">
        <KeyboardShortcutsEditor settings={settings()} onChange={onChange} />
        <Probe onFire={onFire} />
      </HotkeysProvider>,
    );

    pressKey('k', { code: 'KeyK', ctrlKey: true });
    expect(onFire).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Change shortcut for Next page' }));
    pressKey('k', { code: 'KeyK', ctrlKey: true });
    expect(onFire).toHaveBeenCalledTimes(1);
    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'nextPage')).toEqual({
      action: 'nextPage',
      key: 'k',
      modifiers: ['Control'],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Change shortcut for Previous page' }));
    pressKey('Escape');
    pressKey('k', { code: 'KeyK', ctrlKey: true });
    expect(onFire).toHaveBeenCalledTimes(2);
  });
});

describe('KeyboardShortcutsEditor modifiers and capture branches', () => {
  it('records ctrl, alt, shift and meta modifiers on a captured key and calls onCommit', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    const onCommit = vi.fn<() => void>();
    render(
      <KeyboardShortcutsEditor settings={settings()} onChange={onChange} onCommit={onCommit} />,
    );
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);
    fireEvent.keyDown(next, {
      key: 'n',
      ctrlKey: true,
      altKey: true,
      shiftKey: true,
      metaKey: true,
    });
    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'nextPage')?.modifiers).toEqual(
      expect.arrayContaining(['Control', 'Alt', 'Shift', 'Meta']),
    );
    expect(onCommit).toHaveBeenCalled();
  });

  it('cancels capture with Escape and updates an existing binding in place', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(
      <KeyboardShortcutsEditor
        settings={settings({
          keyboardShortcuts: [
            { action: 'nextPage', key: 'n' },
            { action: 'prevPage', key: 'p' },
          ],
        })}
        onChange={onChange}
      />,
    );
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);
    fireEvent.keyDown(next, { key: 'Escape' });
    expect(next).toHaveTextContent('N');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(next);
    fireEvent.keyDown(next, { key: 'j' });
    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings).toHaveLength(2);
    expect(bindings.find((binding) => binding.action === 'nextPage')?.key).toBe('j');
  });

  it('ignores modifier-only presses, dead keys, repeats and composition while still capturing', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);

    const keyEvent = (
      key: string,
      properties: { isComposing?: boolean; repeat?: boolean; keyCode?: number } = {},
    ) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      for (const [property, value] of Object.entries(properties)) {
        Object.defineProperty(event, property, { value });
      }
      fireEvent(next, event);
    };

    for (const key of [
      'Shift',
      'Control',
      'Alt',
      'Meta',
      'AltGraph',
      'CapsLock',
      'OS',
      'Fn',
      'NumLock',
      'ScrollLock',
      'Dead',
      'Process',
      'Unidentified',
    ]) {
      keyEvent(key);
    }
    keyEvent('k', { isComposing: true });
    keyEvent('k', { keyCode: 229 });
    keyEvent('k', { repeat: true });

    expect(next).toHaveTextContent('Press keys…');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('records Shift+K after a standalone Shift press', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(<KeyboardShortcutsEditor settings={settings()} onChange={onChange} />);
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.click(next);

    fireEvent.keyDown(next, { key: 'Shift', shiftKey: true });
    expect(next).toHaveTextContent('Press keys…');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(next, { key: 'K', shiftKey: true });
    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings.find((binding) => binding.action === 'nextPage')).toMatchObject({
      key: 'k',
      modifiers: ['Shift'],
    });
    expect(next).not.toHaveTextContent('Press keys…');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('adds a binding for an action not present in saved bindings', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(
      <KeyboardShortcutsEditor
        settings={settings({ keyboardShortcuts: [{ action: 'nextPage', key: 'n' }] })}
        onChange={onChange}
      />,
    );
    const prev = screen.getByRole('button', { name: 'Change shortcut for Previous page' });
    fireEvent.click(prev);
    fireEvent.keyDown(prev, { key: 'b' });
    const bindings = onChange.mock.calls[0]?.[0].keyboardShortcuts ?? [];
    expect(bindings).toHaveLength(2);
    expect(bindings.find((binding) => binding.action === 'prevPage')?.key).toBe('b');
  });
});

describe('KeyboardShortcutsEditor toggle branches', () => {
  it('clicking a capturing action again cancels capture and non-capturing keys do nothing', () => {
    render(<KeyboardShortcutsEditor settings={settings()} onChange={() => {}} />);
    const next = screen.getByRole('button', { name: 'Change shortcut for Next page' });
    fireEvent.keyDown(next, { key: 'x' });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(next);
    expect(next).toHaveTextContent('Press keys…');
    fireEvent.click(next);
    expect(next).toHaveTextContent('→');
  });
});
