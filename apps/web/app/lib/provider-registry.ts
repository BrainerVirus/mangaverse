import type { AppDrizzleDb } from '@app/db/browser';
import { listInstalledExtensions } from '@app/db/browser/extensions';
import {
  buildMangaDetailData,
  createMangaDexProvider,
  isMangadexAppMangaId,
  MANGADEX_GENRES,
  MANGADEX_MANIFEST,
  MANGADEX_SECTION_DEFINITIONS,
  mangadexLargeCoverUrl,
  parseMangadexAppChapterId,
  parseMangadexAppMangaId,
  providerChapterToChapter,
  providerItemToMangaIdentity,
  toMangadexChapterPages,
} from '@app/extensions/mangadex';
import type { RecipeRuntimeHost } from '@app/extensions/recipe-host';
import type * as ExtensionsRuntime from '@app/extensions/recipe-host';
import type {
  ProviderChapter,
  ProviderContract,
  ProviderDetails,
  ProviderPage,
  ProviderSearchResultItem,
} from '@app/extensions-sdk/contract-types';
import type { Recipe, RecipeOperationName } from '@app/extensions-sdk';
import type { RequestGate } from '@app/extensions-sdk/request-gate';
import { createRequestGate } from '@app/extensions-sdk/request-gate';
import {
  desktopOnlyError,
  validateManifestInstallPolicy,
} from '@app/extensions/core/install-policy';
import type { MangaDetailData } from '@/features/library';

import { createProviderFetch } from './provider-fetch.js';
import { createModuleRecipeWorker } from './recipe-worker/module-worker.js';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import type {
  AppError,
  Chapter,
  ChapterId,
  ChapterPage,
  ExtensionInstallMetadata,
  MangaId,
  MangaIdentity,
  ProviderCapabilityKey,
  ProviderManifest,
} from '@app/shared';
import { loadDeveloperMode } from './developer-mode.js';
import { recordRecipeEvent, setRequestRecording } from './recipe-request-log.js';

/** A Discover section a provider package offers, tied to its declared capability. */
export interface ProviderSectionDefinition {
  readonly id: string;
  readonly title: string;
  readonly capability: ProviderCapabilityKey;
  readonly browse:
    | 'browseLatest'
    | 'browsePopular'
    | 'browseTrending'
    | 'browseRecent'
    | 'browseTopRated'
    | 'browseSpanishWebtoons'
    | 'browseNewSpanishWebtoons'
    | 'browseFinished'
    | 'browseGenre';
  /**
   * Base language the section is curated for; absent means every selection.
   * Discover offers a required-language section only when the effective
   * selection is explicit and covers that language, so a rail never renders
   * as an empty placeholder for readers who did not choose its language.
   */
  readonly requiresLanguage?: string;
  /** The source's own id for the genre a `browseGenre` section lists. */
  readonly tagId?: string;
  /** The source picks each page's length, so a page is never cut to the size asked for. */
  readonly ownPageSize?: true;
}

/**
 * Discover sections a recipe declares, in fixed order. Each explicit section
 * declaration must reference its declared browse operation and capability; an
 * absent declaration is omitted (never guessed or mapped to a generic search).
 */
export function recipeSectionDefinitions(recipe: Recipe): readonly ProviderSectionDefinition[] {
  if (recipe.schemaVersion !== 2 || recipe.sections === undefined) return [];
  const definitions: ProviderSectionDefinition[] = [];
  const add = (
    section: 'latest' | 'popular',
    definition: Omit<ProviderSectionDefinition, 'operation'> & {
      readonly operation: RecipeOperationName;
    },
  ): void => {
    if (recipe.sections?.[section]?.operation !== definition.operation) return;
    if (recipe.operations[definition.operation] === undefined) return;
    if (!recipe.capabilities.includes(definition.operation)) return;
    definitions.push({
      id: definition.id,
      title: definition.title,
      capability: definition.capability,
      browse: definition.browse,
    });
  };
  add('latest', {
    id: 'latest',
    title: 'Latest updates',
    capability: 'discovery.latest',
    browse: 'browseLatest',
    operation: 'browseLatest',
  });
  add('popular', {
    id: 'popular',
    title: 'Popular',
    capability: 'discovery.popular',
    browse: 'browsePopular',
    operation: 'browsePopular',
  });
  return definitions;
}

/**
 * What the app needs from a provider package: how its app ids relate to provider
 * ids, and how its SDK values map into the app's domain types. Provider logic
 * lives in the package; this table is registration only.
 */
export interface ProviderAppBinding {
  readonly providerId: string;
  readonly createProvider: () => ProviderContract;
  readonly sections: readonly ProviderSectionDefinition[];
  /** Genres Discover offers as tiles; each opens like a section's "See all". */
  readonly genres?: readonly ProviderSectionDefinition[];
  readonly isAppMangaId: (mangaId: MangaId) => boolean;
  readonly parseAppMangaId: (mangaId: MangaId) => string | null;
  readonly parseAppChapterId: (chapterId: ChapterId) => string | null;
  readonly toSearchIdentities: (
    items: readonly ProviderSearchResultItem[],
  ) => readonly MangaIdentity[];
  readonly toMangaDetailData: (
    providerMangaId: string,
    details: ProviderDetails,
    chapters: readonly ProviderChapter[],
  ) => MangaDetailData;
  /**
   * Scores and new chapters come in their own requests (`getCommunityScores`, `getChapterNews`)
   * after the lists, so cards keep room for them.
   */
  readonly lateNumbers?: true;
  /** A larger size of one of this source's cover URLs, for full-width art; absent when none. */
  readonly largeCoverUrl?: (coverUrl: string) => string | undefined;
  readonly toChapter: (providerMangaId: string, chapter: ProviderChapter) => Chapter;
  readonly toChapterPages: (
    releaseId: string,
    pages: readonly ProviderPage[],
  ) => readonly ChapterPage[];
}

/**
 * The rate gate is per provider per device, not per contract: resolving a provider
 * builds a fresh contract for every call, so an instance-owned gate would reset the
 * budget on every request. The manifest's declared `ops.officialApi` pace is the
 * default; a user's `rateLimitOverrideRpm` is passed per request by the provider.
 */
const MANGADEX_DEFAULT_RPM =
  MANGADEX_MANIFEST.capabilityDetails?.find((detail) => detail.key === 'ops.officialApi')
    ?.rateLimitRpm ?? 40;
const providerGates = new Map<string, RequestGate>();

export function gateFor(providerId: string, defaultRequestsPerMinute: number): RequestGate {
  let gate = providerGates.get(providerId);
  if (gate === undefined) {
    gate = createRequestGate({ defaultRequestsPerMinute });
    providerGates.set(providerId, gate);
  }
  return gate;
}

const PROVIDER_BINDINGS: readonly ProviderAppBinding[] = [
  {
    providerId: 'mangadex',
    // Every provider HTTP call goes through main on desktop; the web adapter's
    // request method uses the page's own fetch. Both share this provider's gate.
    createProvider: () =>
      createMangaDexProvider({
        fetchImpl: createProviderFetch('mangadex'),
        gateway: !hasDesktopBridge(),
        gate: gateFor('mangadex', MANGADEX_DEFAULT_RPM),
      }),
    sections: MANGADEX_SECTION_DEFINITIONS,
    genres: MANGADEX_GENRES,
    isAppMangaId: isMangadexAppMangaId,
    parseAppMangaId: parseMangadexAppMangaId,
    parseAppChapterId: parseMangadexAppChapterId,
    toSearchIdentities: (items) => items.map(providerItemToMangaIdentity),
    toMangaDetailData: buildMangaDetailData,
    largeCoverUrl: mangadexLargeCoverUrl,
    lateNumbers: true,
    toChapter: providerChapterToChapter,
    toChapterPages: toMangadexChapterPages,
  },
];

/**
 * Recipe providers are resolved from installed records, not a static table.
 * Bindings are rebuilt whenever the install table changes (startup, install,
 * update, remove) so `getProviderBinding` stays synchronous for callers.
 */
const recipeBindings = new Map<string, ProviderAppBinding>();

export function getBundledProviderManifest(providerId: string): ProviderManifest | undefined {
  return providerId === MANGADEX_MANIFEST.id ? MANGADEX_MANIFEST : undefined;
}

/**
 * The verified snapshot for each active binding. A reader holding an older
 * binding cannot start another request after that snapshot is superseded.
 */
interface RecipeBindingState {
  readonly manifest: string;
  readonly checksum: string | undefined;
  readonly revision: number;
}
const recipeBindingStates = new Map<string, RecipeBindingState>();
let registrationGeneration = 0;

/**
 * Typed refusals for installed rows that may not start new provider calls: a
 * held unverified row or a revoked digest/key (S15 cutover). Rebuilt with the
 * bindings; stored chapters never consult it, so they stay readable.
 */
let providerRefusals: ReadonlyMap<string, AppError> = new Map();

/** The typed refusal for new calls through this provider, or null. */
export function getProviderRefusal(providerId: string): AppError | null {
  return providerRefusals.get(providerId) ?? null;
}

/**
 * Id ownership for refused recipes. A held or revoked recipe has no binding
 * (it owns nothing, so no path can build its runtime), but its app ids still
 * map to a typed refusal for the caller that would otherwise report a generic
 * missing source.
 */
interface RefusedIdentity {
  readonly isAppMangaId: (mangaId: MangaId) => boolean;
  readonly parseAppChapterId: (chapterId: ChapterId) => string | null;
}
let refusedIdentities: ReadonlyMap<string, RefusedIdentity> = new Map();

/** The typed refusal for the refused provider that owns this app manga id, or null. */
export function getRefusalForMangaId(mangaId: MangaId): AppError | null {
  for (const [providerId, identity] of refusedIdentities) {
    if (identity.isAppMangaId(mangaId)) return getProviderRefusal(providerId);
  }
  return null;
}

/** The typed refusal for the refused provider that owns this app chapter id, or null. */
export function getRefusalForChapterId(chapterId: ChapterId): AppError | null {
  for (const [providerId, identity] of refusedIdentities) {
    if (identity.parseAppChapterId(chapterId) !== null) return getProviderRefusal(providerId);
  }
  return null;
}

async function loadProviderRefusals(
  db: AppDrizzleDb,
  installed: readonly ExtensionInstallMetadata[],
): Promise<ReadonlyMap<string, AppError>> {
  const { loadInstallLifecycles } = await import('@app/extensions/core/install-lifecycle');
  const result = await loadInstallLifecycles({ db }, installed);
  const refusals = new Map<string, AppError>();
  if (!result.ok) {
    // Fail closed for installed recipes: without the trust state a revocation
    // cannot be ruled out. The bundled provider is not a recipe and keeps working.
    for (const entry of installed) {
      if (entry.manifest.recipe !== undefined) refusals.set(String(entry.id), result.error);
    }
    return refusals;
  }
  for (const lifecycle of result.value.values()) {
    if (lifecycle.refusal !== null) refusals.set(lifecycle.providerId, lifecycle.refusal);
  }
  if (!hasDesktopBridge()) {
    for (const entry of installed) {
      const id = String(entry.id);
      if (
        entry.manifest.recipe === undefined ||
        refusals.has(id) ||
        result.value.get(id)?.webGateway
      )
        continue;
      refusals.set(id, result.value.get(id)?.webRefusal ?? desktopOnlyError());
    }
  }
  return refusals;
}

/**
 * Job-start check against the current device state (not the last binding
 * snapshot): a revocation or hold recorded since the last sync still refuses.
 */
export async function currentProviderRefusal(
  db: AppDrizzleDb,
  providerId: string,
): Promise<AppError | null> {
  const installed = await listInstalledExtensions(db);
  const entry = installed.find((item) => String(item.id) === providerId);
  if (entry === undefined) return null;
  const refusals = await loadProviderRefusals(db, [entry]);
  return refusals.get(providerId) ?? null;
}
let bindingRevision = 0;
let recipeRuntimeHost: RecipeRuntimeHost | null = null;

/**
 * One host for the renderer's lifetime. It keys workers by installation digest,
 * so an update starts a fresh worker and an uninstall terminates the old one.
 */
function recipeHost(runtimeModule: typeof ExtensionsRuntime): RecipeRuntimeHost {
  if (recipeRuntimeHost === null) {
    const desktop = hasDesktopBridge();
    recipeRuntimeHost = runtimeModule.createRecipeRuntimeHost({
      createWorker: createModuleRecipeWorker,
      fetchFor: (providerId, onFinalUrl) => createProviderFetch(providerId, { onFinalUrl }),
      gateFor: (providerId) => gateFor(providerId, runtimeModule.RECIPE_DEFAULT_RATE_LIMIT_RPM),
      isAuthorized: (providerId, digest, revision) => {
        if (desktop !== hasDesktopBridge()) return false;
        const state = recipeBindingStates.get(providerId);
        return state !== undefined && state.checksum === digest && state.revision === revision;
      },
      surface: desktop ? 'desktop' : 'web',
      ...(import.meta.env.DEVELOPER_TOOLS ? { onEvent: recordRecipeEvent } : {}),
    });
  }
  return recipeRuntimeHost;
}

/**
 * Loads the recipe runtime host lazily, keeping it out of the initial web bundle.
 * Exposed through this registration seam so feature modules stay within the
 * `@app/extensions/*` import boundary.
 */
export function loadRecipeRuntimeHostModule(): Promise<typeof ExtensionsRuntime> {
  return import('@app/extensions/recipe-host');
}

/** Eligibility follows manifest compatibility, never legacy approval flags. */
export function canRunRecipeOnThisRuntime(manifest: ProviderManifest): boolean {
  return validateManifestInstallPolicy(manifest).ok;
}

/**
 * Replaces the whole recipe binding set from one install-table snapshot.
 *
 * The recipe runtime (HTML parsing, public-suffix data, the operation engine) is
 * imported only when the install table actually holds a recipe. A fresh profile
 * with the bundled provider never pays for it, and it stays out of the entry
 * chunk that gates the first paint.
 */
export async function registerInstalledRecipeProviders(
  db: AppDrizzleDb,
  installed: readonly ExtensionInstallMetadata[],
): Promise<void> {
  const generation = ++registrationGeneration;
  recipeBindings.clear();
  recipeBindingStates.clear();
  const refusals = await loadProviderRefusals(db, installed);
  if (generation !== registrationGeneration) return;
  providerRefusals = refusals;
  refusedIdentities = new Map();
  if (!installed.some((entry) => entry.enabled && entry.manifest.recipe !== undefined)) {
    recipeRuntimeHost?.retain([]);
    return;
  }
  const developerMode = import.meta.env.DEVELOPER_TOOLS
    ? loadDeveloperMode(db).then(setRequestRecording, () => undefined)
    : undefined;
  const runtime = import('@app/extensions/recipe-host');
  const { checkInstalledRecipe } = await import('@app/extensions/core');
  const reviews = Promise.all(
    installed.map(async (entry) => {
      if (!entry.enabled || entry.manifest.recipe === undefined) return null;
      // A held or revoked recipe owns nothing, like a disabled one.
      if (refusals.has(String(entry.id))) return null;
      const result = await checkInstalledRecipe(entry);
      return result.ok ? { entry, recipe: result.value } : null;
    }),
  );
  const [runtimeModule, reviewed] = await Promise.all([runtime, reviews, developerMode]);
  if (generation !== registrationGeneration) return;
  const host = recipeHost(runtimeModule);
  const { createRecipeIdentityMapping, createRecipeProvider, markProviderUnavailable } =
    runtimeModule;
  const refused = new Map<string, RefusedIdentity>();
  for (const entry of installed) {
    const providerId = String(entry.manifest.id);
    if (entry.enabled && entry.manifest.recipe !== undefined && refusals.has(providerId)) {
      refused.set(providerId, createRecipeIdentityMapping(providerId, entry.sourceUrl));
    }
  }
  refusedIdentities = refused;
  const retained: { providerId: string; digest: string }[] = [];
  for (const result of reviewed) {
    if (result === null) continue;
    const { entry, recipe } = result;
    const digest = entry.checksum;
    if (digest === undefined) continue;
    const providerId = String(entry.manifest.id);
    const manifest = entry.manifest;
    const identity = createRecipeIdentityMapping(providerId, entry.sourceUrl, {
      languages: manifest.languages,
    });
    const revision = ++bindingRevision;
    const state = { manifest: JSON.stringify(manifest), checksum: digest, revision };
    recipeBindingStates.set(providerId, state);
    retained.push({ providerId, digest });
    recipeBindings.set(providerId, {
      providerId,
      createProvider: () =>
        createRecipeProvider(recipe, {
          manifest,
          digest,
          runtime: host.runtimeFor({ providerId, digest, recipe, revision }),
          onRuntimeFailure: (error) => {
            // Structural failures only: a parse/mapping break marks this one
            // provider unavailable without touching the others.
            void markProviderUnavailable(providerId, error, { db });
          },
        }),
      sections: recipeSectionDefinitions(recipe),
      isAppMangaId: identity.isAppMangaId,
      parseAppMangaId: identity.parseAppMangaId,
      parseAppChapterId: identity.parseAppChapterId,
      toSearchIdentities: identity.toSearchIdentities,
      toMangaDetailData: identity.toMangaDetailData,
      toChapter: identity.toChapter,
      toChapterPages: identity.toChapterPages,
    });
  }
  host.retain(retained);
}

/** Re-reads the install table and rebuilds recipe bindings. */
export async function refreshRecipeProviderBindings(db: AppDrizzleDb): Promise<void> {
  await registerInstalledRecipeProviders(db, await listInstalledExtensions(db));
}

export function listProviderBindings(): readonly ProviderAppBinding[] {
  return [...PROVIDER_BINDINGS, ...recipeBindings.values()];
}

export function getProviderBinding(providerId: string): ProviderAppBinding | null {
  return (
    PROVIDER_BINDINGS.find((binding) => binding.providerId === providerId) ??
    recipeBindings.get(providerId) ??
    null
  );
}

/**
 * The binding that owns an app manga id, or null when no enabled, runtime-allowed
 * provider claims it. A disabled recipe, or a revoked one, owns
 * nothing: detail refresh and page hydration must not reach it.
 */
export function getBindingForMangaId(mangaId: MangaId): ProviderAppBinding | null {
  const bundled = PROVIDER_BINDINGS.find((binding) => binding.isAppMangaId(mangaId));
  if (bundled !== undefined) return bundled;
  return findRunnableRecipeBinding((binding) => binding.isAppMangaId(mangaId));
}

/** The binding that owns an app chapter id, under the same enable/runtime gate. */
export function getBindingForChapterId(chapterId: ChapterId): ProviderAppBinding | null {
  const bundled = PROVIDER_BINDINGS.find(
    (binding) => binding.parseAppChapterId(chapterId) !== null,
  );
  if (bundled !== undefined) return bundled;
  return findRunnableRecipeBinding((binding) => binding.parseAppChapterId(chapterId) !== null);
}

function findRunnableRecipeBinding(
  owns: (binding: ProviderAppBinding) => boolean,
): ProviderAppBinding | null {
  for (const binding of recipeBindings.values()) {
    if (owns(binding)) return binding;
  }
  return null;
}

/** Reads the install table for a caller that resolves several providers at once. */
export function readInstalledExtensions(db: AppDrizzleDb): Promise<ExtensionInstallMetadata[]> {
  return listInstalledExtensions(db);
}

/** Resolves a runtime contract from an already-read install list. */
export function resolveInstalledProviderFrom(
  installed: readonly ExtensionInstallMetadata[],
  providerId: string,
): ProviderContract | null {
  const entry = installed.find((item) => String(item.manifest.id) === providerId && item.enabled);
  if (entry === undefined) {
    return null;
  }
  if (providerRefusals.has(providerId)) {
    return null;
  }

  const binding = getProviderBinding(providerId);
  if (binding === null) {
    return null;
  }
  if (!canRunRecipeOnThisRuntime(entry.manifest)) {
    return null;
  }
  if (entry.manifest.recipe !== undefined) {
    const state = recipeBindingStates.get(providerId);
    if (
      state === undefined ||
      state.checksum !== entry.checksum ||
      state.checksum !== entry.manifest.checksum ||
      state.manifest !== JSON.stringify(entry.manifest)
    )
      return null;
  }

  return binding.createProvider();
}

/**
 * Resolves the runtime contract for an installed and enabled provider.
 * Disabled or unknown providers resolve to null — no remote call may happen
 * through a provider the user turned off. A held or revoked provider (S15)
 * rejects with its typed refusal, read from current device state: this is the
 * job-start seam for search, detail, chapters, pages, Discover and migration.
 */
export async function resolveInstalledProvider(
  db: AppDrizzleDb,
  providerId: string,
): Promise<ProviderContract | null> {
  const installed = await listInstalledExtensions(db);
  const entry = installed.find((item) => String(item.id) === providerId);
  if (entry !== undefined) {
    const refusal = (await loadProviderRefusals(db, [entry])).get(providerId);
    if (refusal !== undefined) throw refusal;
  }
  return resolveInstalledProviderFrom(installed, providerId);
}
