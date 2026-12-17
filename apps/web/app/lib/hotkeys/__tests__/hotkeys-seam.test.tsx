import { act, cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HotkeyManager,
  HotkeysProvider,
  detectHotkeyPlatform,
  hotkey,
  recordedHotkeyToKeyboardShortcut,
  useHotkey,
  useHotkeyPlatform,
} from '../index.js';
import { parseHotkey, useDefaultHotkeysOptions } from '@tanstack/react-hotkeys';

function ShowPlatform() {
  return <output>{useHotkeyPlatform()}</output>;
}

function OptionsProbe() {
  return <output data-testid="options">{JSON.stringify(useDefaultHotkeysOptions())}</output>;
}

function pressKey(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    document.body.dispatchEvent(event);
  });
  return event;
}

afterEach(() => {
  cleanup();
  HotkeyManager.resetInstance();
});

describe('hotkeys seam platform resolution', () => {
  it('maps the same platform signals Kbd detects to TanStack platform values', () => {
    expect(detectHotkeyPlatform({ platform: 'MacIntel' } as Navigator)).toBe('mac');
    expect(detectHotkeyPlatform({ platform: 'iPhone' } as Navigator)).toBe('mac');
    expect(detectHotkeyPlatform({ platform: 'Win32' } as Navigator)).toBe('windows');
    expect(detectHotkeyPlatform({ platform: 'Linux x86_64' } as Navigator)).toBe('linux');
    expect(detectHotkeyPlatform(undefined)).toBe('linux');
    expect(
      detectHotkeyPlatform({
        platform: 'Win32',
        userAgent: 'Mozilla/5.0',
      } as Navigator),
    ).toBe('windows');
    expect(
      detectHotkeyPlatform({
        platform: 'Unknown',
        userAgentData: { platform: 'Windows' },
      } as unknown as Navigator),
    ).toBe('windows');
  });

  it('uses the non-Apple linux snapshot during server rendering like Kbd', () => {
    expect(renderToString(<ShowPlatform />)).toContain('linux');
  });

  it('mounts the provider on the server without touching browser APIs', () => {
    const html = renderToString(
      <HotkeysProvider platform="mac">
        <div>Hello</div>
      </HotkeysProvider>,
    );
    expect(html).toContain('Hello');
  });
});

describe('hotkeys seam recorder conversion', () => {
  it('converts parsed recorder chords to shared shortcuts with resolved modifiers', () => {
    const parsed = (chord: string, platform: 'mac' | 'windows' | 'linux') => {
      const result = parseHotkey(chord, platform);
      if (Array.isArray(result)) throw new Error(`Expected a chord, got ${chord}`);
      return result;
    };

    expect(recordedHotkeyToKeyboardShortcut(parsed('Alt+F', 'mac'), 'nextPage')).toEqual({
      action: 'nextPage',
      key: 'f',
      modifiers: ['Alt'],
    });
    expect(recordedHotkeyToKeyboardShortcut(parsed('Shift+K', 'linux'), 'nextPage')).toEqual({
      action: 'nextPage',
      key: 'k',
      modifiers: ['Shift'],
    });
    expect(
      recordedHotkeyToKeyboardShortcut(parsed('Control+Alt+K', 'windows'), 'nextPage'),
    ).toEqual({ action: 'nextPage', key: 'k', modifiers: ['Control', 'Alt'] });
    expect(recordedHotkeyToKeyboardShortcut(parsed('Meta+K', 'mac'), 'toggleFullscreen')).toEqual({
      action: 'toggleFullscreen',
      key: 'k',
      modifiers: ['Meta'],
    });
    expect(recordedHotkeyToKeyboardShortcut(parsed('Space', 'linux'), 'nextPage')).toEqual({
      action: 'nextPage',
      key: 'Space',
    });
    expect(recordedHotkeyToKeyboardShortcut(parsed('ArrowUp', 'linux'), 'lastPage')).toEqual({
      action: 'lastPage',
      key: 'ArrowUp',
    });
    expect(recordedHotkeyToKeyboardShortcut(parsed('?', 'linux'), 'toggleChrome')).toEqual({
      action: 'toggleChrome',
      key: '?',
    });
  });

  it('maps physical code fallback chords to shared key names', () => {
    const parsed = (chord: string) => {
      const result = parseHotkey(chord, 'mac');
      if (Array.isArray(result)) throw new Error(`Expected a chord, got ${chord}`);
      return result;
    };

    expect(recordedHotkeyToKeyboardShortcut(parsed('Alt+[Slash]'), 'nextPage')).toEqual({
      action: 'nextPage',
      key: '/',
      modifiers: ['Alt'],
    });
    expect(recordedHotkeyToKeyboardShortcut(parsed('[KeyS]'), 'nextPage')).toEqual({
      action: 'nextPage',
      key: 's',
    });
    expect(recordedHotkeyToKeyboardShortcut(parsed('[Digit2]'), 'nextPage')).toEqual({
      action: 'nextPage',
      key: '2',
    });
    expect(recordedHotkeyToKeyboardShortcut(parsed('[NumpadAdd]'), 'nextPage')).toEqual({
      action: 'nextPage',
      key: '+',
    });
  });
});

describe('hotkeys seam provider defaults', () => {
  it('passes the platform and ignoreDefaultPrevented as merged default options', () => {
    render(
      <HotkeysProvider platform="mac">
        <OptionsProbe />
      </HotkeysProvider>,
    );
    expect(JSON.parse(screen.getByTestId('options').textContent ?? '{}')).toMatchObject({
      platform: 'mac',
      hotkey: { platform: 'mac', ignoreDefaultPrevented: true },
    });
  });

  it('resolves Mod to Meta on mac and Control on windows/linux from the provider platform', () => {
    const callback = vi.fn<() => void>();
    const MOD_ONLY = hotkey({ default: 'Mod+B' });

    function Probe() {
      useHotkey(MOD_ONLY, callback);
      return null;
    }

    const { unmount } = render(
      <HotkeysProvider platform="mac">
        <Probe />
      </HotkeysProvider>,
    );
    expect(pressKey('b', { metaKey: true }).defaultPrevented).toBe(true);
    expect(pressKey('b', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(callback).toHaveBeenCalledTimes(1);
    unmount();
    HotkeyManager.resetInstance();

    callback.mockClear();
    render(
      <HotkeysProvider platform="windows">
        <Probe />
      </HotkeysProvider>,
    );
    expect(pressKey('b', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(pressKey('b', { metaKey: true }).defaultPrevented).toBe(false);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
