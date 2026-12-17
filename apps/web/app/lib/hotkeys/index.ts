export { HotkeysProvider } from './provider.js';
export { detectHotkeyPlatform, useHotkeyPlatform } from './platform.js';
export { MANUAL_HOTKEY_OPTIONS } from './bindings.js';
export {
  hotkey,
  HotkeyManager,
  useHotkey,
  useHotkeyRecorder,
  useHotkeys,
} from '@tanstack/react-hotkeys';
export type { HotkeyPlatform, UseHotkeyDefinition } from '@tanstack/react-hotkeys';
export { recordedHotkeyToKeyboardShortcut } from './recorder.js';
