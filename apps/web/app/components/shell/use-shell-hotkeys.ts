import { useRef } from 'react';
import type { PlatformRuntime } from '@app/platform';
import {
  MANUAL_HOTKEY_OPTIONS,
  hotkey,
  useHotkeys,
  type UseHotkeyDefinition,
} from '../../lib/hotkeys/index.js';
import {
  SHELL_GO_SEQUENCE_TIMEOUT_MS,
  isModalDialogOpen,
  isReaderShortcutPath,
  isShellShortcutContextBlocked,
  isShellShortcutEventBlocked,
  type ShellNavigationTarget,
} from '../../lib/shell-shortcuts.js';
import { useCommandPaletteStore } from '../../stores/useCommandPaletteStore.js';
import { useLayoutStore } from '../../stores/useLayoutStore.js';
import { useShortcutsHelpStore } from '../../stores/useShortcutsHelpStore.js';

/**
 * Cmd/Ctrl+K keeps #697/#698's accepted chord matrix: Meta+K or Ctrl+K (or
 * both) with any Alt/Shift combination, on every platform. `Mod+K` labels the
 * primary modifier; the explicit alternates keep the non-primary modifier
 * working on every platform, as the sidebar toggle does.
 */
const PALETTE_TOGGLE_HOTKEY = hotkey({
  default: 'Mod+K',
  alternates: [
    'Meta+K',
    'Control+K',
    'Control+Meta+K',
    'Control+Alt+K',
    'Alt+Meta+K',
    'Control+Alt+Meta+K',
    'Control+Shift+K',
    'Shift+Meta+K',
    'Control+Shift+Meta+K',
    'Control+Alt+Shift+K',
    'Alt+Shift+Meta+K',
    'Control+Alt+Shift+Meta+K',
  ],
});

const SEARCH_HOTKEY = hotkey('/');
const HELP_HOTKEY = hotkey('?');

/** The `G` prefix arms the sequence; Shift variants keep the pre-migration matrix. */
const GO_PREFIX_HOTKEY = hotkey({ default: 'G', alternates: ['Shift+G'] });

type GoSecondKey = 'L' | 'D' | 'S';

function goSequenceHotkey(second: GoSecondKey) {
  return hotkey({
    default: ['G', second],
    alternates: [
      ['Shift+G', second],
      ['G', `Shift+${second}`],
      ['Shift+G', `Shift+${second}`],
    ],
  });
}

const GO_SEQUENCES: readonly {
  readonly hotkey: ReturnType<typeof goSequenceHotkey>;
  readonly to: '/library' | '/discover' | '/settings';
}[] = [
  { hotkey: goSequenceHotkey('L'), to: '/library' },
  { hotkey: goSequenceHotkey('D'), to: '/discover' },
  { hotkey: goSequenceHotkey('S'), to: '/settings' },
];

export interface ShellHotkeysOptions {
  readonly runtime: PlatformRuntime;
  readonly pathname: string;
  readonly navigate: (to: ShellNavigationTarget) => void;
}

/** Pages with a search of their own; the store has one once it holds enough sources. */
const SEARCH_FIELD_PATHS: ReadonlySet<string> = new Set(['/search', '/extensions']);

function focusSearchField(): boolean {
  const input = document.querySelector<HTMLInputElement>('[data-testid="search-input"]');
  if (input === null) return false;
  input.focus();
  return true;
}

/**
 * The shell's global shortcuts, owned by TanStack Hotkeys: Cmd/Ctrl+K palette
 * toggle, `/` search, `G` then L/D/S, and `?` shortcut help.
 *
 * Stores are read at the moment of the press, so opening the palette or a
 * dialog never re-binds a shortcut. The caller keys the component on the
 * route/runtime so navigation tears down and re-registers the bindings.
 */
export function useShellHotkeys({ runtime, pathname, navigate }: ShellHotkeysOptions): void {
  const goPressedAtRef = useRef<number | null>(null);
  const shellEnabled = !isReaderShortcutPath(pathname);

  const contextBlocked = (event: KeyboardEvent): boolean =>
    isShellShortcutContextBlocked({
      paletteOpen: useCommandPaletteStore.getState().isOpen,
      navSheetOpen: useLayoutStore.getState().navSheetOpen,
      modalOpen: isModalDialogOpen(),
      target: event.target,
    });

  const handlePaletteToggle = (event: KeyboardEvent): void => {
    if (isShellShortcutEventBlocked(event)) return;
    // The palette only exists where `CommandPalette` draws it (the tablet and
    // desktop layouts or the Electron app). Elsewhere the press must not arm
    // a hidden `isOpen` that pops the palette later, nor swallow the key.
    const paletteShown =
      runtime === 'electron' || useLayoutStore.getState().deviceLayout !== 'mobile';
    const palette = useCommandPaletteStore.getState();
    if (!paletteShown && !palette.isOpen) return;

    event.preventDefault();
    if (palette.isOpen) {
      palette.close();
    } else {
      palette.open();
    }
  };

  const handleSearch = (event: KeyboardEvent): void => {
    if (isShellShortcutEventBlocked(event)) return;
    if (contextBlocked(event)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isReaderShortcutPath(pathname)) return;

    event.preventDefault();
    if (SEARCH_FIELD_PATHS.has(pathname) && focusSearchField()) return;
    navigate('/search');
  };

  const handleHelp = (event: KeyboardEvent): void => {
    if (isShellShortcutEventBlocked(event)) return;
    if (contextBlocked(event)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isReaderShortcutPath(pathname)) return;

    event.preventDefault();
    useShortcutsHelpStore.getState().open();
  };

  const handleGoPrefix = (event: KeyboardEvent): void => {
    if (isShellShortcutEventBlocked(event)) return;
    if (
      contextBlocked(event) ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isReaderShortcutPath(pathname)
    ) {
      goPressedAtRef.current = null;
      return;
    }
    goPressedAtRef.current = Date.now();
  };

  const handleGoTarget =
    (to: '/library' | '/discover' | '/settings') =>
    (event: KeyboardEvent): void => {
      const armedAt = goPressedAtRef.current;
      goPressedAtRef.current = null;
      if (armedAt === null) return;
      if (Date.now() - armedAt > SHELL_GO_SEQUENCE_TIMEOUT_MS) return;
      if (isShellShortcutEventBlocked(event)) return;
      if (
        contextBlocked(event) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isReaderShortcutPath(pathname)
      ) {
        return;
      }
      event.preventDefault();
      navigate(to);
    };

  const definitions: readonly UseHotkeyDefinition[] = [
    {
      hotkey: PALETTE_TOGGLE_HOTKEY,
      callback: handlePaletteToggle,
      options: { ...MANUAL_HOTKEY_OPTIONS, requireReset: true },
    },
    {
      hotkey: SEARCH_HOTKEY,
      callback: handleSearch,
      options: { ...MANUAL_HOTKEY_OPTIONS, requireReset: true, enabled: shellEnabled },
    },
    {
      hotkey: HELP_HOTKEY,
      callback: handleHelp,
      options: { ...MANUAL_HOTKEY_OPTIONS, requireReset: true, enabled: shellEnabled },
    },
    {
      hotkey: GO_PREFIX_HOTKEY,
      callback: handleGoPrefix,
      options: { ...MANUAL_HOTKEY_OPTIONS, requireReset: true, enabled: shellEnabled },
    },
    ...GO_SEQUENCES.map(({ hotkey: sequence, to }) => ({
      hotkey: sequence,
      callback: handleGoTarget(to),
      options: {
        ...MANUAL_HOTKEY_OPTIONS,
        timeout: SHELL_GO_SEQUENCE_TIMEOUT_MS,
        enabled: shellEnabled,
      },
    })),
  ];

  useHotkeys(definitions);
}
