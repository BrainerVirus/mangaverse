/**
 * Shortcut strings in the UI SDK notation (`mod+shift+k`): `+`-separated, modifiers first, `mod`
 * meaning Command on Apple platforms and Control elsewhere. Pure, so `Kbd` and `MenuItem` format
 * the same keys the same way on the server and in every test.
 */

type Modifier = 'ctrl' | 'alt' | 'shift' | 'meta';

const MODIFIER_ALIASES: Readonly<Record<string, Modifier | 'mod'>> = {
  mod: 'mod',
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  opt: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
  super: 'meta',
};

/** Apple's menu order (⌃⌥⇧⌘) and the Windows/Linux order (Ctrl+Alt+Shift+Meta) are the same. */
const MODIFIER_ORDER: readonly Modifier[] = ['ctrl', 'alt', 'shift', 'meta'];

const APPLE_MODIFIER: Readonly<Record<Modifier, { glyph: string; spoken: string }>> = {
  ctrl: { glyph: '⌃', spoken: 'Control' },
  alt: { glyph: '⌥', spoken: 'Option' },
  shift: { glyph: '⇧', spoken: 'Shift' },
  meta: { glyph: '⌘', spoken: 'Command' },
};

const OTHER_MODIFIER: Readonly<Record<Modifier, string>> = {
  ctrl: 'Ctrl',
  alt: 'Alt',
  shift: 'Shift',
  meta: 'Meta',
};

/** `aria-keyshortcuts` names (WAI-ARIA uses the `KeyboardEvent.key` values). */
const ARIA_MODIFIER: Readonly<Record<Modifier, string>> = {
  ctrl: 'Control',
  alt: 'Alt',
  shift: 'Shift',
  meta: 'Meta',
};

interface NamedKey {
  readonly apple: string;
  readonly other: string;
  readonly spoken: string;
  readonly aria: string;
}

const NAMED_KEYS: Readonly<Record<string, NamedKey>> = {
  enter: { apple: '↩', other: 'Enter', spoken: 'Return', aria: 'Enter' },
  return: { apple: '↩', other: 'Enter', spoken: 'Return', aria: 'Enter' },
  escape: { apple: 'Esc', other: 'Esc', spoken: 'Escape', aria: 'Escape' },
  esc: { apple: 'Esc', other: 'Esc', spoken: 'Escape', aria: 'Escape' },
  backspace: { apple: '⌫', other: 'Backspace', spoken: 'Delete', aria: 'Backspace' },
  delete: { apple: '⌦', other: 'Del', spoken: 'Forward delete', aria: 'Delete' },
  tab: { apple: '⇥', other: 'Tab', spoken: 'Tab', aria: 'Tab' },
  space: { apple: 'Space', other: 'Space', spoken: 'Space', aria: 'Space' },
  arrowup: { apple: '↑', other: '↑', spoken: 'Up arrow', aria: 'ArrowUp' },
  arrowdown: { apple: '↓', other: '↓', spoken: 'Down arrow', aria: 'ArrowDown' },
  arrowleft: { apple: '←', other: '←', spoken: 'Left arrow', aria: 'ArrowLeft' },
  arrowright: { apple: '→', other: '→', spoken: 'Right arrow', aria: 'ArrowRight' },
  up: { apple: '↑', other: '↑', spoken: 'Up arrow', aria: 'ArrowUp' },
  down: { apple: '↓', other: '↓', spoken: 'Down arrow', aria: 'ArrowDown' },
  left: { apple: '←', other: '←', spoken: 'Left arrow', aria: 'ArrowLeft' },
  right: { apple: '→', other: '→', spoken: 'Right arrow', aria: 'ArrowRight' },
  pageup: { apple: 'PgUp', other: 'PgUp', spoken: 'Page up', aria: 'PageUp' },
  pagedown: { apple: 'PgDn', other: 'PgDn', spoken: 'Page down', aria: 'PageDown' },
  home: { apple: 'Home', other: 'Home', spoken: 'Home', aria: 'Home' },
  end: { apple: 'End', other: 'End', spoken: 'End', aria: 'End' },
};

interface ParsedShortcut {
  readonly modifiers: readonly Modifier[];
  readonly key: string;
}

/** Splits `mod+shift+k` into its modifiers (in platform order) and the final key. */
function parseShortcut(keys: string, apple: boolean): ParsedShortcut {
  const parts = keys
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  // A trailing `+` (`mod++`) names the plus key itself.
  const key = keys.trim().endsWith('++') ? '+' : (parts.pop() ?? '');
  const modifiers = new Set<Modifier>();
  for (const part of parts) {
    const alias = MODIFIER_ALIASES[part.toLowerCase()];
    if (alias === undefined) continue;
    modifiers.add(alias === 'mod' ? (apple ? 'meta' : 'ctrl') : alias);
  }
  return { modifiers: MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), key };
}

function keyLabel(key: string, apple: boolean): string {
  const named = NAMED_KEYS[key.toLowerCase()];
  if (named !== undefined) return apple ? named.apple : named.other;
  return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * The visible label: `⇧⌘K` on Apple platforms (Apple's glyphs, no separator), `Ctrl+Shift+K`
 * elsewhere.
 */
export function formatShortcut(keys: string, apple: boolean): string {
  const { modifiers, key } = parseShortcut(keys, apple);
  const label = keyLabel(key, apple);
  if (apple) return modifiers.map((modifier) => APPLE_MODIFIER[modifier].glyph).join('') + label;
  return [...modifiers.map((modifier) => OTHER_MODIFIER[modifier]), label].join('+');
}

/**
 * What a screen reader should hear for the shortcut. Apple's glyphs are read inconsistently
 * (or not at all), so they are spelled out; the Windows/Linux label is already words.
 */
export function speakShortcut(keys: string, apple: boolean): string {
  if (!apple) return formatShortcut(keys, apple);
  const { modifiers, key } = parseShortcut(keys, apple);
  const named = NAMED_KEYS[key.toLowerCase()];
  const spokenKey = named === undefined ? keyLabel(key, apple) : named.spoken;
  return [...modifiers.map((modifier) => APPLE_MODIFIER[modifier].spoken), spokenKey].join(' ');
}

/** The `aria-keyshortcuts` value for the platform (`Meta+Shift+K`, `Control+Shift+K`). */
export function ariaKeyShortcut(keys: string, apple: boolean): string {
  const { modifiers, key } = parseShortcut(keys, apple);
  const named = NAMED_KEYS[key.toLowerCase()];
  const ariaKey = named === undefined ? keyLabel(key, apple) : named.aria;
  return [...modifiers.map((modifier) => ARIA_MODIFIER[modifier]), ariaKey].join('+');
}

interface NavigatorWithUserAgentData {
  readonly userAgentData?: { readonly platform?: string } | undefined;
}

/** Apple platforms, iPadOS included (it reports `MacIntel`). */
export function detectApplePlatform(nav: Navigator | undefined): boolean {
  if (nav === undefined) return false;
  const platform =
    (nav as Navigator & NavigatorWithUserAgentData).userAgentData?.platform ?? nav.platform;
  return /mac|iphone|ipad|ipod/i.test(platform);
}
