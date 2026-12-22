import type { AppResult, ProviderContentFlags, ProviderManifest } from '@app/shared';
import {
  createAppError,
  err,
  isPlainObject,
  ok,
  validateProviderManifest,
  withoutRecipeFields,
} from '@app/shared';
import { validateRecipeDocument } from '@app/extensions-sdk';
import type { AppDrizzleDb } from '@app/db';
import type { PlatformAdapter, RecipeInstallLink } from '@app/platform';
import {
  isExtensionInstallProtocolUrl,
  isSafeExternalUrl,
  parseMangaverseInstallLink,
} from '@app/platform';

import {
  buildInstallPreview,
  createExtensionInstallSession,
  transitionExtensionInstall,
} from './install-session.js';
import type { ExtensionInstallSession, ExtensionInstallSource } from './install-types.js';
import {
  loadTrustStateFor,
  saveTrustStateFor,
  withCatalogTrustLock,
  verificationOptionsFor,
} from './catalog-trust-store.js';
import { fetchManifestFromUrl, validateManifestOrigin } from './manifest-fetch.js';
import type { ExtensionFetchEnvironment } from './manifest-fetch.js';
import type { ExtensionInstallPolicy } from './install-policy.js';
import {
  currentExtensionInstallPolicy,
  validateManifestInstallPolicy,
  validateRecipeRuntime,
} from './install-policy.js';
import { recipeChecksum, recipeToManifest } from './recipe-manifest.js';
import {
  prepareRecipeInstallFromUrl,
  type RecipeInstallDependencies,
  type RecipeInstallReview,
} from './recipe-install.js';
import {
  parseSignedRecipeDescriptor,
  verifyDescriptorAgainstRecipe,
  verifySignedRecipeDescriptor,
  type CatalogTrustRoot,
  type PublisherKeyRecord,
  type PublisherKeyTrustInfo,
  type SignedRecipeDescriptor,
} from './registry-signatures.js';

export interface ExtensionTrustDependencies {
  readonly db?: AppDrizzleDb;
  readonly trustRoot?: CatalogTrustRoot;
  readonly now?: () => number;
  readonly subtle?: SubtleCrypto | null;
  readonly presentedKeys?: readonly PublisherKeyRecord[];
}

export interface RegistryEntryVerification {
  readonly registryId: string;
  readonly publisherId: string;
  readonly keyId: string;
  readonly revision: number;
  /** Publisher key fingerprint/trust state (official, trusted custom, pinned, or first-use). */
  readonly keyTrust: PublisherKeyTrustInfo;
}

export interface RegistryProviderEntry {
  readonly name: string;
  readonly manifestUrl: string;
  readonly description?: string;
  readonly publisher?: string;
  readonly languages?: readonly string[];
  readonly contentFlags?: ProviderContentFlags;
  /** Present for a signed catalog entry; verified before any artifact fetch. */
  readonly descriptor?: SignedRecipeDescriptor;
  /** Custom publisher public keys presented with the registry document. */
  readonly publisherKeys?: readonly PublisherKeyRecord[];
  /** Present only after signature verification succeeded. */
  readonly verification?: RegistryEntryVerification;
}

const preparedRecipeManifests = new WeakSet<ProviderManifest>();

export function isPreparedRecipeManifest(manifest: ProviderManifest): boolean {
  return preparedRecipeManifests.has(manifest);
}

async function fetchInstallManifest(
  manifestUrl: string,
  environment: ExtensionFetchEnvironment,
  policy: ExtensionInstallPolicy = currentExtensionInstallPolicy(),
): Promise<AppResult<ProviderManifest>> {
  const fetched = await fetchManifestFromUrl(manifestUrl, environment);
  if (!fetched.ok) return fetched;
  const { json } = fetched.value;
  if (isPlainObject(json) && 'schemaVersion' in json && 'operations' in json) {
    const runtime = validateRecipeRuntime(policy);
    if (!runtime.ok) return runtime;
    const parsed = validateRecipeDocument(json);
    if (!parsed.ok) return parsed;
    const checksum = await recipeChecksum(parsed.value);
    const manifest = recipeToManifest(parsed.value, { checksum, manifestUrl });
    preparedRecipeManifests.add(manifest);
    return ok(manifest);
  }
  const parsed = validateProviderManifest(json);
  return parsed.ok ? ok(withoutRecipeFields(parsed.value)) : parsed;
}

export async function prepareManualExtensionInstall(
  url: string,
  environment: ExtensionFetchEnvironment,
  policy?: ExtensionInstallPolicy,
): Promise<AppResult<ExtensionInstallSession>> {
  const urlCheck = validateManifestOrigin(url);
  if (!urlCheck.ok) return urlCheck;

  let session = createExtensionInstallSession();
  session = transitionExtensionInstall(session, {
    type: 'startFromManualUrl',
    url: urlCheck.value,
  });

  const manifestResult = await fetchInstallManifest(urlCheck.value, environment, policy);
  if (!manifestResult.ok) {
    return ok(
      transitionExtensionInstall(session, {
        type: 'manifestRejected',
        error: manifestResult.error,
      }),
    );
  }

  {
    const policyResult = validateManifestInstallPolicy(
      manifestResult.value,
      policy,
      urlCheck.value,
    );
    if (!policyResult.ok) {
      return ok(
        transitionExtensionInstall(session, {
          type: 'manifestRejected',
          error: policyResult.error,
        }),
      );
    }
  }

  const source: ExtensionInstallSource = { kind: 'manual', manifestUrl: urlCheck.value };
  const preview = buildInstallPreview(manifestResult.value, source);
  session = transitionExtensionInstall(session, {
    type: 'manifestFetched',
    manifest: manifestResult.value,
    preview,
    source,
  });
  return ok(session);
}

function hostVersionSupports(
  minimum: string,
  policy?: ExtensionInstallPolicy,
): boolean | undefined {
  const host = (policy ?? currentExtensionInstallPolicy()).appVersion;
  if (host === undefined) return undefined;
  if (!/^\d+(?:\.\d+)*$/.test(host) || !/^\d+(?:\.\d+)*$/.test(minimum)) return undefined;
  const a = host.split('.').map(Number);
  const b = minimum.split('.').map(Number);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const left = a[index] ?? 0;
    const right = b[index] ?? 0;
    if (left < right) return false;
    if (left > right) return true;
  }
  return true;
}

async function prepareSignedRegistryEntry(
  normalizedRegistryUrl: string,
  entry: RegistryProviderEntry,
  environment: ExtensionFetchEnvironment,
  policy: ExtensionInstallPolicy | undefined,
  trust: ExtensionTrustDependencies,
): Promise<AppResult<ExtensionInstallSession>> {
  const parsedDescriptor = parseSignedRecipeDescriptor(entry.descriptor);
  if (!parsedDescriptor.ok) return parsedDescriptor;
  const descriptor = parsedDescriptor.value;
  const locatorResult = validateManifestOrigin(descriptor.artifactLocator);
  if (!locatorResult.ok) return locatorResult;
  if (entry.manifestUrl.trim() !== '') {
    const declared = validateManifestOrigin(entry.manifestUrl);
    if (!declared.ok) return declared;
    if (declared.value !== locatorResult.value) {
      return err(
        createAppError({
          code: 'extensions.catalog.artifact_mismatch',
          message: 'Registry entry URL does not match the signed descriptor artifact locator.',
        }),
      );
    }
  }
  if (descriptor.minHostVersion !== undefined) {
    const supported = hostVersionSupports(descriptor.minHostVersion, policy);
    if (supported === undefined) {
      return err(
        createAppError({
          code: 'extensions.catalog.host_version_invalid',
          message: 'Host version is required to verify this signed descriptor minimum version.',
        }),
      );
    }
    if (!supported) {
      return err(
        createAppError({
          code: 'extensions.catalog.host_too_old',
          message: 'This signed descriptor requires a newer app version.',
        }),
      );
    }
  }
  const presentedKeys = [...(trust.presentedKeys ?? []), ...(entry.publisherKeys ?? [])];
  const verifyNow = async () => {
    const stateResult = await loadTrustStateFor(trust);
    if (!stateResult.ok) return stateResult;
    return verifySignedRecipeDescriptor(
      descriptor,
      verificationOptionsFor(
        {
          ...trust,
          ...(presentedKeys.length > 0 ? { presentedKeys } : {}),
        },
        stateResult.value,
      ),
    );
  };
  const verified = await verifyNow();
  if (!verified.ok) return verified;

  let session = createExtensionInstallSession();
  session = transitionExtensionInstall(session, {
    type: 'startFromRegistryEntry',
    registryUrl: normalizedRegistryUrl,
    entryName: entry.name,
    manifestUrl: locatorResult.value,
  });

  const artifact = await fetchManifestFromUrl(locatorResult.value, environment, 'recipe artifact');
  if (!artifact.ok) return artifact;
  const recipe = validateRecipeDocument(artifact.value.json);
  if (!recipe.ok) return recipe;
  const agreement = await verifyDescriptorAgainstRecipe(descriptor, recipe.value);
  if (!agreement.ok) return agreement;

  const checksum = await recipeChecksum(recipe.value);
  const manifest = recipeToManifest(recipe.value, {
    checksum,
    manifestUrl: locatorResult.value,
    publisher: descriptor.publisherId,
    signature: descriptor.signature,
  });
  preparedRecipeManifests.add(manifest);
  const policyResult = validateManifestInstallPolicy(manifest, policy, locatorResult.value);
  if (!policyResult.ok) {
    return ok(
      transitionExtensionInstall(session, {
        type: 'manifestRejected',
        error: policyResult.error,
      }),
    );
  }

  const source: ExtensionInstallSource = {
    kind: 'registry',
    registryUrl: normalizedRegistryUrl,
    entryName: entry.name,
    manifestUrl: locatorResult.value,
  };
  const preview = buildInstallPreview(manifest, source, {
    registryId: descriptor.registryId,
    publisherId: descriptor.publisherId,
    keyId: descriptor.keyId,
    revision: descriptor.revision,
    keyTrust: verified.value.keyTrust,
  });
  session = transitionExtensionInstall(session, {
    type: 'manifestFetched',
    manifest,
    preview,
    source,
    signedDescriptor: descriptor,
  });
  // The artifact fetch took a while: verify again against the latest state and
  // save under one lock. Without a database there is nothing to save.
  if (trust.db !== undefined) {
    const saved = await withCatalogTrustLock(trust.db, async () => {
      const latest = await verifyNow();
      return latest.ok ? saveTrustStateFor(trust, latest.value.trustState) : latest;
    });
    if (!saved.ok) return saved;
  }
  return ok(session);
}

export async function prepareRegistryExtensionInstall(
  registryUrl: string,
  entry: RegistryProviderEntry,
  environment: ExtensionFetchEnvironment,
  policy?: ExtensionInstallPolicy,
  trust: ExtensionTrustDependencies = {},
): Promise<AppResult<ExtensionInstallSession>> {
  const registryUrlResult = validateManifestOrigin(registryUrl);
  if (!registryUrlResult.ok) {
    return registryUrlResult;
  }
  const normalizedRegistryUrl = registryUrlResult.value;

  if (entry.descriptor !== undefined) {
    return prepareSignedRegistryEntry(normalizedRegistryUrl, entry, environment, policy, trust);
  }

  if (!entry.manifestUrl || entry.manifestUrl.trim() === '') {
    return err(
      createAppError({
        code: 'extensions.core.registry.missing_manifest_url',
        message: 'Registry entry requires a manifest URL.',
      }),
    );
  }

  const manifestUrlResult = validateManifestOrigin(entry.manifestUrl);
  if (!manifestUrlResult.ok) {
    return manifestUrlResult;
  }
  const normalizedManifestUrl = manifestUrlResult.value;

  let session = createExtensionInstallSession();
  session = transitionExtensionInstall(session, {
    type: 'startFromRegistryEntry',
    registryUrl: normalizedRegistryUrl,
    entryName: entry.name,
    manifestUrl: normalizedManifestUrl,
  });

  const manifestResult = await fetchInstallManifest(normalizedManifestUrl, environment, policy);
  if (!manifestResult.ok) {
    return ok(
      transitionExtensionInstall(session, {
        type: 'manifestRejected',
        error: manifestResult.error,
      }),
    );
  }

  {
    const policyResult = validateManifestInstallPolicy(
      manifestResult.value,
      policy,
      normalizedManifestUrl,
    );
    if (!policyResult.ok) {
      return ok(
        transitionExtensionInstall(session, {
          type: 'manifestRejected',
          error: policyResult.error,
        }),
      );
    }
  }

  const source: ExtensionInstallSource = {
    kind: 'registry',
    registryUrl: normalizedRegistryUrl,
    entryName: entry.name,
    manifestUrl: normalizedManifestUrl,
  };
  const preview = buildInstallPreview(manifestResult.value, source);
  session = transitionExtensionInstall(session, {
    type: 'manifestFetched',
    manifest: manifestResult.value,
    preview,
    source,
  });
  return ok(session);
}

type ProtocolSource = {
  readonly protocol: Pick<PlatformAdapter['protocol'], 'getPendingInstallUrl'>;
};

/** Add links use the recipe review (including update diffs), never a generic manifest fallback. */
export function prepareProtocolExtensionInstall(
  input: RecipeInstallLink | ProtocolSource,
  environment: ExtensionFetchEnvironment,
  deps: RecipeInstallDependencies,
): Promise<AppResult<RecipeInstallReview>>;
export function prepareProtocolExtensionInstall(
  platformAdapter: ProtocolSource,
  environment: ExtensionFetchEnvironment,
  policy?: ExtensionInstallPolicy,
): Promise<AppResult<ExtensionInstallSession>>;
export async function prepareProtocolExtensionInstall(
  input: ProtocolSource | RecipeInstallLink,
  environment: ExtensionFetchEnvironment,
  options?: ExtensionInstallPolicy | RecipeInstallDependencies,
): Promise<AppResult<ExtensionInstallSession | RecipeInstallReview>> {
  if (options && 'db' in options) {
    let link: RecipeInstallLink;
    if ('protocol' in input) {
      const pending = await input.protocol.getPendingInstallUrl();
      if (!pending.ok) return pending;
      const raw = pending.value ?? '';
      const parsed = isExtensionInstallProtocolUrl(raw)
        ? parseMangaverseInstallLink(raw)
        : ok({ recipe: raw });
      if (!parsed.ok) return parsed;
      link = parsed.value;
    } else {
      link = input;
    }
    return prepareRecipeInstallFromUrl(link.recipe, environment, { ...options, addLink: link });
  }
  if (!('protocol' in input))
    return err(
      createAppError({
        code: 'extensions.core.protocol.bad_url',
        message: 'Recipe review requires a database.',
      }),
    );
  const policy = options;
  const pending = await input.protocol.getPendingInstallUrl();
  if (!pending.ok) {
    return err(pending.error);
  }

  const raw = pending.value;
  if (raw === null || raw === '') {
    return ok(createExtensionInstallSession());
  }

  let resolved: string;
  if (isExtensionInstallProtocolUrl(raw)) {
    const parsed = parseMangaverseInstallLink(raw);
    if (!parsed.ok) {
      return ok(
        transitionExtensionInstall(createExtensionInstallSession(), {
          type: 'manifestRejected',
          error: parsed.error,
        }),
      );
    }
    if (parsed.value.fp !== undefined) {
      return err(
        createAppError({
          code: 'extensions.catalog.key_fingerprint_mismatch',
          message: 'A pinned link requires a signed recipe review.',
        }),
      );
    }
    resolved = parsed.value.recipe;
  } else if (isSafeExternalUrl(raw)) {
    resolved = raw;
  } else {
    return ok(
      transitionExtensionInstall(createExtensionInstallSession(), {
        type: 'manifestRejected',
        error: createAppError({
          code: 'extensions.core.protocol.bad_url',
          message: 'Pending install URL is not a supported https manifest URL.',
        }),
      }),
    );
  }

  const urlCheck = validateManifestOrigin(resolved);
  if (!urlCheck.ok) {
    return ok(
      transitionExtensionInstall(createExtensionInstallSession(), {
        type: 'manifestRejected',
        error: urlCheck.error,
      }),
    );
  }

  let session = createExtensionInstallSession();
  session = transitionExtensionInstall(session, {
    type: 'startFromProtocolHandoff',
    rawUrl: raw,
    resolvedManifestUrl: urlCheck.value,
  });

  const manifestResult = await fetchInstallManifest(urlCheck.value, environment, policy);
  if (!manifestResult.ok) {
    return ok(
      transitionExtensionInstall(session, {
        type: 'manifestRejected',
        error: manifestResult.error,
      }),
    );
  }

  {
    const policyResult = validateManifestInstallPolicy(
      manifestResult.value,
      policy,
      urlCheck.value,
    );
    if (!policyResult.ok) {
      return ok(
        transitionExtensionInstall(session, {
          type: 'manifestRejected',
          error: policyResult.error,
        }),
      );
    }
  }

  const source: ExtensionInstallSource = {
    kind: 'protocol',
    manifestUrl: urlCheck.value,
    rawHandoffUrl: raw,
  };
  const preview = buildInstallPreview(manifestResult.value, source);
  session = transitionExtensionInstall(session, {
    type: 'manifestFetched',
    manifest: manifestResult.value,
    preview,
    source,
  });
  return ok(session);
}
