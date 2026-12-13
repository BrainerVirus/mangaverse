import type { AppDrizzleDb } from '@app/db';
import { listInstalledExtensions, upsertInstalledExtension } from '@app/db';
import type { AppResult, ExtensionInstallMetadata, ProviderContentFlags } from '@app/shared';
import { createAppError, err, ok, toExtensionInstallId } from '@app/shared';
import type { Recipe, RecipeOperationName } from '@app/extensions-sdk';
import { parseRecipeDocument, validateRecipeDocument } from '@app/extensions-sdk';

import { recordExtensionLog, recordProviderFailure } from './extension-logs.js';
import { fetchManifestFromUrl, validateManifestOrigin } from './manifest-fetch.js';
import type { ExtensionFetchEnvironment } from './manifest-fetch.js';
import {
  currentExtensionInstallPolicy,
  validateManifestInstallPolicy,
  validateRecipeRuntime,
  type ExtensionInstallPolicy,
} from './install-policy.js';
import {
  buildRecipeUpdateDiff,
  canonicalDocumentJson,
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
  /** Null means this recipe must be updated manually. */
  readonly manifestUrl: string | null;
  /** SHA-256 of the canonical document; integrity only, not authenticity. */
  readonly checksum: string;
  readonly domains: readonly string[];
  /** The permissions the manifest built from this recipe will carry (`recipeToManifest`). */
  readonly permissions: readonly string[];
  readonly languages: readonly string[];
  readonly contentFlags: ProviderContentFlags;
  readonly capabilities: readonly RecipeOperationName[];
  /** Present for an update; null for a first install. */
  readonly update: RecipeUpdateDiff | null;
}

export type RecipeInstallInput =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'document'; readonly document: unknown };

export interface RecipeInstallDependencies {
  readonly db: AppDrizzleDb;
  readonly policy?: ExtensionInstallPolicy;
}

const reviews = new WeakMap<
  RecipeInstallReview,
  {
    readonly checksum: string;
    readonly manifestUrl: string | null;
    readonly previous: string;
  }
>();

function installSnapshot(entry: ExtensionInstallMetadata | undefined): string {
  if (entry === undefined) return '';
  return canonicalDocumentJson({
    manifest: entry.manifest,
    manifestUrl: entry.manifestUrl,
    checksum: entry.checksum,
    installedAt: entry.installedAt,
  });
}

function identify(input: RecipeInstallInput): AppResult<Recipe> {
  if (input.kind === 'text') return parseRecipeDocument(input.text);
  return validateRecipeDocument(input.document);
}

async function buildReview(
  recipe: Recipe,
  deps: RecipeInstallDependencies,
  manifestUrl: string | null,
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

  const manifest = recipeToManifest(recipe, { checksum });
  const policy = validateManifestInstallPolicy(manifest, deps.policy, manifestUrl ?? undefined);
  if (!policy.ok) return policy;

  const review: RecipeInstallReview = {
    state: previous === null ? 'install' : 'update',
    recipe,
    providerId: recipe.id,
    name: recipe.name,
    version: recipe.version,
    previousVersion: previous?.version ?? null,
    sourceUrl: recipe.source,
    manifestUrl,
    checksum,
    domains: recipe.domains,
    permissions: manifest.permissions,
    languages: recipe.languages,
    contentFlags: recipe.contentFlags,
    capabilities: recipe.capabilities,
    update: previous === null ? null : buildRecipeUpdateDiff(previous, recipe),
  };
  reviews.set(review, { checksum, manifestUrl, previous: installSnapshot(existing) });
  return ok(review);
}

/**
 * Validates an untrusted recipe and builds the review screen data. Nothing is
 * written: the user must confirm, and an update must be read as a diff first.
 */
export function prepareRecipeInstall(
  input: RecipeInstallInput,
  deps: RecipeInstallDependencies,
): Promise<AppResult<RecipeInstallReview>> {
  const runtime = validateRecipeRuntime(deps.policy ?? currentExtensionInstallPolicy());
  if (!runtime.ok) return Promise.resolve(runtime);
  const parsed = identify(input);
  if (!parsed.ok) return Promise.resolve(err(parsed.error));
  return buildReview(parsed.value, deps, null);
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
  const runtime = validateRecipeRuntime(deps.policy ?? currentExtensionInstallPolicy());
  if (!runtime.ok) return runtime;
  const origin = validateManifestOrigin(url);
  if (!origin.ok) return origin;
  const fetched = await fetchManifestFromUrl(origin.value, environment, 'recipe');
  if (!fetched.ok) return fetched;
  const parsed = validateRecipeDocument(fetched.value.json);
  if (!parsed.ok) return parsed;
  return buildReview(parsed.value, deps, origin.value);
}

/**
 * Writes the confirmed recipe as a normal install record. An update keeps the
 * existing enabled choice and install time; a newly reviewed recipe clears
 * a previous broken health state.
 */
export async function confirmRecipeInstall(
  review: RecipeInstallReview,
  deps: RecipeInstallDependencies,
): Promise<AppResult<void>> {
  const runtime = validateRecipeRuntime(deps.policy ?? currentExtensionInstallPolicy());
  if (!runtime.ok) return runtime;
  const parsed = validateRecipeDocument(review.recipe);
  if (!parsed.ok) return parsed;
  const recipe = parsed.value;
  const [checksum, installed] = await Promise.all([
    recipeChecksum(recipe),
    listInstalledExtensions(deps.db),
  ]);
  const expected = reviews.get(review);
  if (
    expected === undefined ||
    checksum !== expected.checksum ||
    checksum !== review.checksum ||
    expected.manifestUrl !== review.manifestUrl
  ) {
    return err(
      createAppError({
        code: 'extensions.recipe.install.checksum_changed',
        message: 'The recipe changed after review. Review it again before installing.',
        details: { providerId: review.providerId },
      }),
    );
  }

  const manifest = recipeToManifest(recipe, {
    checksum,
    ...(expected.manifestUrl === null ? {} : { manifestUrl: expected.manifestUrl }),
  });
  const policy = validateManifestInstallPolicy(
    manifest,
    deps.policy,
    expected.manifestUrl ?? undefined,
  );
  if (!policy.ok) return policy;
  const existing = installed.find((entry) => String(entry.id) === recipe.id);
  if (installSnapshot(existing) !== expected.previous) {
    return err(
      createAppError({
        code: 'db.extensions.stale_review',
        message: 'The installed provider changed. Review the recipe again before installing.',
      }),
    );
  }
  const updating = existing !== undefined;
  const now = new Date().toISOString();
  const metadata: ExtensionInstallMetadata = {
    id: toExtensionInstallId(recipe.id),
    manifest,
    sourceUrl: recipe.source,
    ...(expected.manifestUrl === null ? {} : { manifestUrl: expected.manifestUrl }),
    checksum,
    installedVersion: recipe.version,
    enabled: existing?.enabled ?? true,
    installedAt: existing?.installedAt ?? now,
    updatedAt: now,
    state: 'installed',
    health: 'ok',
    warnings: existing?.warnings ?? [],
  };
  const write = await upsertInstalledExtension(deps.db, {
    ...metadata,
    ifUnchanged: existing ?? null,
  });
  if (!write.ok) {
    await recordProviderFailure(deps.db, {
      providerId: recipe.id,
      operation: updating ? 'update' : 'install',
      error: write.error,
    });
    return write;
  }

  await recordExtensionLog(deps.db, {
    providerId: recipe.id,
    level: 'info',
    code: updating ? 'extensions.ops.updated' : 'extensions.ops.installed',
    message: `${updating ? 'Updated recipe to' : 'Installed recipe'} v${recipe.version}.`,
    details: { version: recipe.version, checksum },
  });
  return ok(undefined);
}

/** The installed recipe document for a provider, re-validated, or null. */
export function installedRecipe(metadata: ExtensionInstallMetadata): Recipe | null {
  if (metadata.manifest.recipe === undefined) return null;
  const parsed = validateRecipeDocument(metadata.manifest.recipe);
  return parsed.ok ? parsed.value : null;
}

/** Validates stored recipe data and integrity before it can configure a transport. */
export async function checkInstalledRecipe(
  metadata: ExtensionInstallMetadata,
  policy?: ExtensionInstallPolicy,
): Promise<AppResult<Recipe>> {
  const allowed = validateManifestInstallPolicy(metadata.manifest, policy, metadata.manifestUrl);
  if (!allowed.ok) return allowed;
  const recipe = installedRecipe(metadata);
  if (
    recipe !== null &&
    String(metadata.id) === recipe.id &&
    String(metadata.manifest.id) === recipe.id &&
    metadata.installedVersion === recipe.version &&
    metadata.manifest.version === recipe.version &&
    metadata.sourceUrl === recipe.source &&
    metadata.manifest.source.url === recipe.source &&
    canonicalDocumentJson(metadata.manifest.network?.domains) ===
      canonicalDocumentJson(recipe.domains)
  ) {
    const digest = await recipeChecksum(recipe);
    if (metadata.checksum === digest && metadata.manifest.checksum === digest) return ok(recipe);
  }
  return err(
    createAppError({
      code: 'extensions.recipe.install.invalid_stored_recipe',
      message: 'The stored recipe no longer matches its install record. Review and reinstall it.',
    }),
  );
}
