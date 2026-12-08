import type { AppDrizzleDb } from '@app/db';
import { listInstalledExtensions, upsertInstalledExtension } from '@app/db';
import type { AppResult, ExtensionInstallMetadata, ProviderContentFlags } from '@app/shared';
import { createAppError, err, ok, toExtensionInstallId, withoutRecipeFields } from '@app/shared';
import type { Recipe, RecipeOperationName } from '@app/extensions-sdk';
import { parseRecipeDocument, validateRecipeDocument } from '@app/extensions-sdk';

import { recordExtensionLog, recordProviderFailure } from './extension-logs.js';
import { fetchManifestFromUrl } from './manifest-fetch.js';
import type { ExtensionFetchEnvironment } from './manifest-fetch.js';
import {
  buildRecipeUpdateDiff,
  recipeChecksum,
  recipeToManifest,
  type RecipeUpdateDiff,
} from './recipe-manifest.js';

export interface RecipeInstallReview {
  /** `update` when a recipe with this id is already installed. */
  readonly state: 'install' | 'update';
  readonly recipe: Recipe;
  readonly providerId: string;
  readonly name: string;
  readonly version: string;
  readonly previousVersion: string | null;
  readonly sourceUrl: string;
  /** SHA-256 of the canonical document; integrity only, not authenticity. */
  readonly checksum: string;
  readonly domains: readonly string[];
  readonly languages: readonly string[];
  readonly contentFlags: ProviderContentFlags;
  readonly capabilities: readonly RecipeOperationName[];
  /** The current web approval for an update; false for a first install. */
  readonly approvedForWeb: boolean;
  /** Present for an update; null for a first install. */
  readonly update: RecipeUpdateDiff | null;
}

export type RecipeInstallInput =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'document'; readonly document: unknown };

export interface RecipeInstallDependencies {
  readonly db: AppDrizzleDb;
}

function identify(input: RecipeInstallInput): AppResult<Recipe> {
  if (input.kind === 'text') return parseRecipeDocument(input.text);
  return validateRecipeDocument(input.document);
}

async function buildReview(
  recipe: Recipe,
  deps: RecipeInstallDependencies,
): Promise<AppResult<RecipeInstallReview>> {
  const [checksum, installed] = await Promise.all([
    recipeChecksum(recipe),
    listInstalledExtensions(deps.db),
  ]);
  const existing = installed.find((entry) => String(entry.manifest.id) === recipe.id);

  let previous: Recipe | null = null;
  if (existing !== undefined) {
    if (existing.manifest.recipe === undefined) {
      return err(
        createAppError({
          code: 'extensions.recipe.install.id_conflict',
          message: `A code provider already uses the id "${recipe.id}".`,
          details: { id: recipe.id },
        }),
      );
    }
    const previousResult = validateRecipeDocument(existing.manifest.recipe);
    if (!previousResult.ok) {
      return err(
        createAppError({
          code: 'extensions.recipe.install.previous_invalid',
          message: 'The installed recipe is no longer valid, so it cannot be updated safely.',
          details: { id: recipe.id },
        }),
      );
    }
    previous = previousResult.value;
  }

  return ok({
    state: previous === null ? 'install' : 'update',
    recipe,
    providerId: recipe.id,
    name: recipe.name,
    version: recipe.version,
    previousVersion: previous?.version ?? null,
    sourceUrl: recipe.source,
    checksum,
    domains: recipe.domains,
    languages: recipe.languages,
    contentFlags: recipe.contentFlags,
    capabilities: recipe.capabilities,
    approvedForWeb: existing?.manifest.approvedForWeb === true,
    update: previous === null ? null : buildRecipeUpdateDiff(previous, recipe),
  });
}

/**
 * Validates an untrusted recipe and builds the review screen data. Nothing is
 * written: the user must confirm, and an update must be read as a diff first.
 */
export function prepareRecipeInstall(
  input: RecipeInstallInput,
  deps: RecipeInstallDependencies,
): Promise<AppResult<RecipeInstallReview>> {
  const parsed = identify(input);
  if (!parsed.ok) return Promise.resolve(err(parsed.error));
  return buildReview(parsed.value, deps);
}

/**
 * Fetches a recipe document through the same validated, size-bounded transport
 * the app uses for manifests. The renderer never fetches it directly.
 */
export async function prepareRecipeInstallFromUrl(
  url: string,
  environment: ExtensionFetchEnvironment,
  deps: RecipeInstallDependencies,
): Promise<AppResult<RecipeInstallReview>> {
  const fetched = await fetchManifestFromUrl(url, environment, 'recipe');
  if (!fetched.ok) return fetched;
  return prepareRecipeInstall({ kind: 'document', document: fetched.value.json }, deps);
}

/**
 * Writes the confirmed recipe as a normal install record. An update keeps the
 * existing enabled/health state and install time; only the recipe, manifest,
 * checksum and version move.
 */
export async function confirmRecipeInstall(
  review: RecipeInstallReview,
  options: { readonly approvedForWeb: boolean },
  deps: RecipeInstallDependencies,
): Promise<AppResult<void>> {
  const [checksum, installed] = await Promise.all([
    recipeChecksum(review.recipe),
    listInstalledExtensions(deps.db),
  ]);
  if (checksum !== review.checksum) {
    return err(
      createAppError({
        code: 'extensions.recipe.install.checksum_changed',
        message: 'The recipe changed after review. Review it again before installing.',
        details: { providerId: review.providerId },
      }),
    );
  }

  const manifest = recipeToManifest(review.recipe, {
    approvedForWeb: options.approvedForWeb,
    checksum,
  });
  const existing = installed.find((entry) => String(entry.manifest.id) === review.providerId);
  const now = new Date().toISOString();

  const metadata: ExtensionInstallMetadata =
    existing === undefined
      ? {
          id: toExtensionInstallId(review.providerId),
          manifest,
          sourceUrl: review.sourceUrl,
          checksum,
          installedVersion: review.version,
          enabled: true,
          installedAt: now,
          updatedAt: now,
          state: 'installed',
          health: 'ok',
          warnings: [],
        }
      : {
          ...existing,
          // A remote/code manifest could theoretically carry stale recipe fields;
          // the recipe path owns them now.
          manifest: { ...withoutRecipeFields(existing.manifest), ...manifest },
          sourceUrl: review.sourceUrl,
          checksum,
          installedVersion: review.version,
          updatedAt: now,
          state: 'installed',
          health: 'ok',
        };

  const write = await upsertInstalledExtension(deps.db, metadata);
  if (!write.ok) {
    await recordProviderFailure(deps.db, {
      providerId: review.providerId,
      operation: review.state === 'update' ? 'update' : 'install',
      error: write.error,
    });
    return write;
  }

  await recordExtensionLog(deps.db, {
    providerId: review.providerId,
    level: 'info',
    code: review.state === 'update' ? 'extensions.ops.updated' : 'extensions.ops.installed',
    message:
      review.state === 'update'
        ? `Updated recipe to v${review.version}.`
        : `Installed recipe v${review.version}.`,
    details: { version: review.version, checksum },
  });
  return ok(undefined);
}

/** The installed recipe document for a provider, re-validated, or null. */
export function installedRecipe(metadata: ExtensionInstallMetadata): Recipe | null {
  if (metadata.manifest.recipe === undefined) return null;
  const parsed = validateRecipeDocument(metadata.manifest.recipe);
  return parsed.ok ? parsed.value : null;
}
