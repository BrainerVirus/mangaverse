import type { ReleaseChannel } from '@app/shared';

let webAppVersion: string | undefined;
let appChannel: ReleaseChannel = 'stable';

/** The app names its own channel once at startup; only that channel's catalogue is read. */
export function setAppChannel(channel: ReleaseChannel): void {
  appChannel = channel;
}

export function getAppChannel(): ReleaseChannel {
  return appChannel;
}

/** The web app names its build's version once at startup; desktop reads the preload bridge. */
export function setWebAppVersion(version: string | undefined): void {
  webAppVersion = version;
}

export function getWebAppVersion(): string | undefined {
  return webAppVersion;
}

/** A compatibility bound: numeric dot-separated segments only. */
export function parseVersion(version: string): readonly number[] | undefined {
  if (!/^\d+(?:\.\d+)*$/.test(version)) return undefined;
  const parts = version.split('.').map(Number);
  return parts.every(Number.isSafeInteger) ? parts : undefined;
}

/**
 * The running app's version. A prerelease counts as the release it leads to: a
 * `0.2.2-nightly.*` build must install a source that needs 0.2.2, because sources are
 * proven on nightly before that release exists.
 */
export function parseHostVersion(version: string): readonly number[] | undefined {
  return parseVersion(version.replace(/-[0-9A-Za-z.-]+$/, ''));
}

/** Missing segments count as zero. */
export function compareVersions(a: readonly number[], b: readonly number[]): number {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const partA = a[i] ?? 0;
    const partB = b[i] ?? 0;
    if (partA < partB) return -1;
    if (partA > partB) return 1;
  }
  return 0;
}

/** Undefined when either version cannot be read. */
export function hostVersionAtLeast(host: string, minimum: string): boolean | undefined {
  const hostParts = parseHostVersion(host);
  const minimumParts = parseVersion(minimum);
  if (hostParts === undefined || minimumParts === undefined) return undefined;
  return compareVersions(hostParts, minimumParts) >= 0;
}
