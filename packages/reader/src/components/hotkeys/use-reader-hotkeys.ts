import { useHotkeys, type HotkeyChord, type HotkeyCommonOptions } from '@tanstack/react-hotkeys';

interface ReaderHotkeyDefinition {
  readonly hotkey: string;
  readonly callback: (event: KeyboardEvent) => void;
  readonly enabled?: boolean | undefined;
}

/**
 * Options for a reader binding whose callback owns every guard and calls
 * `preventDefault()` only after deciding to act:
 *
 * - `ignoreInputs: false` hands every key press to the callback so the reader
 *   keeps its exact editable/button/modal/IME target rules instead of the
 *   library's input heuristics.
 * - `preventDefault` and `stopPropagation` are off because TanStack applies
 *   them before the callback runs.
 * - `ignoreDefaultPrevented: true` makes standalone use match the app
 *   provider's `hotkey.ignoreDefaultPrevented` default.
 * - `requireReset: false` keeps held-key auto-repeat for page turns.
 */
export const READER_HOTKEY_OPTIONS = {
  ignoreInputs: false,
  preventDefault: false,
  stopPropagation: false,
  ignoreDefaultPrevented: true,
  requireReset: false,
} as const satisfies HotkeyCommonOptions;

/**
 * Registers the reader's resolved bindings through TanStack Hotkeys.
 * `useHotkeys` works with or without an outer `HotkeysProvider`: inside the
 * web shell it inherits the provider's detected platform; standalone mounts
 * fall back to TanStack's own platform detection.
 */
export function useReaderHotkeys(definitions: readonly ReaderHotkeyDefinition[]): void {
  useHotkeys(
    definitions.map((definition) => ({
      // Chord strings are built from validated shared bindings; TanStack's
      // chord-string union cannot enumerate every recorded layout key.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the chord string comes from shared binding validation and is parsed by TanStack at registration
      hotkey: definition.hotkey as HotkeyChord,
      callback: definition.callback,
      options: {
        ...READER_HOTKEY_OPTIONS,
        enabled: definition.enabled ?? true,
      },
    })),
  );
}
