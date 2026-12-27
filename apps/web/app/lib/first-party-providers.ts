import type { AppDrizzleDb } from '@app/db/browser';
import { listInstalledExtensions, upsertInstalledExtension } from '@app/db/browser/extensions';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex/manifest';
import {
  providerNetworkDomains,
  toExtensionInstallId,
  type ExtensionInstallMetadata,
  type ProviderManifest,
} from '@app/shared';

const FIRST_PARTY_MANIFESTS: readonly ProviderManifest[] = [MANGADEX_MANIFEST];

function sameDomains(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  const a = [...(left ?? [])].sort();
  const b = [...(right ?? [])].sort();
  return a.length === b.length && a.every((domain, index) => domain === b[index]);
}

/**
 * Refresh bundled installs when their version, checksum, domains or gateway
 * approval changes. Startup registers network access from the stored copy.
 */
function needsRefresh(existing: ExtensionInstallMetadata, bundled: ProviderManifest): boolean {
  return (
    existing.installedVersion !== bundled.version ||
    existing.manifest.checksum !== bundled.checksum ||
    (existing.manifest.approvedForWeb === true) !== (bundled.approvedForWeb === true) ||
    !sameDomains(providerNetworkDomains(existing.manifest), providerNetworkDomains(bundled))
  );
}

/**
 * Registers bundled first-party providers on app start.
 *
 * Unlike community installs this needs no network fetch — the manifest ships
 * with the app — and it never re-enables a provider the user disabled: an
 * existing entry only gets its manifest content and version refreshed. A
 * provider the user explicitly uninstalled has durable intent recorded in the
 * device lifecycle state and is skipped here, including across app upgrades.
 */
export async function installFirstPartyProviders(
  db: AppDrizzleDb,
  manifests: readonly ProviderManifest[] = FIRST_PARTY_MANIFESTS,
): Promise<void> {
  const { loadUninstallIntentProviderIds } = await import('@app/extensions/core/install-lifecycle');
  const intents = await loadUninstallIntentProviderIds(db);
  // An unreadable lifecycle store must not hide the bundled provider: the same
  // fail-open posture the S15 seam keeps for non-recipe providers.
  const uninstalled = intents.ok ? intents.value : new Set<string>();
  const installed = await listInstalledExtensions(db);
  const now = new Date().toISOString();

  for (const manifest of manifests) {
    const providerId = String(manifest.id);
    if (uninstalled.has(providerId)) {
      continue;
    }
    const existing = installed.find((entry) => String(entry.manifest.id) === providerId);

    if (existing !== undefined && !needsRefresh(existing, manifest)) {
      continue;
    }

    const metadata: ExtensionInstallMetadata =
      existing !== undefined
        ? {
            ...existing,
            manifest,
            installedVersion: manifest.version,
            updatedAt: now,
          }
        : {
            id: toExtensionInstallId(providerId),
            manifest,
            sourceUrl: manifest.source.url,
            installedVersion: manifest.version,
            enabled: true,
            installedAt: now,
            updatedAt: now,
            state: 'installed',
            health: 'ok',
            warnings: [],
          };

    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- ruling web-sequential-first-party-writes: these upserts share one sql.js handle, so they must not interleave, and a failed upsert stops the loop before the next manifest runs. Widen to Promise.all only if a manifest list that large ever lands.
    const result = await upsertInstalledExtension(db, metadata);
    if (!result.ok) {
      throw new Error(result.error.message);
    }
  }
}
