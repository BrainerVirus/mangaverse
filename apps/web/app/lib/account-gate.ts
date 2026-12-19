import { readSyncConfig } from '../features/sync/config.js';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';

/**
 * The static SPA build is used twice: for the Electron renderer, where the `done` routing
 * hint is baked in, and for the served web artifact (`MANGAVERSE_WEB_STATIC=1`), where the
 * web account gate must win the first paint. `MANGAVERSE_STATIC_SHELL` is set for both;
 * `MANGAVERSE_WEB_STATIC` only for the web one. Neither exists in the browser, where the
 * preload bridge identifies the Electron renderer once it runs.
 */
const BUILD_ENV: Readonly<Record<string, string | undefined>> | undefined =
  typeof process === 'undefined' ? undefined : process.env;
const STATIC_SHELL_PRERENDER =
  BUILD_ENV?.['MANGAVERSE_STATIC_SHELL'] === '1' && BUILD_ENV['MANGAVERSE_WEB_STATIC'] !== '1';

/** The document-level bridge the Electron preload installs before the app boots. */
function isDesktopShell(): boolean {
  return STATIC_SHELL_PRERENDER || hasDesktopBridge();
}

/**
 * The account gate is a web rule: Electron keeps its account-free app. A build
 * without sync configured has no sign-in path at all, so gating it would only
 * brick the app; such builds keep the previous local-only onboarding routing.
 */
export function accountGateRequired(): boolean {
  return !isDesktopShell() && readSyncConfig() !== null;
}
