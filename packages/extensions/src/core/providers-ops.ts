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
  return upsertInstalledExtension(deps.db, next);
}

export async function enableInstalledProvider(
  id: string,
  deps: { readonly db: AppDrizzleDb },
): Promise<AppResult<void>> {
  const cur = await loadById(deps.db, id);
  if (!cur.ok) return err(cur.error);
  const next: ExtensionInstallMetadata = {
    ...cur.value,
    enabled: true,
    updatedAt: new Date().toISOString(),
  };
  return upsertInstalledExtension(deps.db, next);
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
  return upsertInstalledExtension(deps.db, next);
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
  const write = await upsertInstalledExtension(deps.db, next);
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
  deps: { readonly db: AppDrizzleDb },
): Promise<AppResult<void>> {
  const cur = await loadById(deps.db, id);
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
  const next: ExtensionInstallMetadata = {
    ...cur.value,
    // A manifest update never adds recipe fields; only the recipe path owns them.
    manifest: withoutRecipeFields(manifest),
    installedVersion: manifest.version,
    updatedAt: new Date().toISOString(),
    state: 'installed',
  };
  const write = await upsertInstalledExtension(deps.db, next);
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
