import { useMemo, type ReactNode } from 'react';
import {
  HotkeysProvider as TanStackHotkeysProvider,
  type HotkeyPlatform,
  type HotkeysProviderOptions,
} from '@tanstack/react-hotkeys';
import { useHotkeyPlatform } from './platform.js';

interface AppHotkeysProviderProps {
  readonly children: ReactNode;
  /** Pinned platform for tests; production uses the browser detection. */
  readonly platform?: HotkeyPlatform | undefined;
  /** Suspends document-level character key shortcuts for WCAG 2.1.4. */
  readonly suspendCharacterKeys?: boolean | undefined;
}

/**
 * The single app-wide TanStack Hotkeys provider, mounted once in ShellProviders.
 *
 * - `platform` uses the same Apple-vs-other detection as Kbd, mapped to
 *   `mac`/`windows`/`linux`; the server snapshot is `linux` (non-Apple), so SSR
 *   and hydration match and the client swaps after hydration via
 *   useSyncExternalStore, exactly like Kbd.
 * - `hotkey.ignoreDefaultPrevented` is on globally: an event another handler
 *   already prevented (such as a dialog's Escape) is never claimed by a
 *   global shortcut.
 */
export function HotkeysProvider({
  children,
  platform,
  suspendCharacterKeys,
}: AppHotkeysProviderProps) {
  const detectedPlatform = useHotkeyPlatform();
  const resolvedPlatform = platform ?? detectedPlatform;
  const defaultOptions = useMemo<HotkeysProviderOptions>(
    () => ({
      platform: resolvedPlatform,
      hotkey: { ignoreDefaultPrevented: true },
    }),
    [resolvedPlatform],
  );

  return (
    <TanStackHotkeysProvider
      defaultOptions={defaultOptions}
      {...(suspendCharacterKeys !== undefined ? { suspendCharacterKeys } : {})}
    >
      {children}
    </TanStackHotkeysProvider>
  );
}
