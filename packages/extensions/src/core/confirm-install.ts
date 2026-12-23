import type { AppResult } from '@app/shared';
import { createAppError, err, ok, withoutRecipeFields } from '@app/shared';
import type { ExtensionInstallMetadata } from '@app/shared';
import { toExtensionInstallId } from '@app/shared';
import type { AppDrizzleDb } from '@app/db';
import { listInstalledExtensions, upsertInstalledExtension } from '@app/db';
import { validateRecipeDocument } from '@app/extensions-sdk';

import { matchesReviewedManifest, transitionExtensionInstall } from './install-session.js';
import type { ExtensionInstallSession } from './install-types.js';
import { recordExtensionLog, recordProviderFailure } from './extension-logs.js';
import {
  currentExtensionInstallPolicy,
  desktopOnlyError,
  validateManifestInstallPolicy,
  type ExtensionInstallPolicy,
} from './install-policy.js';
import { validateManifestOrigin } from './manifest-fetch.js';
import { isPreparedRecipeManifest } from './prepare-install.js';
import {
  loadTrustStateFor,
  saveTrustStateFor,
  withCatalogTrustLock,
  verificationOptionsFor,
} from './catalog-trust-store.js';
import { checkPublished, type SourceTrustDependencies } from './catalog/trust.js';
import { clearUninstallIntent } from './install-lifecycle.js';
import {
  verifyDescriptorAgainstRecipe,
  verifySignedRecipeDescriptor,
} from './registry-signatures.js';

export interface ExtensionCoreDependencies extends SourceTrustDependencies {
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
  if (session.signedDescriptor !== undefined) {
    const recipe = validateRecipeDocument(session.manifest?.recipe);
    if (!recipe.ok) return recipe;
    const trustContext = {
      db: deps.db,
      ...(deps.trustRoot !== undefined ? { trustRoot: deps.trustRoot } : {}),
      ...(deps.catalogKeys !== undefined ? { catalogKeys: deps.catalogKeys } : {}),
      ...(deps.now !== undefined ? { now: deps.now } : {}),
      ...(deps.subtle !== undefined ? { subtle: deps.subtle } : {}),
    };
    const descriptor = session.signedDescriptor;
    const trusted = await withCatalogTrustLock(deps.db, async () => {
      const stateResult = await loadTrustStateFor(trustContext);
      if (!stateResult.ok) return stateResult;
      const options = await verificationOptionsFor(trustContext, stateResult.value);
      if (!options.ok) return options;
      const published = checkPublished(descriptor, options.value.sources);
      if (!published.ok) return published;
      const verified = await verifySignedRecipeDescriptor(descriptor, options.value.options);
      if (!verified.ok) return verified;
      const agreement = await verifyDescriptorAgainstRecipe(
        verified.value.descriptor,
        recipe.value,
      );
      if (!agreement.ok) return agreement;
      return saveTrustStateFor(trustContext, verified.value.trustState);
    });
    if (!trusted.ok) return trusted;
  }
  const origin = validateManifestOrigin(session.source.manifestUrl);
  if (!origin.ok) return origin;
  const isRecipe = isPreparedRecipeManifest(session.manifest);
  const sanitized = isRecipe ? session.manifest : withoutRecipeFields(session.manifest);
  const manifest = { ...sanitized, source: { ...sanitized.source, manifestUrl: origin.value } };
  const allowed = validateManifestInstallPolicy(manifest, deps.policy, origin.value);
  if (!allowed.ok) return allowed;
  // This path records no key binding, so no recipe it installs can be approved for web.
  if (isRecipe && (deps.policy ?? currentExtensionInstallPolicy()).runtime === 'web') {
    return err(desktopOnlyError());
  }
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
  // A successful install of a previously removed provider clears its bundled
  // uninstall intent, so startup seeding may own it again.
  const cleared = await clearUninstallIntent(deps.db, String(manifest.id));
  if (!cleared.ok) return cleared;
  await recordExtensionLog(deps.db, {
    providerId: metadata.id,
    level: 'info',
    code: 'extensions.ops.installed',
    message: `Installed provider v${manifest.version}.`,
    details: { version: manifest.version },
  });
  return ok(next);
}
