import type { AppDrizzleDb } from '@app/db';
import { listInstalledExtensions } from '@app/db/browser/extensions';
import type { ProviderNetworkRegistration } from '@app/platform';

import {
  createAppPlatformAdapter,
  hasDesktopBridge,
} from '../features/diagnostics/create-app-platform-adapter.js';
import { feedback } from './app-feedback.js';

/**
 * Serializes allowlist syncs. The transport assigns each revision (main on
 * desktop, the page clock on web), so a renderer reload or a backward wall clock
 * cannot reuse a revision already fenced by a revoke.
 */
let queue: Promise<void> = Promise.resolve();

async function nextRevision(): Promise<number> {
  const result = await createAppPlatformAdapter().providerNetwork.nextRevision();
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
}

/**
 * Mirror the installed, enabled providers' declared domains into main as a full
 * snapshot. Main replaces its table with exactly this set, so a provider that was
 * disabled or uninstalled is removed even though this renderer remembers nothing
 * across a reload. Runs at startup and after every install, import, update, enable,
 * disable and uninstall. On the web the adapter replaces the page-held table the
 * browser transport enforces, so the same snapshot gates its requests. A failure
 * rejects: the transport keeps its previous table, so the caller must report it,
 * and the next sync (or the user's retry) sends the snapshot again.
 */
export function syncProviderNetworkAllowlist(db: AppDrizzleDb): Promise<void> {
  // Stamp inside the queue, and ask the transport: a snapshot queued behind a
  // revoke must carry a newer revision, or it fences the snapshot and the provider
  // stays blocked while the action reports success.
  const run = queue.then(async () => syncInstalledProviders(db, await nextRevision()));
  // A failed sync must not wedge the ones queued after it.
  queue = run.catch(() => undefined);
  return run;
}

/**
 * For an action that already succeeded (install, import, startup): run the sync
 * and, if it fails, tell the user with a retry instead of dropping the failure.
 * The transport keeps its previous table, so the new provider stays unreachable
 * until then.
 */
export function syncProviderNetworkAllowlistReported(db: AppDrizzleDb): Promise<void> {
  return syncProviderNetworkAllowlist(db).catch((error: unknown) => {
    feedback.onFailure(error, {
      source: 'provider-allowlist.sync',
      feedback: {
        surface: 'toast',
        message:
          'Provider network access could not be updated. Providers may not load until it is.',
      },
      onRetry: () => void syncProviderNetworkAllowlistReported(db),
    });
  });
}

/**
 * Remove one provider from the transport's table, then run `commit` (the disable
 * or uninstall). Both run in the sync queue, so no snapshot read before the
 * commit can land after the revoke and restore the provider, and the revoke's
 * revision fences any older one still on the wire. A failed revoke rejects before
 * `commit` runs: the provider stays visibly enabled until the user retries,
 * instead of looking disabled while the transport still allows it.
 */
export function revokeProviderNetworkAccess(
  providerId: string,
  commit: () => Promise<void>,
): Promise<void> {
  const run = queue.then(async () => {
    const revision = await nextRevision();
    const result = await createAppPlatformAdapter().providerNetwork.revokeProvider(
      providerId,
      revision,
    );
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    await commit();
  });
  queue = run.catch(() => undefined);
  return run;
}

async function syncInstalledProviders(db: AppDrizzleDb, revision: number): Promise<void> {
  const installed = await listInstalledExtensions(db);
  const desktop = hasDesktopBridge();
  const [
    { loadInstallLifecycles },
    { getBundledProviderManifest, registerInstalledRecipeProviders },
  ] = await Promise.all([
    import('@app/extensions/core/install-lifecycle'),
    import('./provider-registry.js'),
  ]);
  // A held or revoked row (S15) is left out like a disabled one: main drops it
  // and, per S14b, clears its partition and token slots. An unreadable trust
  // state leaves every recipe out (fail closed); the bundled provider stays.
  const lifecycles = await loadInstallLifecycles({ db }, installed);
  const refused = (entry: (typeof installed)[number]): boolean => {
    if (!lifecycles.ok) return entry.manifest.recipe !== undefined;
    const lifecycle = lifecycles.value.get(String(entry.id));
    return lifecycle !== undefined && lifecycle.refusal !== null;
  };
  const activeNonBundled = installed.filter((entry) => {
    if (!entry.enabled || refused(entry)) return false;
    const bundled = getBundledProviderManifest(String(entry.manifest.id));
    return bundled === undefined || entry.manifest.recipe !== undefined;
  });
  const needsPolicyCheck = activeNonBundled.some(
    (entry) => desktop || entry.manifest.recipe !== undefined,
  );
  const needsRecipeCheck = activeNonBundled.some((entry) => entry.manifest.recipe !== undefined);
  const [installPolicy, recipeCore] = await Promise.all([
    needsPolicyCheck ? import('@app/extensions/core/install-policy') : null,
    needsRecipeCheck ? import('@app/extensions/core') : null,
  ]);
  const snapshot: ProviderNetworkRegistration[] = [];
  const reviewed = await Promise.all(
    installed.map(async (entry) => {
      if (!entry.enabled || refused(entry)) return null;
      const id = String(entry.manifest.id);
      const bundled = getBundledProviderManifest(id);
      if (bundled !== undefined && entry.manifest.recipe === undefined) {
        return { manifest: bundled, digest: undefined as string | undefined };
      }
      if (!desktop && entry.manifest.recipe === undefined) return null;
      if (
        installPolicy !== null &&
        !installPolicy.validateManifestInstallPolicy(entry.manifest, undefined, entry.manifestUrl)
          .ok
      )
        return null;
      if (
        entry.manifest.recipe !== undefined &&
        recipeCore !== null &&
        !(await recipeCore.checkInstalledRecipe(entry)).ok
      )
        return null;
      return {
        manifest: entry.manifest,
        digest: entry.checksum ?? entry.manifest.checksum,
      };
    }),
  );
  const hasDesktopRecipe =
    desktop &&
    reviewed.some(
      (entry) =>
        entry !== null &&
        entry.manifest.recipe !== undefined &&
        (entry.manifest.network?.domains?.length ?? 0) > 0,
    );
  const validateRecipeDocument = hasDesktopRecipe
    ? (await import('@app/extensions-sdk/recipe/schema')).validateRecipeDocument
    : null;
  for (const reviewedEntry of reviewed) {
    if (reviewedEntry === null) continue;
    const { manifest, digest } = reviewedEntry;
    const domains = manifest.network?.domains;
    if (domains !== undefined && domains.length > 0) {
      const isBundled = manifest === getBundledProviderManifest(String(manifest.id));
      const webGateway =
        !desktop && lifecycles.ok
          ? lifecycles.value.get(String(manifest.id))?.webGateway
          : undefined;
      if (!desktop && !isBundled && !webGateway) continue;
      let transport: ProviderNetworkRegistration['transport'];
      if (validateRecipeDocument !== null && recipeCore !== null && manifest.recipe !== undefined) {
        const parsedRecipe = validateRecipeDocument(manifest.recipe);
        if (parsedRecipe.ok) transport = recipeCore.buildRecipeTransportPolicy(parsedRecipe.value);
      }
      snapshot.push({
        providerId: String(manifest.id),
        domains,
        approvedForWeb: isBundled || webGateway !== undefined,
        ...(webGateway ? { gateway: webGateway } : {}),
        // S14a: the reviewed gateway identity. The gateway independently verifies
        // version/digest against owner policy; this is a lookup key, not a grant.
        ...(isBundled
          ? {
              gateway: {
                version: manifest.version,
                ...(manifest.checksum !== undefined ? { digest: manifest.checksum } : {}),
              },
            }
          : {}),
        ...(digest !== undefined ? { digest } : {}),
        ...(transport !== undefined ? { transport } : {}),
      });
    }
  }

  const result = await createAppPlatformAdapter().providerNetwork.replaceProviders(
    snapshot,
    revision,
  );
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  // Also on the web: it rebuilds the typed refusals the provider seam reads.
  await registerInstalledRecipeProviders(db, installed);
}
