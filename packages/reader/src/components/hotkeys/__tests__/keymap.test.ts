import { describe, expect, it } from 'vitest';
import { parseHotkey } from '@tanstack/react-hotkeys';
import {
  KEYBOARD_SHORTCUT_ACTIONS,
  defaultKeyboardShortcuts,
  getDefaultReaderSettings,
  normalizeKeyboardShortcut,
  validateReaderSettings,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
} from '@app/shared';
import { toReaderEngineSettings } from '../../../core/to-reader-engine-settings.js';
import type { ReaderEngineSettings } from '../../../core/types.js';
import {
  READER_HOTKEY_OPTIONS,
  keyboardShortcutToHotkey,
  resolveReaderHotkeyBindings,
} from '../index.js';

const defaultSettings = toReaderEngineSettings(getDefaultReaderSettings());

function withShortcuts(
  keyboardShortcuts: readonly KeyboardShortcut[],
  overrides: Partial<ReaderEngineSettings> = {},
): ReaderEngineSettings {
  return { ...defaultSettings, ...overrides, keyboardShortcuts };
}

/** Reconstructs the shared shortcut from a TanStack chord string via parseHotkey. */
function chordToShortcut(chord: string, action: KeyboardShortcutAction): KeyboardShortcut {
  const parsed = parseHotkey(chord, 'linux');
  if (Array.isArray(parsed) || parsed.code !== undefined) {
    throw new Error(`Expected a logical chord, got ${chord}`);
  }
  const modifiers = [
    parsed.ctrl ? 'Control' : undefined,
    parsed.alt ? 'Alt' : undefined,
    parsed.shift ? 'Shift' : undefined,
    parsed.meta ? 'Meta' : undefined,
  ].filter((modifier): modifier is 'Control' | 'Alt' | 'Shift' | 'Meta' => modifier !== undefined);
  return normalizeKeyboardShortcut({
    action,
    key: parsed.key,
    ...(modifiers.length > 0 ? { modifiers } : {}),
  });
}

describe('keyboardShortcutToHotkey', () => {
  it('converts defaults, modifiers, space, arrows and shifted symbols to TanStack chord strings', () => {
    expect(keyboardShortcutToHotkey({ action: 'nextPage', key: 'ArrowRight' })).toBe('ArrowRight');
    expect(
      keyboardShortcutToHotkey({
        action: 'nextChapter',
        key: 'ArrowRight',
        modifiers: ['Shift'],
      }),
    ).toBe('Shift+ArrowRight');
    expect(keyboardShortcutToHotkey({ action: 'toggleChrome', key: 'h' })).toBe('H');
    expect(keyboardShortcutToHotkey({ action: 'nextPage', key: ' ' })).toBe('Space');
    expect(
      keyboardShortcutToHotkey({ action: 'nextPage', key: 'Space', modifiers: ['Shift'] }),
    ).toBe('Shift+Space');
    expect(
      keyboardShortcutToHotkey({ action: 'toggleChrome', key: '?', modifiers: ['Shift'] }),
    ).toBe('Shift+?');
    expect(keyboardShortcutToHotkey({ action: 'toggleChrome', key: '+' })).toBe('+');
    expect(
      keyboardShortcutToHotkey({
        action: 'toggleChrome',
        key: '+',
        modifiers: ['Control'],
      }),
    ).toBe('Control++');
  });

  it('round-trips every default binding for all reading modes and directions', () => {
    const variants = [
      defaultKeyboardShortcuts('ltr'),
      defaultKeyboardShortcuts('ltr', 'inverted'),
      defaultKeyboardShortcuts('rtl'),
      defaultKeyboardShortcuts('rtl', 'inverted'),
    ];
    for (const shortcuts of variants) {
      for (const shortcut of shortcuts) {
        const chord = keyboardShortcutToHotkey(shortcut);
        const parsed = parseHotkey(chord, 'linux');
        expect(parsed, `${chord} parses`).toBeDefined();
        expect(chordToShortcut(chord, shortcut.action)).toEqual(
          normalizeKeyboardShortcut(shortcut),
        );
      }
    }
  });

  it('round-trips every action and all modifier combinations', () => {
    const modifierSets: KeyboardShortcut['modifiers'][] = [
      undefined,
      ['Shift'],
      ['Alt'],
      ['Control'],
      ['Meta'],
      ['Control', 'Alt'],
      ['Shift', 'Meta'],
      ['Control', 'Alt', 'Shift', 'Meta'],
    ];
    const keys = [
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
      'Space',
      'h',
      '?',
    ];
    for (const action of KEYBOARD_SHORTCUT_ACTIONS) {
      for (const modifiers of modifierSets) {
        for (const key of keys) {
          const shortcut: KeyboardShortcut = {
            action,
            key,
            ...(modifiers === undefined ? {} : { modifiers }),
          };
          const chord = keyboardShortcutToHotkey(shortcut);
          expect(chordToShortcut(chord, action), `${action} ${chord}`).toEqual(
            normalizeKeyboardShortcut(shortcut),
          );
        }
      }
    }
  });
});

describe('resolveReaderHotkeyBindings', () => {
  it('keeps the editor defaults as custom bindings and puts the wider built-ins behind them', () => {
    const bindings = resolveReaderHotkeyBindings(defaultSettings);
    const byChord = new Map(bindings.map((binding) => [binding.hotkey, binding.action]));

    expect(byChord.get('ArrowRight')).toBe('nextPage');
    expect(byChord.get('ArrowLeft')).toBe('prevPage');
    expect(byChord.get('Shift+ArrowRight')).toBe('nextChapter');
    expect(byChord.get('Shift+ArrowLeft')).toBe('prevChapter');
    expect(byChord.get('H')).toBe('toggleChrome');
    expect(byChord.get('F')).toBe('toggleFullscreen');
    expect(byChord.get('PageDown')).toBe('nextPage');
    expect(byChord.get('PageUp')).toBe('prevPage');
    expect(byChord.get('ArrowDown')).toBe('nextPage');
    expect(byChord.get('ArrowUp')).toBe('prevPage');
    expect(byChord.get('Home')).toBe('firstPage');
    expect(byChord.get('End')).toBe('lastPage');
    expect(byChord.get('Space')).toBe('nextPage');
    // The old fallback ignored Shift; the seam registers a Shift variant.
    expect(byChord.get('Shift+ArrowDown')).toBe('nextPage');
    expect(byChord.get('Shift+PageUp')).toBe('prevPage');
    expect(byChord.get('Shift+Space')).toBe('nextPage');
    expect(byChord.get('Escape')).toBeUndefined();
  });

  it('lets a saved binding win over a built-in chord with the same key and modifiers', () => {
    const bindings = resolveReaderHotkeyBindings(
      withShortcuts([{ action: 'prevPage', key: 'ArrowRight' }]),
    );
    const forChord = (chord: string) => bindings.filter((binding) => binding.hotkey === chord);

    expect(forChord('ArrowRight')).toEqual([{ hotkey: 'ArrowRight', action: 'prevPage' }]);
    // The Shift variant is a separate chord, so the old Shift fallback survives.
    expect(forChord('Shift+ArrowRight')).toEqual([
      { hotkey: 'Shift+ArrowRight', action: 'nextPage' },
    ]);
  });

  it('lets a saved Shift binding win over the built-in Shift variant', () => {
    const bindings = resolveReaderHotkeyBindings(
      withShortcuts([{ action: 'toggleChrome', key: 'ArrowRight', modifiers: ['Shift'] }]),
    );
    expect(bindings.find((binding) => binding.hotkey === 'Shift+ArrowRight')?.action).toBe(
      'toggleChrome',
    );
    expect(bindings.find((binding) => binding.hotkey === 'ArrowRight')?.action).toBe('nextPage');
  });

  it('keeps the remaining built-ins direction-aware beside a custom binding', () => {
    const bindings = resolveReaderHotkeyBindings(
      withShortcuts([{ action: 'nextPage', key: 'n' }], { navigationDirection: 'inverted' }),
    );
    const byChord = new Map(bindings.map((binding) => [binding.hotkey, binding.action]));
    expect(byChord.get('N')).toBe('nextPage');
    expect(byChord.get('ArrowLeft')).toBe('nextPage');
    expect(byChord.get('ArrowRight')).toBe('prevPage');
  });

  it('filters the keys the thin listener owns when help or close is active', () => {
    const shortcuts: KeyboardShortcut[] = [
      { action: 'toggleChrome', key: '?' },
      { action: 'toggleChrome', key: '?', modifiers: ['Shift'] },
      { action: 'prevPage', key: '?', modifiers: ['Control'] },
      { action: 'toggleChrome', key: 'Escape' },
      { action: 'toggleChrome', key: 'Escape', modifiers: ['Control'] },
    ];
    const withHelp = resolveReaderHotkeyBindings(withShortcuts(shortcuts), {
      helpActive: true,
      closeActive: true,
    });
    expect(withHelp.some((binding) => binding.hotkey.endsWith('?'))).toBe(true);
    expect(withHelp.map((binding) => binding.hotkey)).toContain('Control+?');
    expect(withHelp.some((binding) => binding.hotkey.includes('Escape'))).toBe(false);

    const withoutHelp = resolveReaderHotkeyBindings(withShortcuts(shortcuts));
    expect(withoutHelp.map((binding) => binding.hotkey)).toEqual(
      expect.arrayContaining(['?', 'Shift+?', 'Control+?', 'Escape', 'Control+Escape']),
    );
  });

  it('filters a saved Shift+/ binding while help is active so ? help always wins', () => {
    const shortcuts: KeyboardShortcut[] = [
      { action: 'toggleChrome', key: '/', modifiers: ['Shift'] },
      { action: 'prevPage', key: '/' },
    ];
    const withHelp = resolveReaderHotkeyBindings(withShortcuts(shortcuts), {
      helpActive: true,
    });
    expect(withHelp.map((binding) => binding.hotkey)).not.toContain('Shift+/');
    expect(withHelp.map((binding) => binding.hotkey)).toContain('/');

    const withoutHelp = resolveReaderHotkeyBindings(withShortcuts(shortcuts));
    expect(withoutHelp).toContainEqual({ hotkey: 'Shift+/', action: 'toggleChrome' });
  });

  it('keeps the first duplicate chord identity, matching the old find semantics', () => {
    const bindings = resolveReaderHotkeyBindings(
      withShortcuts([
        { action: 'toggleChrome', key: 'h' },
        { action: 'toggleFullscreen', key: 'H' },
      ]),
    );
    expect(bindings.filter((binding) => binding.hotkey === 'H')).toEqual([
      { hotkey: 'H', action: 'toggleChrome' },
    ]);
  });

  it('resolves a previously stored, validated complete custom list without a schema change', () => {
    const stored = defaultKeyboardShortcuts('ltr').map((shortcut) =>
      shortcut.action === 'nextPage'
        ? { ...shortcut, key: 'n' }
        : shortcut.action === 'prevPage'
          ? { ...shortcut, key: 'p' }
          : shortcut,
    );
    const result = validateReaderSettings({
      ...getDefaultReaderSettings(),
      keyboardShortcuts: stored,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const bindings = resolveReaderHotkeyBindings(toReaderEngineSettings(result.value));
    const byChord = new Map(bindings.map((binding) => [binding.hotkey, binding.action]));
    expect(byChord.get('N')).toBe('nextPage');
    expect(byChord.get('P')).toBe('prevPage');
    expect(byChord.get('Shift+ArrowRight')).toBe('nextChapter');
    expect(byChord.get('H')).toBe('toggleChrome');
  });

  it('pins the manual callback-owned binding options', () => {
    expect(READER_HOTKEY_OPTIONS).toEqual({
      ignoreInputs: false,
      preventDefault: false,
      stopPropagation: false,
      ignoreDefaultPrevented: true,
      requireReset: false,
    });
  });
});
