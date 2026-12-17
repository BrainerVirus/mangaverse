import { hotkey, useHotkey } from '../../lib/hotkeys/index.js';
import {
  isModalDialogOpen,
  isShellShortcutContextBlocked,
  isSidebarToggleShortcut,
} from '../../lib/shell-shortcuts.js';
import { useCommandPaletteStore } from '../../stores/useCommandPaletteStore.js';
import { useLayoutStore } from '../../stores/useLayoutStore.js';

/**
 * Mod+B resolves to Command+B on macOS and Control+B elsewhere. The explicit
 * alternates keep #698's matrix (Meta+B, Ctrl+B, or both, on every platform)
 * identical; resolveHotkeys dedupes the chord each platform shares with Mod+B.
 */
const SIDEBAR_TOGGLE_HOTKEY = hotkey({
  default: 'Mod+B',
  alternates: ['Meta+B', 'Control+B', 'Control+Meta+B'],
});

/**
 * The shell's Cmd/Ctrl+B sidebar shortcut, owned by TanStack Hotkeys.
 *
 * The callback repeats the pure shell-shortcut guards before acting so the
 * binding preserves #698 exactly: bare Meta/Ctrl chords only, no repeat, IME,
 * composition or already-prevented events, and never while a field, palette,
 * nav sheet or modal dialog/alertdialog owns the keyboard. TanStack's
 * `ignoreInputs: 'auto'` lets Ctrl/Meta chords through inputs, so the editable
 * target check in isShellShortcutContextBlocked is the load-bearing guard.
 *
 * `preventDefault` and `stopPropagation` are disabled on the binding because
 * TanStack applies them before the callback runs; the event is prevented only
 * after the guards pass and the toggle actually happens.
 */
export function useSidebarToggleHotkey(): void {
  const toggleSidebar = useLayoutStore((state) => state.toggleSidebar);

  useHotkey(
    SIDEBAR_TOGGLE_HOTKEY,
    (event) => {
      if (!isSidebarToggleShortcut(event)) return;
      if (
        isShellShortcutContextBlocked({
          paletteOpen: useCommandPaletteStore.getState().isOpen,
          navSheetOpen: useLayoutStore.getState().navSheetOpen,
          modalOpen: isModalDialogOpen(),
          target: event.target,
        })
      ) {
        return;
      }
      event.preventDefault();
      toggleSidebar();
    },
    {
      preventDefault: false,
      stopPropagation: false,
      requireReset: true,
    },
  );
}
