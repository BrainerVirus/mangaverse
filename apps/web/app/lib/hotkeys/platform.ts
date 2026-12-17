import { useSyncExternalStore } from 'react';
import { detectApplePlatform } from '@app/design-system';
import type { HotkeyPlatform } from '@tanstack/react-hotkeys';

interface NavigatorWithUserAgentData {
  readonly userAgentData?: { readonly platform?: string } | undefined;
}

/**
 * Maps the platform signals Kbd uses (detectApplePlatform, iPadOS included) to
 * TanStack Hotkeys' platform option. Non-Apple Windows and Linux stay distinct;
 * anything else is linux, which is also TanStack's server snapshot so SSR and
 * hydration agree on a non-Apple keyboard until the client swaps in.
 */
export function detectHotkeyPlatform(nav: Navigator | undefined): HotkeyPlatform {
  if (detectApplePlatform(nav)) return 'mac';
  if (nav === undefined) return 'linux';
  const platform =
    (nav as Navigator & NavigatorWithUserAgentData).userAgentData?.platform ?? nav.platform;
  const agent = nav.userAgent ?? '';
  return /win/i.test(platform) || /windows/i.test(agent) ? 'windows' : 'linux';
}

const noSubscription = (): (() => void) => () => {};
const readClient = (): HotkeyPlatform => detectHotkeyPlatform(globalThis.navigator);
// Mirrors useApplePlatform: the server renders the Windows/Linux (non-Apple)
// keyboard, then React swaps in the client's answer after hydration.
const readServer = (): HotkeyPlatform => 'linux';

/** Platform for TanStack Hotkeys, resolved the same way Kbd resolves `mod`. */
export function useHotkeyPlatform(): HotkeyPlatform {
  return useSyncExternalStore(noSubscription, readClient, readServer);
}
