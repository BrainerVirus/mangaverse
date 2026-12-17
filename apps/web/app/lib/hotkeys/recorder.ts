import { PUNCTUATION_CODE_MAP, type ParsedHotkeyChord } from '@tanstack/react-hotkeys';
import {
  normalizeKeyboardShortcut,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
} from '@app/shared';

const NUMPAD_KEYS: Readonly<Record<string, string>> = {
  NumpadAdd: '+',
  NumpadSubtract: '-',
  NumpadMultiply: '*',
  NumpadDivide: '/',
  NumpadDecimal: '.',
  NumpadEnter: 'Enter',
};

/**
 * The logical key name for a recorded TanStack chord. TanStack records a key
 * by its typed character when possible (macOS Option+F is `Alt+F` from the
 * keycap letter, non-Latin layouts read the base letter by position). When it
 * has to fall back to a physical code, map the common codes to the shared
 * shortcut's key name.
 */
function recordedKeyName(parsed: ParsedHotkeyChord): string {
  if (parsed.key !== undefined) return parsed.key;
  const code = parsed.code;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (digit?.[1] !== undefined) return digit[1];
  return NUMPAD_KEYS[code] ?? PUNCTUATION_CODE_MAP[code] ?? code;
}

/**
 * Converts the chord a TanStack recorder accepted into the shared persisted
 * shortcut shape. The chord comes from `context.parsedChord`, so `Mod` has
 * already been resolved to the platform's Meta/Control and the modifiers use
 * shared canonical names.
 */
export function recordedHotkeyToKeyboardShortcut(
  parsed: ParsedHotkeyChord,
  action: KeyboardShortcutAction,
): KeyboardShortcut {
  const modifiers = [
    ...(parsed.ctrl ? (['Control'] as const) : []),
    ...(parsed.alt ? (['Alt'] as const) : []),
    ...(parsed.shift ? (['Shift'] as const) : []),
    ...(parsed.meta ? (['Meta'] as const) : []),
  ];
  return normalizeKeyboardShortcut({
    action,
    key: recordedKeyName(parsed),
    ...(modifiers.length > 0 ? { modifiers: [...modifiers] } : {}),
  });
}
