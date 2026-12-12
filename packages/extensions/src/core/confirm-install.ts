import type { AppResult } from '@app/shared';
import { createAppError, err, ok, withoutRecipeFields } from '@app/shared';
import type { ExtensionInstallMetadata } from '@app/shared';
import { toExtensionInstallId } from '@app/shared';
import type { AppDrizzleDb } from '@app/db';
import { listInstalledExtensions, upsertInstalledExtension } from '@app/db';

import { matchesReviewedManifest, transitionExtensionInstall } from './install-session.js';
import type { ExtensionInstallSession } from './install-types.js';
import { recordExtensionLog, recordProviderFailure } from './extension-logs.js';
import { validateManifestInstallPolicy, type ExtensionInstallPolicy } from './install-policy.js';
import { validateManifestOrigin } from './manifest-fetch.js';
import { isPreparedRecipeManifest } from './prepare-install.js';

export interface ExtensionCoreDependencies {
  readonly db: AppDrizzleDb;
  readonly policy?: ExtensionInstallPolicy;
}

export async function confirmExtensionInstall(
  session: ExtensionInstallSession,
  deps: ExtensionCoreDependencies,
  enabled = true,
): Promise<AppResult<ExtensionInstallSession>> {
  if (session.step !== 'awaitingConfirmation' || !session.manifest || !session.source) {
    return err(
      createAppError({
        code: 'extensions.core.install.bad_state',
        message: 'Install must be awaiting confirmation with a resolved manifest.',
      }),
    );
  }

  if (!matchesReviewedManifest(session)) {
    return err(
      createAppError({
        code: 'extensions.core.install.review_changed',
        message: 'The manifest changed after review. Review it again before installing.',
      }),
    );
  }
  const origin = validateManifestOrigin(session.source.manifestUrl);
  if (!origin.ok) return origin;
  const isRecipe = isPreparedRecipeManifest(session.manifest);
  const sanitized = isRecipe ? session.manifest : withoutRecipeFields(session.manifest);
  const manifest = { ...sanitized, source: { ...sanitized.source, manifestUrl: origin.value } };
  const allowed = validateManifestInstallPolicy(manifest, deps.policy, origin.value);
  if (!allowed.ok) return allowed;
  const existing = (await listInstalledExtensions(deps.db)).find(
    (entry) => String(entry.id) === String(manifest.id),
  );
  if (existing !== undefined && (isRecipe || existing.manifest.recipe !== undefined)) {
    return err(
      createAppError({
        code: 'extensions.core.install.recipe_conflict',
        message: 'A provider already uses this ID. Review recipe updates in Install recipe.',
      }),
    );
  }
  if (session.source.kind === 'registry') {
    const registry = validateManifestOrigin(session.source.registryUrl);
    if (!registry.ok) return registry;
  }
  let next = transitionExtensionInstall(session, { type: 'confirm' });
  const now = new Date().toISOString();

  const metadata: ExtensionInstallMetadata = {
    id: toExtensionInstallId(String(manifest.id)),
    manifest,
    sourceUrl: manifest.source.url,
    manifestUrl: origin.value,
    ...(session.source.kind === 'registry' ? { registryUrl: session.source.registryUrl } : {}),
    ...(manifest.checksum !== undefined ? { checksum: manifest.checksum } : {}),
    installedVersion: manifest.version,
    enabled,
    installedAt: now,
    updatedAt: now,
    state: 'installed',
    health: 'ok',
    warnings: session.preview?.warnings ?? [],
  };

  const write = await upsertInstalledExtension(deps.db, {
    ...metadata,
    ifUnchanged: existing ?? null,
  });
  if (!write.ok) {
    await recordProviderFailure(deps.db, {
      providerId: metadata.id,
      operation: 'install',
      error: write.error,
    });
    next = transitionExtensionInstall(next, { type: 'installFailed', error: write.error });
    return err(write.error);
  }

  next = transitionExtensionInstall(next, { type: 'installSucceeded' });
  await recordExtensionLog(deps.db, {
    providerId: metadata.id,
    level: 'info',
    code: 'extensions.ops.installed',
    message: `Installed provider v${manifest.version}.`,
    details: { version: manifest.version },
  });
  return ok(next);
}
