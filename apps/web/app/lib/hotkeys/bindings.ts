import type { HotkeyCommonOptions } from '@tanstack/react-hotkeys';

/**
 * Options for a binding whose callback owns its guards and calls
 * `preventDefault()` only after deciding to act.
 *
 * `ignoreInputs: false` hands every key press to the callback so it can apply
 * the app's exact editable/overlay context rules instead of the library's
 * input heuristics. `preventDefault` and `stopPropagation` are off because
 * TanStack applies them before the callback runs; the callback prevents the
 * event only when it handles it, and leaves propagation alone. Chord bindings
 * add `requireReset: true` so held-key repeats never re-trigger; sequences add
 * their `timeout`.
 */
export const MANUAL_HOTKEY_OPTIONS = {
  ignoreInputs: false,
  preventDefault: false,
  stopPropagation: false,
} as const satisfies HotkeyCommonOptions;
