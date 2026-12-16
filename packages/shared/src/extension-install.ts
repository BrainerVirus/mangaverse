import type { ProviderId } from './manga.js';
import type { ProviderManifest } from './provider.js';

declare const extensionInstallIdBrand: unique symbol;
export type ExtensionInstallId = string & {
  readonly [extensionInstallIdBrand]: typeof extensionInstallIdBrand;
};

export function toExtensionInstallId(id: string): ExtensionInstallId {
  return id as ExtensionInstallId;
}

export type ExtensionInstallState =
  | 'pending'
  | 'installing'
  | 'installed'
  | 'disabled'
  | 'failed'
  | 'uninstalled';

export type ExtensionHealthStatus = 'ok' | 'degraded' | 'broken' | 'unknown';

export interface ExtensionInstallWarning {
  readonly code: string;
  /** Core-owned English fallback for logs and hosts without a catalog. */
  readonly message: string;
  readonly severity?: 'info' | 'warning' | 'error';
  /**
   * Optional descriptor key for UI copy. When present, a surface with a catalog
   * renders localized text keyed by this code and `params`, falling back to
   * `message` for unknown keys.
   */
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, string | number | null>>;
}

export interface ExtensionRegistryEntry {
  readonly name: string;
  readonly registryUrl: string;
  readonly description?: string;
}

/** Longest public locator a backup source reference may carry. */
export const MAX_SOURCE_REFERENCE_LOCATOR_LENGTH = 2048;
/** Longest source-reference text field (provider name, publisher). */
export const MAX_SOURCE_REFERENCE_TEXT_LENGTH = 512;
/** Longest source-reference version string. */
export const MAX_SOURCE_REFERENCE_VERSION_LENGTH = 128;

/**
 * A reviewed, portable source reference. It is an export-device annotation that
 * tells restore preview which source a backup used so it can list it as needing
 * manual reinstall; restore never persists it or creates an install row. No
 * executable recipe, approval flag, enablement, health, warnings or private
 * locator travels with it (proposal §7).
 */
export interface ExtensionSourceReference {
  readonly providerId: ProviderId;
  readonly name: string;
  readonly version: string;
  readonly publisher?: string;
  readonly sourceUrl?: string;
  /** True when the installed source carried executable recipe content that was omitted. */
  readonly hasRecipe?: boolean;
}

/**
 * Keeps only a locator that is safe to write into a backup: an http(s)
 * origin-root homepage with no username/password, query, fragment or path.
 * Anything else (a signed URL, a credentialed manifest URL, a deeper or
 * internal path) is omitted rather than exported.
 */
export function publicSourceLocator(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (value.length === 0 || value.length > MAX_SOURCE_REFERENCE_LOCATOR_LENGTH) return undefined;
  const url = URL.parse(value);
  if (url === null) return undefined;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  if (url.search !== '' || url.hash !== '') return undefined;
  // Only an origin-root homepage counts as a known-public locator: a deeper
  // path can itself carry a private or signed locator, so it is omitted.
  if (url.pathname !== '/') return undefined;
  return url.origin;
}

/**
 * Projects a live install record into the safe reference section written by v5.
 * Only the manifest's declared public source URL is eligible; manifest/registry
 * locators are omitted, and every authority/local field is dropped.
 */
export function toExtensionSourceReference(
  metadata: ExtensionInstallMetadata,
): ExtensionSourceReference {
  const manifest = metadata.manifest;
  const sourceUrl = publicSourceLocator(manifest.source.url);
  const publisher =
    manifest.source.publisher !== undefined && manifest.source.publisher.trim() !== ''
      ? manifest.source.publisher
      : undefined;
  return {
    providerId: manifest.id,
    name: manifest.name,
    version: manifest.version,
    ...(publisher !== undefined ? { publisher } : {}),
    ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    ...(manifest.recipe !== undefined ? { hasRecipe: true } : {}),
  };
}

export interface ExtensionInstallMetadata {
  readonly id: ExtensionInstallId;
  readonly manifest: ProviderManifest;
  readonly sourceUrl: string;
  /** Manifest URL the install was fetched from; absent for bundled providers. */
  readonly manifestUrl?: string;
  readonly registryUrl?: string;
  readonly checksum?: string;
  readonly installedVersion: string;
  readonly enabled: boolean;
  readonly installedAt: string;
  readonly updatedAt?: string;
  readonly state: ExtensionInstallState;
  readonly health: ExtensionHealthStatus;
  readonly warnings: readonly ExtensionInstallWarning[];
}
