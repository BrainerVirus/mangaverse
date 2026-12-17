import {
  defaultKeyboardShortcuts,
  isModifierOnlyShortcutKey,
  keyboardShortcutId,
  normalizeKeyboardShortcut,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
} from '@app/shared';
import { normalizeKeyName } from '@tanstack/react-hotkeys';
import { builtinKeyboardShortcuts } from '../../core/navigation.js';
import type { ReaderEngineSettings } from '../../core/types.js';

/** A resolved reader chord and the reader action it triggers. */
interface ReaderHotkeyBinding {
  readonly hotkey: string;
  readonly action: KeyboardShortcutAction;
}

interface ReaderHotkeyResolveOptions {
  /** `?` is owned by the reader's window listener and wins over custom `?` bindings. */
  readonly helpActive?: boolean | undefined;
  /** Escape is owned by the reader's window listener and wins over custom Escape bindings. */
  readonly closeActive?: boolean | undefined;
}

/**
 * Converts a stored editor binding to a TanStack Hotkeys chord string.
 * Modifiers already use TanStack's canonical names and order; the key is
 * normalized the way the matcher reads it (single letters uppercase, space as
 * `Space`, named keys unchanged). No storage schema depends on this output.
 */
export function keyboardShortcutToHotkey(shortcut: KeyboardShortcut): string {
  const normalized = normalizeKeyboardShortcut(shortcut);
  return [...(normalized.modifiers ?? []), normalizeKeyName(normalized.key)].join('+');
}

function isBindableShortcut(shortcut: KeyboardShortcut): boolean {
  const normalized = normalizeKeyboardShortcut(shortcut);
  return normalized.key.length > 0 && !isModifierOnlyShortcutKey(normalized.key);
}

/**
 * `?` with no Control/Meta/Alt, including a saved Shift+/ chord that TanStack
 * matches as `?`: the reader's help listener wins over any binding.
 */
function isHelpShortcut(shortcut: KeyboardShortcut): boolean {
  const normalized = normalizeKeyboardShortcut(shortcut);
  const modifiers = normalized.modifiers ?? [];
  if (!modifiers.every((modifier) => modifier === 'Shift')) return false;
  if (normalized.key === '?') return true;
  return normalized.key === '/' && modifiers.includes('Shift');
}

/**
 * The reader's effective bindings, custom first and built-ins behind them.
 * Saved bindings replace the editor defaults and win over a built-in chord with
 * the same key/modifiers; with no saved bindings the editor's direction-aware
 * defaults are the custom layer. Each built-in fallback also gets a Shift
 * variant because the old matcher only gated Control/Meta/Alt, never Shift.
 * Duplicate chord identities keep the first registration, matching the old
 * `Array.find` precedence.
 */
export function resolveReaderHotkeyBindings(
  settings: ReaderEngineSettings,
  options: ReaderHotkeyResolveOptions = {},
): readonly ReaderHotkeyBinding[] {
  const custom =
    settings.keyboardShortcuts !== undefined && settings.keyboardShortcuts.length > 0
      ? settings.keyboardShortcuts
      : defaultKeyboardShortcuts(settings.readingMode, settings.navigationDirection);
  const bindings: ReaderHotkeyBinding[] = [];
  const seen = new Set<string>();

  const add = (shortcut: KeyboardShortcut): void => {
    if (!isBindableShortcut(shortcut)) return;
    if (options.helpActive === true && isHelpShortcut(shortcut)) return;
    if (options.closeActive === true && normalizeKeyboardShortcut(shortcut).key === 'Escape')
      return;
    const id = keyboardShortcutId(shortcut);
    if (seen.has(id)) return;
    seen.add(id);
    bindings.push({ hotkey: keyboardShortcutToHotkey(shortcut), action: shortcut.action });
  };

  for (const shortcut of custom) add(shortcut);
  for (const builtin of builtinKeyboardShortcuts(settings)) {
    add(builtin);
    add({ ...builtin, modifiers: ['Shift'] });
  }
  return bindings;
}
