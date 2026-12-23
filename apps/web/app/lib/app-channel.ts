import type { DesktopPlatformBridge } from '@app/platform';
import { releaseChannelOf, type ReleaseChannel } from '@app/shared';

// Baked by vite.config.ts; absent under Vitest, which runs without that config.
declare const __MANGAVERSE_APP_VERSION__: string | undefined;
declare const __MANGAVERSE_CHANNEL__: `mangaverse-channel:${ReleaseChannel}` | undefined;

const BUILD_VERSION =
  typeof __MANGAVERSE_APP_VERSION__ === 'string' ? __MANGAVERSE_APP_VERSION__ : '0.0.0';
// Split at run time, so the whole mark stays in the bundle for check-deploy-config.mjs.
const BUILD_CHANNEL: ReleaseChannel =
  typeof __MANGAVERSE_CHANNEL__ === 'string' &&
  __MANGAVERSE_CHANNEL__.split(':').at(-1) === 'nightly'
    ? 'nightly'
    : 'stable';

function desktopVersion(): string | undefined {
  return (globalThis as { mangaversePlatform?: DesktopPlatformBridge }).mangaversePlatform
    ?.appVersion;
}

/** The running app's version: the packaged app's own on desktop, this build's on web. */
export function currentAppVersion(): string {
  return desktopVersion() ?? BUILD_VERSION;
}

/** Desktop reads its channel from the installed version; the web channel is fixed at build time. */
export function currentAppChannel(): ReleaseChannel {
  const version = desktopVersion();
  return version === undefined ? BUILD_CHANNEL : releaseChannelOf(version);
}
