import type { AppResult } from '@app/shared';
import { createAppError, err, ok, withoutRecipeFields } from '@app/shared';
import type {
  ExtensionInstallMetadata,
  ExtensionInstallWarning,
  ProviderManifest,
} from '@app/shared';
import type { AppDrizzleDb } from '@app/db';
import {
  deleteInstalledExtension,
  listInstalledExtensions,
  upsertInstalledExtension,
} from '@app/db';

import { recordExtensionLog, recordProviderFailure } from './extension-logs.js';
import type { ExtensionCoreDependencies } from './confirm-install.js';
import { forgetInstallLifecycle, isBundledCodeInstall } from './install-lifecycle.js';
import { validateManifestInstallPolicy } from './install-policy.js';
import { checkInstalledRecipe } from './recipe-install.js';
import { forgetSourceStatus } from './source-status.js';

export async function listInstalledProviders(
  db: AppDrizzleDb,
): Promise<AppResult<readonly ExtensionInstallMetadata[]>> {
  try {
    const rows = await listInstalledExtensions(db);
    return ok(rows);
  } catch (e) {
    return err(
      createAppError({
        code: 'extensions.core.providers.list_failed',
        message: 'Could not list installed providers.',
        cause: e,
      }),
    );
  }
}

async function loadById(
  db: AppDrizzleDb,
  id: string,
): Promise<AppResult<ExtensionInstallMetadata>> {
  const list = await listInstalledExtensions(db);
  const found = list.find((x) => x.id === id);
  if (!found) {
    return err(
      createAppError({
        code: 'extensions.core.providers.not_found',
        message: 'Installed provider not found.',
        details: { id },
      }),
    );
  }
  return ok(found);
}

export async function disableInstalledProvider(
  id: string,
  deps: { readonly db: AppDrizzleDb },
): Promise<AppResult<void>> {
  const cur = await loadById(deps.db, id);
  if (!cur.ok) return err(cur.error);
  const next: ExtensionInstallMetadata = {
    ...cur.value,
    enabled: false,
    updatedAt: new Date().toISOString(),
  };
  return upsertInstalledExtension(deps.db, { ...next, ifUnchanged: cur.value });
}

export async function enableInstalledProvider(
  id: string,
  deps: ExtensionCoreDependencies,
): Promise<AppResult<void>> {
  const cur = await loadById(deps.db, id);
  if (!cur.ok) return err(cur.error);
  const { manifest, manifestUrl } = cur.value;
  const allowed =
    manifest.recipe === undefined
      ? validateManifestInstallPolicy(manifest, deps.policy, manifestUrl)
      : await checkInstalledRecipe(cur.value, deps.policy);
  if (!allowed.ok) return allowed;
  const next: ExtensionInstallMetadata = {
    ...cur.value,
    enabled: true,
    updatedAt: new Date().toISOString(),
  };
  return upsertInstalledExtension(deps.db, { ...next, ifUnchanged: cur.value });
}

export async function markProviderBroken(
  id: string,
  warning: ExtensionInstallWarning,
  deps: { readonly db: AppDrizzleDb },
): Promise<AppResult<void>> {
  const cur = await loadById(deps.db, id);
  if (!cur.ok) return err(cur.error);
  const next: ExtensionInstallMetadata = {
    ...cur.value,
    health: 'broken',
    enabled: false,
    warnings: [...cur.value.warnings, warning],
    updatedAt: new Date().toISOString(),
  };
  return upsertInstalledExtension(deps.db, { ...next, ifUnchanged: cur.value });
}

/**
 * Marks a provider unavailable after a structural runtime failure (a recipe
 * whose document no longer validates or parses). Unlike `markProviderBroken`
 * this keeps the user's enabled choice: the provider may recover with a fixed
 * recipe, and other providers are untouched. The failure is also logged so it
 * shows in the provider's activity.
 */
export async function markProviderUnavailable(
  id: string,
  error: unknown,
  deps: { readonly db: AppDrizzleDb },
): Promise<AppResult<void>> {
  const cur = await loadById(deps.db, id);
  if (!cur.ok) return err(cur.error);
  const next: ExtensionInstallMetadata = {
    ...cur.value,
    health: 'broken',
    updatedAt: new Date().toISOString(),
  };
  const write = await upsertInstalledExtension(deps.db, { ...next, ifUnchanged: cur.value });
  await recordProviderFailure(deps.db, { providerId: id, operation: 'health', error });
  return write;
}

export async function uninstallInstalledProvider(
  id: string,
  deps: { readonly db: AppDrizzleDb },
): Promise<AppResult<void>> {
  const cur = await loadById(deps.db, id);
  if (!cur.ok) {
    await recordProviderFailure(deps.db, {
      providerId: id,
      operation: 'uninstall',
      error: cur.error,
    });
    return err(cur.error);
  }
  await deleteInstalledExtension(deps.db, id);
  // Decline/hold and key provenance belong to the row; uninstall forgets them.
  // A bundled first-party provider also records uninstall intent so startup
  // seeding cannot resurrect it; non-bundled providers keep no intent.
  await forgetInstallLifecycle(deps.db, id, {
    bundled: isBundledCodeInstall(cur.value),
  });
  // The row is already gone; a leftover status must not turn that into a failure.
  await forgetSourceStatus(deps.db, id).catch(() => undefined);
  await recordExtensionLog(deps.db, {
    providerId: id,
    level: 'info',
    code: 'extensions.ops.uninstalled',
    message: 'Provider uninstalled.',
  });
  return ok(undefined);
}

export async function updateInstalledProviderManifest(
  id: string,
  manifest: ProviderManifest,
  deps: ExtensionCoreDependencies & { readonly reviewedInstall?: ExtensionInstallMetadata },
): Promise<AppResult<void>> {
  const cur =
    deps.reviewedInstall === undefined ? await loadById(deps.db, id) : ok(deps.reviewedInstall);
  if (!cur.ok) return err(cur.error);
  if (String(manifest.id) !== String(id)) {
    return err(
      createAppError({
        code: 'extensions.core.providers.manifest_id_mismatch',
        message: 'Manifest provider id must match the installed extension id.',
        details: { id, manifestId: String(manifest.id) },
      }),
    );
  }
  if (cur.value.manifest.recipe !== undefined) {
    return err(
      createAppError({
        code: 'extensions.core.providers.recipe_update_requires_review',
        message: 'Review and update this provider through recipe install.',
      }),
    );
  }
  const sanitized = withoutRecipeFields(manifest);
  const allowed = validateManifestInstallPolicy(sanitized, deps.policy, cur.value.manifestUrl);
  if (!allowed.ok) return allowed;
  const { checksum: _oldChecksum, ...base } = cur.value;
  const { manifestUrl: _declaredUrl, ...source } = sanitized.source;
  const next: ExtensionInstallMetadata = {
    ...base,
    manifest: {
      ...sanitized,
      source: {
        ...source,
        ...(base.manifestUrl !== undefined ? { manifestUrl: base.manifestUrl } : {}),
      },
    },
    sourceUrl: source.url,
    ...(sanitized.checksum !== undefined ? { checksum: sanitized.checksum } : {}),
    installedVersion: manifest.version,
    updatedAt: new Date().toISOString(),
    state: 'installed',
  };
  const write = await upsertInstalledExtension(deps.db, { ...next, ifUnchanged: cur.value });
  if (!write.ok) {
    await recordProviderFailure(deps.db, {
      providerId: id,
      operation: 'update',
      error: write.error,
    });
    return write;
  }
  await recordExtensionLog(deps.db, {
    providerId: id,
    level: 'info',
    code: 'extensions.ops.updated',
    message: `Updated provider to v${manifest.version}.`,
    details: { version: manifest.version },
  });
  return ok(undefined);
}
