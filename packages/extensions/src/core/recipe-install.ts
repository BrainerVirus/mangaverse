import type { AppDrizzleDb } from '@app/db';
import { listInstalledExtensions, upsertInstalledExtension } from '@app/db';
import type {
  AppResult,
  ExtensionInstallMetadata,
  ProviderContentFlags,
  ProviderManifest,
} from '@app/shared';
import { createAppError, err, isPlainObject, ok, toExtensionInstallId } from '@app/shared';
import type { Recipe, RecipeOperationName } from '@app/extensions-sdk';
import { parseBoundedJson, parseRecipeDocument, validateRecipeDocument } from '@app/extensions-sdk';

import {
  loadCatalogTrustState,
  saveCatalogTrustState,
  withCatalogTrustLock,
} from './catalog-trust-store.js';
import {
  checkPublished,
  checkUnsignedCopy,
  loadSourceTrust,
  type SourceTrust,
  type SourceTrustDependencies,
} from './catalog/trust.js';
import { recordConfirmedInstall } from './install-lifecycle.js';
import { officialWebGateway, webRefusal } from './official-web.js';
import { signaturesEqual } from './signature-equality.js';
import { recordExtensionLog, recordProviderFailure } from './extension-logs.js';
import { hostVersionAtLeast } from './host-version.js';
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
import {
  looksLikeSignedDescriptorDocument,
  parseSignedRecipeDescriptor,
  publisherKeyRecordSchema,
  verifyDescriptorAgainstRecipe,
  verifySignedRecipeDescriptor,
  type CatalogTrustState,
  type PublisherKeyRecord,
  type PublisherKeyTrustInfo,
  type SignedRecipeDescriptor,
  type VerifiedRecipeDescriptor,
} from './registry-signatures.js';

export type RecipeInstallAuthenticity =
  | {
      readonly status: 'verified';
      readonly registryId: string;
      readonly publisherId: string;
      readonly keyId: string;
      readonly revision: number;
      /** Publisher key fingerprint and trust state (official, trusted custom, pinned or first-use). */
      readonly keyTrust: PublisherKeyTrustInfo;
    }
  | { readonly status: 'unverified'; readonly reason: 'unsigned-manual' };

export interface RecipeInstallReview {
  readonly desktopOnly?: boolean;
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
  /** Publisher proof shown before confirmation; unsigned manual recipes stay unverified. */
  readonly authenticity: RecipeInstallAuthenticity;
}

export type RecipeInstallInput =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'document'; readonly document: unknown };

export interface RecipeInstallDependencies extends SourceTrustDependencies {
  readonly db: AppDrizzleDb;
  /** Add links must not pin a key or advance its revision just by being opened. */
  readonly addLink?: { readonly fp?: string };
  readonly policy?: ExtensionInstallPolicy;
}

const reviews = new WeakMap<
  RecipeInstallReview,
  {
    readonly checksum: string;
    readonly manifestUrl: string | null;
    readonly previous: string;
    readonly descriptor: SignedRecipeDescriptor | null;
    readonly linkKey?: PublisherKeyTrustInfo;
  }
>();

const MAX_SIGNED_INSTALL_INPUT_BYTES = 256 * 1024;

function installSnapshot(entry: ExtensionInstallMetadata | undefined): string {
  if (entry === undefined) return '';
  return canonicalDocumentJson({
    manifest: entry.manifest,
    manifestUrl: entry.manifestUrl,
    checksum: entry.checksum,
    installedAt: entry.installedAt,
  });
}

function unsignedAuthenticity(): RecipeInstallAuthenticity {
  return { status: 'unverified', reason: 'unsigned-manual' };
}

function verifiedAuthenticity(
  descriptor: SignedRecipeDescriptor,
  keyTrust: PublisherKeyTrustInfo,
): RecipeInstallAuthenticity {
  return {
    status: 'verified',
    registryId: descriptor.registryId,
    publisherId: descriptor.publisherId,
    keyId: descriptor.keyId,
    revision: descriptor.revision,
    keyTrust,
  };
}

function parseEnvelopePublisherKeys(raw: unknown): AppResult<readonly PublisherKeyRecord[]> {
  if (raw === undefined) return ok([]);
  if (!Array.isArray(raw) || raw.length > 64) {
    return err(
      createAppError({
        code: 'extensions.catalog.publisher_key_invalid',
        message: 'Signed install publisher keys must be a bounded array of public key records.',
      }),
    );
  }
  const keys: PublisherKeyRecord[] = [];
  for (const item of raw) {
    const parsed = publisherKeyRecordSchema.safeParse(item);
    if (!parsed.success) {
      return err(
        createAppError({
          code: 'extensions.catalog.publisher_key_invalid',
          message: 'Signed install publisher key record is invalid (public keys only).',
        }),
      );
    }
    keys.push(parsed.data);
  }
  return ok(keys);
}

/** Verifies a descriptor against the shipped keys, the catalogue and this device's own keys. */
async function verifyDescriptor(
  descriptorRaw: unknown,
  deps: RecipeInstallDependencies,
  presentedKeys: readonly PublisherKeyRecord[] = [],
): Promise<
  AppResult<{ readonly verified: VerifiedRecipeDescriptor; readonly sources: SourceTrust }>
> {
  const trustState = await loadCatalogTrustState(deps.db);
  if (!trustState.ok) return trustState;
  const sources = await loadSourceTrust(deps, trustState.value);
  if (!sources.ok) return sources;
  const verified = await verifySignedRecipeDescriptor(descriptorRaw, {
    trustRoot: sources.value.trustRoot,
    trustState: trustState.value,
    nowMs: (deps.now ?? Date.now)(),
    ...(deps.subtle !== undefined ? { subtle: deps.subtle } : {}),
    ...(presentedKeys.length > 0 ? { presentedKeys } : {}),
  });
  if (!verified.ok) return verified;
  const published = checkPublished(verified.value.descriptor, sources.value);
  if (!published.ok) return published;
  return ok({ verified: verified.value, sources: sources.value });
}

function checkMinimumHostVersion(
  descriptor: SignedRecipeDescriptor,
  deps: RecipeInstallDependencies,
): AppResult<void> {
  if (descriptor.minHostVersion === undefined) return ok(undefined);
  const policy = deps.policy ?? currentExtensionInstallPolicy();
  if (policy.appVersion === undefined) {
    return err(
      createAppError({
        code: 'extensions.catalog.host_version_invalid',
        message: 'Host version is required to verify this signed descriptor minimum version.',
      }),
    );
  }
  const supported = hostVersionAtLeast(policy.appVersion, descriptor.minHostVersion);
  if (supported === undefined) {
    return err(
      createAppError({
        code: 'extensions.catalog.host_version_invalid',
        message: 'Host or descriptor minimum version is not numeric dot-separated.',
      }),
    );
  }
  if (!supported) {
    return err(
      createAppError({
        code: 'extensions.catalog.host_too_old',
        message: 'This signed descriptor requires a newer app version.',
        details: { hostVersion: policy.appVersion, minimumHostVersion: descriptor.minHostVersion },
      }),
    );
  }
  return ok(undefined);
}

async function verifySignedRecipe(
  descriptorRaw: unknown,
  recipe: Recipe,
  deps: RecipeInstallDependencies,
  presentedKeys: readonly PublisherKeyRecord[] = [],
): Promise<
  AppResult<{
    readonly descriptor: SignedRecipeDescriptor;
    readonly nextTrustState: CatalogTrustState;
    readonly keyTrust: PublisherKeyTrustInfo;
    readonly sources: SourceTrust;
  }>
> {
  const result = await verifyDescriptor(descriptorRaw, deps, presentedKeys);
  if (!result.ok) return result;
  const { verified, sources } = result.value;
  const agreement = await verifyDescriptorAgainstRecipe(verified.descriptor, recipe);
  if (!agreement.ok) return agreement;
  const minHost = checkMinimumHostVersion(verified.descriptor, deps);
  if (!minHost.ok) return minHost;
  return ok({
    descriptor: verified.descriptor,
    nextTrustState: verified.trustState,
    keyTrust: verified.keyTrust,
    sources,
  });
}

type VerifiedRecipe = Pick<VerifiedRecipeDescriptor, 'descriptor' | 'keyTrust'> & {
  readonly sources: SourceTrust;
};

async function buildReview(
  recipe: Recipe,
  deps: RecipeInstallDependencies,
  manifestUrl: string | null,
  signed: VerifiedRecipe | null,
): Promise<AppResult<RecipeInstallReview>> {
  const descriptor = signed?.descriptor ?? null;
  const keyTrust = signed?.keyTrust;
  const fp = deps.addLink?.fp;
  if (fp !== undefined && fp !== keyTrust?.fingerprint && fp !== keyTrust?.displayFingerprint) {
    return err(
      createAppError({
        code: 'extensions.catalog.key_fingerprint_mismatch',
        message: 'The signed recipe does not match the publisher fingerprint in this link.',
      }),
    );
  }
  const [checksum, installed] = await Promise.all([
    recipeChecksum(recipe),
    listInstalledExtensions(deps.db),
  ]);
  if (signed === null) {
    const allowed = await checkUnsignedCopy(deps, recipe.id, checksum);
    if (!allowed.ok) return allowed;
  }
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

  const manifest = recipeToManifest(recipe, {
    checksum,
    ...(descriptor !== null
      ? { publisher: descriptor.publisherId, signature: descriptor.signature }
      : {}),
  });
  const policy = validateManifestInstallPolicy(manifest, deps.policy, manifestUrl ?? undefined);
  if (!policy.ok) return policy;

  const webEntry = { id: toExtensionInstallId(recipe.id), manifest, checksum };
  const runsOnWeb =
    officialWebGateway(
      webEntry,
      keyTrust ? { ...keyTrust, digest: checksum } : undefined,
      signed?.sources,
    ) !== undefined;
  const review: RecipeInstallReview = {
    desktopOnly:
      !runsOnWeb && webRefusal(webEntry, signed?.sources).code === 'extensions.recipe.desktop_only',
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
    authenticity:
      descriptor === null || keyTrust === undefined
        ? unsignedAuthenticity()
        : verifiedAuthenticity(descriptor, keyTrust),
  };
  reviews.set(review, {
    checksum,
    manifestUrl,
    previous: installSnapshot(existing),
    descriptor,
    ...(deps.addLink !== undefined && keyTrust !== undefined ? { linkKey: keyTrust } : {}),
  });
  return ok(review);
}

async function finishSignedReview(
  recipe: Recipe,
  signed: VerifiedRecipe,
  manifestUrl: string | null,
  deps: RecipeInstallDependencies,
  presentedKeys: readonly PublisherKeyRecord[] = [],
): Promise<AppResult<RecipeInstallReview>> {
  const review = await buildReview(recipe, deps, manifestUrl, signed);
  if (!review.ok || deps.addLink !== undefined) return review;
  // Update checks run concurrently: verify again against the latest state and
  // save under one lock, so no check drops another's pin or revision floor.
  return withCatalogTrustLock(deps.db, async () => {
    const latest = await verifySignedRecipe(signed.descriptor, recipe, deps, presentedKeys);
    if (!latest.ok) return latest;
    const saved = await saveCatalogTrustState(deps.db, latest.value.nextTrustState);
    return saved.ok ? review : saved;
  });
}

function isSignedEnvelope(
  value: unknown,
): value is { readonly descriptor: unknown; readonly recipe: unknown } {
  return (
    isPlainObject(value) &&
    ('descriptor' in value || ('formatVersion' in value && 'recipe' in value))
  );
}

async function prepareSignedEnvelope(
  envelope: Record<string, unknown>,
  deps: RecipeInstallDependencies,
  manifestUrl: string | null,
): Promise<AppResult<RecipeInstallReview>> {
  if (!('descriptor' in envelope) || !('recipe' in envelope)) {
    return err(
      createAppError({
        code: 'extensions.catalog.descriptor_invalid',
        message: 'A signed install bundle needs both a descriptor and its recipe artifact.',
      }),
    );
  }
  const parsedDescriptor = parseSignedRecipeDescriptor(envelope['descriptor']);
  if (!parsedDescriptor.ok) return parsedDescriptor;
  const publisherKeys = parseEnvelopePublisherKeys(envelope['publisherKeys']);
  if (!publisherKeys.ok) return publisherKeys;
  const recipe = validateRecipeDocument(envelope['recipe']);
  if (!recipe.ok) return recipe;
  const verified = await verifySignedRecipe(
    parsedDescriptor.value,
    recipe.value,
    deps,
    publisherKeys.value,
  );
  if (!verified.ok) return verified;
  return finishSignedReview(recipe.value, verified.value, manifestUrl, deps, publisherKeys.value);
}

async function prepareSignedDescriptorFromUrl(
  descriptorRaw: unknown,
  descriptorUrl: string,
  environment: ExtensionFetchEnvironment,
  deps: RecipeInstallDependencies,
): Promise<AppResult<RecipeInstallReview>> {
  const parsedDescriptor = parseSignedRecipeDescriptor(descriptorRaw);
  if (!parsedDescriptor.ok) return parsedDescriptor;
  const result = await verifyDescriptor(parsedDescriptor.value, deps);
  if (!result.ok) return result;
  const { verified, sources } = result.value;
  const locator = validateManifestOrigin(verified.descriptor.artifactLocator);
  if (!locator.ok) return locator;
  const artifact = await fetchManifestFromUrl(locator.value, environment, 'recipe artifact');
  if (!artifact.ok) return artifact;
  const recipe = validateRecipeDocument(artifact.value.json);
  if (!recipe.ok) return recipe;
  const agreement = await verifyDescriptorAgainstRecipe(verified.descriptor, recipe.value);
  if (!agreement.ok) return agreement;
  const minHost = checkMinimumHostVersion(verified.descriptor, deps);
  if (!minHost.ok) return minHost;
  return finishSignedReview(recipe.value, { ...verified, sources }, descriptorUrl, deps);
}

/**
 * Validates an untrusted recipe and builds the review screen data. Nothing is
 * written: the user must confirm, and an update must be read as a diff first.
 */
export async function prepareRecipeInstall(
  input: RecipeInstallInput,
  deps: RecipeInstallDependencies,
): Promise<AppResult<RecipeInstallReview>> {
  const runtime = validateRecipeRuntime(deps.policy ?? currentExtensionInstallPolicy());
  if (!runtime.ok) return runtime;
  if (input.kind === 'document') {
    if (isPlainObject(input.document) && isSignedEnvelope(input.document)) {
      return prepareSignedEnvelope(input.document, deps, null);
    }
    if (looksLikeSignedDescriptorDocument(input.document)) {
      return err(
        createAppError({
          code: 'extensions.catalog.artifact_required',
          message: 'A signed descriptor needs its recipe artifact or its artifact URL.',
        }),
      );
    }
    const parsed = validateRecipeDocument(input.document);
    if (!parsed.ok) return parsed;
    return buildReview(parsed.value, deps, null, null);
  }
  const parsedJson = parseBoundedJson(input.text, MAX_SIGNED_INSTALL_INPUT_BYTES);
  if (parsedJson.ok && isPlainObject(parsedJson.value)) {
    if (isSignedEnvelope(parsedJson.value)) {
      return prepareSignedEnvelope(parsedJson.value, deps, null);
    }
    if (looksLikeSignedDescriptorDocument(parsedJson.value)) {
      return err(
        createAppError({
          code: 'extensions.catalog.artifact_required',
          message: 'A signed descriptor needs its recipe artifact or its artifact URL.',
        }),
      );
    }
  }
  const parsed = parseRecipeDocument(input.text);
  if (!parsed.ok) return parsed;
  return buildReview(parsed.value, deps, null, null);
}

/**
 * Fetches a recipe document (or a signed descriptor that locates its artifact)
 * through the same validated, size-bounded transport the app uses for
 * manifests. The renderer never fetches it directly.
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
  const json = fetched.value.json;
  if (isPlainObject(json) && isSignedEnvelope(json)) {
    return prepareSignedEnvelope(json, deps, origin.value);
  }
  if (looksLikeSignedDescriptorDocument(json)) {
    return prepareSignedDescriptorFromUrl(json, origin.value, environment, deps);
  }
  const parsed = validateRecipeDocument(json);
  if (!parsed.ok) return parsed;
  return buildReview(parsed.value, deps, origin.value, null);
}

/**
 * True when `existing` is exactly the row this confirm would write: the same
 * provider, recipe digest, version, source, manifest URL and manifest
 * publisher/signature/checksum. That is a retry of a confirm whose install
 * write already landed — for example when the trust save that followed it
 * failed — so it must not be refused as a stale review. A row installed by a
 * different review (signed vs unsigned, or another digest) never matches.
 */
async function isSameInstallRetry(
  existing: ExtensionInstallMetadata | undefined,
  recipe: Recipe,
  checksum: string,
  manifestUrl: string | null,
  manifest: ProviderManifest,
): Promise<boolean> {
  if (existing === undefined) return false;
  if (String(existing.id) !== recipe.id) return false;
  if (existing.checksum !== checksum) return false;
  if (existing.installedVersion !== recipe.version) return false;
  if (existing.sourceUrl !== recipe.source) return false;
  if ((existing.manifestUrl ?? null) !== manifestUrl) return false;
  if (existing.manifest.checksum !== checksum) return false;
  if (existing.manifest.source.publisher !== manifest.source.publisher) return false;
  if (!signaturesEqual(existing.manifest.signature, manifest.signature)) return false;
  const stored = installedRecipe(existing);
  if (stored === null || String(existing.manifest.id) !== recipe.id) return false;
  return (await recipeChecksum(stored)) === checksum;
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

  let keyTrust: PublisherKeyTrustInfo | null = null;
  let sources: SourceTrust | undefined;
  // Set for an add-link install, whose publisher pin is saved after the write.
  let pendingPin: (() => Promise<AppResult<void>>) | undefined;
  if (expected.descriptor === null) {
    const allowed = await checkUnsignedCopy(deps, recipe.id, checksum);
    if (!allowed.ok) return allowed;
  } else {
    const reverified = await verifySignedRecipe(
      expected.descriptor,
      recipe,
      deps,
      expected.linkKey === undefined ? [] : [expected.linkKey.record],
    );
    if (!reverified.ok) return reverified;
    ({ keyTrust, sources } = reverified.value);
    if (expected.linkKey !== undefined) {
      if (expected.linkKey.fingerprint !== keyTrust.fingerprint) {
        return err(
          createAppError({
            code: 'extensions.catalog.key_fingerprint_mismatch',
            message: 'Publisher key changed after review.',
          }),
        );
      }
      const descriptor = expected.descriptor;
      const linkRecord = expected.linkKey.record;
      // Verify again at save time: the state may have moved since the check above.
      pendingPin = () =>
        withCatalogTrustLock(deps.db, async () => {
          const latest = await verifySignedRecipe(descriptor, recipe, deps, [linkRecord]);
          return latest.ok ? saveCatalogTrustState(deps.db, latest.value.nextTrustState) : latest;
        });
    }
  }

  const manifest = recipeToManifest(recipe, {
    checksum,
    ...(expected.manifestUrl === null ? {} : { manifestUrl: expected.manifestUrl }),
    ...(expected.descriptor !== null
      ? { publisher: expected.descriptor.publisherId, signature: expected.descriptor.signature }
      : {}),
  });
  const policy = validateManifestInstallPolicy(
    manifest,
    deps.policy,
    expected.manifestUrl ?? undefined,
  );
  if (!policy.ok) return policy;
  const webEntry = { id: toExtensionInstallId(recipe.id), manifest, checksum };
  if (
    (deps.policy ?? currentExtensionInstallPolicy()).runtime === 'web' &&
    officialWebGateway(
      webEntry,
      keyTrust === null ? undefined : { ...keyTrust, digest: checksum },
      sources,
    ) === undefined
  ) {
    return err(webRefusal(webEntry, sources));
  }
  const existing = installed.find((entry) => String(entry.id) === recipe.id);
  if (
    installSnapshot(existing) !== expected.previous &&
    !(await isSameInstallRetry(existing, recipe, checksum, expected.manifestUrl, manifest))
  ) {
    return err(
      createAppError({
        code: 'db.extensions.stale_review',
        message: 'The installed provider changed. Review the recipe again before installing.',
      }),
    );
  }
  // A retry of an already-landed install finds its own row as `existing`;
  // whether this confirm updates anything is decided by the reviewed
  // snapshot, so the log line stays truthful on a retry.
  const updating = expected.previous !== '';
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

  if (pendingPin !== undefined) {
    const saved = await pendingPin();
    if (!saved.ok) {
      // The install above is already written and verified, so this failure
      // must not fail the confirm: reporting an error here would strand an
      // installed row behind the stale-review guard on retry. The pin was
      // deliberately not saved before the install; it establishes on the
      // next verified use or an idempotent retry of this confirm.
      await recordExtensionLog(deps.db, {
        providerId: recipe.id,
        level: 'warn',
        code: 'extensions.recipe.install.trust_save_failed',
        message: `Installed recipe v${recipe.version}, but saving its publisher trust pin failed; the pin will be established on the next verified use.`,
        details: { version: recipe.version, checksum, errorCode: saved.error.code },
      });
    }
  }
  await recordExtensionLog(deps.db, {
    providerId: recipe.id,
    level: 'info',
    code: updating ? 'extensions.ops.updated' : 'extensions.ops.installed',
    message: `${updating ? 'Updated recipe to' : 'Installed recipe'} v${recipe.version}.`,
    details: { version: recipe.version, checksum },
  });
  // The key binding a later revocation is checked against (S15 cutover). A
  // verified install also completes the reinstall flow for an unverified row.
  return recordConfirmedInstall(deps.db, { providerId: recipe.id, digest: checksum, keyTrust });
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
