import type { ProviderManifest } from '@app/shared';
import { toProviderId } from '@app/shared';
import {
  canonicalDocumentText,
  recipeDocumentDigest,
  type Recipe,
  type RecipeOperationName,
} from '@app/extensions-sdk';

/**
 * Default pacing for a recipe-backed provider. A recipe does not declare a
 * rate; the per-provider request gate still enforces this, and the user's
 * `rateLimitOverrideRpm` is forwarded on every request by the provider.
 */
export const RECIPE_DEFAULT_RATE_LIMIT_RPM = 120;

/** Capability flag for each recipe operation, using the app's manifest vocabulary. */
const RECIPE_CAPABILITIES: Readonly<Record<RecipeOperationName, string>> = {
  search: 'discovery.search',
  browseLatest: 'discovery.latest',
  browsePopular: 'discovery.popular',
  browseTrending: 'discovery.browse',
  browseRecent: 'discovery.browse',
  browseTopRated: 'discovery.browse',
  browseFinished: 'discovery.browse',
  browseGenre: 'discovery.browse',
  detail: 'metadata.details',
  chapters: 'metadata.chapters',
  pages: 'metadata.pages',
};

export function recipeCapabilityKey(operation: string): string {
  return Object.hasOwn(RECIPE_CAPABILITIES, operation)
    ? RECIPE_CAPABILITIES[operation as RecipeOperationName]
    : operation;
}

/**
 * A recipe becomes a normal install record: the app's capability vocabulary,
 * the declared domains (so the existing allowlist covers it) and a platform
 * range. The recipe document rides along so the runtime can be rebuilt locally.
 */
export function recipeToManifest(
  recipe: Recipe,
  options: {
    readonly checksum: string;
    readonly manifestUrl?: string;
    readonly publisher?: string;
    readonly signature?: string;
  },
): ProviderManifest {
  const capabilities: Record<string, boolean> = {};
  for (const operation of recipe.capabilities) {
    capabilities[RECIPE_CAPABILITIES[operation]] = true;
  }
  return {
    id: toProviderId(recipe.id),
    name: recipe.name,
    version: recipe.version,
    source: {
      url: recipe.source,
      ...(options.manifestUrl !== undefined ? { manifestUrl: options.manifestUrl } : {}),
      ...(options.publisher !== undefined ? { publisher: options.publisher } : {}),
    },
    compatibility: { platforms: ['desktop', 'web'] },
    network: { domains: recipe.domains },
    capabilities,
    permissions: ['network.http', 'storage.local'] as const,
    languages: recipe.languages,
    contentFlags: recipe.contentFlags,
    checksum: options.checksum,
    ...(options.signature !== undefined ? { signature: options.signature } : {}),
    ...(recipe.imageReferer !== undefined ? { imageReferer: recipe.imageReferer } : {}),
    recipe: recipe as unknown as Readonly<Record<string, unknown>>,
  };
}

/** Stable text for a recipe: key order never changes the checksum. */
export function canonicalRecipeJson(recipe: Recipe): string {
  return canonicalDocumentJson(recipe);
}

export function canonicalDocumentJson(document: unknown): string {
  return canonicalDocumentText(document);
}

/**
 * SHA-256 over the canonical document. This is an integrity fingerprint: the
 * review screen and the stored record can prove the document did not change
 * between review and install. It is not a signature and proves no publisher.
 */
export function recipeChecksum(recipe: Recipe): Promise<string> {
  return recipeDocumentDigest(recipe);
}

export interface RecipeUpdateDiff {
  readonly changed: boolean;
  readonly version: { readonly from: string; readonly to: string } | null;
  readonly domainsAdded: readonly string[];
  readonly domainsRemoved: readonly string[];
  readonly capabilitiesAdded: readonly string[];
  readonly capabilitiesRemoved: readonly string[];
  readonly languagesAdded: readonly string[];
  readonly languagesRemoved: readonly string[];
  readonly contentFlagChanges: readonly {
    readonly flag: 'nsfw' | 'suggestive' | 'violence';
    readonly from: boolean;
    readonly to: boolean;
  }[];
  /** True when the set of reachable hosts changed and needs a careful read. */
  readonly domainChange: boolean;
}

function difference(from: readonly string[], to: readonly string[]): readonly string[] {
  const next = new Set(to);
  return from.filter((value) => !next.has(value));
}

/**
 * What changed between an installed recipe and a proposed update. Only the
 * fields a user can observe are listed; the full document is not diffed, so a
 * renamed selector does not read like a permission change.
 */
export function buildRecipeUpdateDiff(previous: Recipe, next: Recipe): RecipeUpdateDiff {
  const domainsAdded = difference(next.domains, previous.domains);
  const domainsRemoved = difference(previous.domains, next.domains);
  const capabilitiesAdded = difference(next.capabilities, previous.capabilities);
  const capabilitiesRemoved = difference(previous.capabilities, next.capabilities);
  const languagesAdded = difference(next.languages, previous.languages);
  const languagesRemoved = difference(previous.languages, next.languages);
  const contentFlagChanges = (['nsfw', 'suggestive', 'violence'] as const)
    .filter((flag) => previous.contentFlags[flag] !== next.contentFlags[flag])
    .map((flag) => ({
      flag,
      from: previous.contentFlags[flag],
      to: next.contentFlags[flag],
    }));
  const versionChanged = previous.version !== next.version;

  return {
    changed:
      versionChanged ||
      domainsAdded.length > 0 ||
      domainsRemoved.length > 0 ||
      capabilitiesAdded.length > 0 ||
      capabilitiesRemoved.length > 0 ||
      languagesAdded.length > 0 ||
      languagesRemoved.length > 0 ||
      contentFlagChanges.length > 0,
    version: versionChanged ? { from: previous.version, to: next.version } : null,
    domainsAdded,
    domainsRemoved,
    capabilitiesAdded,
    capabilitiesRemoved,
    languagesAdded,
    languagesRemoved,
    contentFlagChanges,
    domainChange: domainsAdded.length > 0 || domainsRemoved.length > 0,
  };
}
