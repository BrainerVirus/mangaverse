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
import type { PlatformAdapter } from '@app/platform';
import {
  isExtensionInstallProtocolUrl,
  isSafeExternalUrl,
  parseMangaverseInstallExtensionProviderUrl,
} from '@app/platform';

import {
  buildInstallPreview,
  createExtensionInstallSession,
  transitionExtensionInstall,
} from './install-session.js';
import type { ExtensionInstallSession, ExtensionInstallSource } from './install-types.js';
import { fetchManifestFromUrl, validateManifestOrigin } from './manifest-fetch.js';
import type { ExtensionFetchEnvironment } from './manifest-fetch.js';
import type { ExtensionInstallPolicy } from './install-policy.js';
import {
  currentExtensionInstallPolicy,
  validateManifestInstallPolicy,
  validateRecipeRuntime,
} from './install-policy.js';
import { recipeChecksum, recipeToManifest } from './recipe-manifest.js';

export interface RegistryProviderEntry {
  readonly name: string;
  readonly manifestUrl: string;
  readonly description?: string;
  readonly publisher?: string;
  readonly languages?: readonly string[];
  readonly contentFlags?: ProviderContentFlags;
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

export async function prepareRegistryExtensionInstall(
  registryUrl: string,
  entry: RegistryProviderEntry,
  environment: ExtensionFetchEnvironment,
  policy?: ExtensionInstallPolicy,
): Promise<AppResult<ExtensionInstallSession>> {
  const registryUrlResult = validateManifestOrigin(registryUrl);
  if (!registryUrlResult.ok) {
    return registryUrlResult;
  }
  const normalizedRegistryUrl = registryUrlResult.value;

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

export async function prepareProtocolExtensionInstall(
  platformAdapter: PlatformAdapter,
  environment: ExtensionFetchEnvironment,
  policy?: ExtensionInstallPolicy,
): Promise<AppResult<ExtensionInstallSession>> {
  const pending = await platformAdapter.protocol.getPendingInstallUrl();
  if (!pending.ok) {
    return err(pending.error);
  }

  const raw = pending.value;
  if (raw === null || raw === '') {
    return ok(createExtensionInstallSession());
  }

  let resolved: string;
  if (isExtensionInstallProtocolUrl(raw)) {
    const parsed = parseMangaverseInstallExtensionProviderUrl(raw);
    if (!parsed.ok) {
      return ok(
        transitionExtensionInstall(createExtensionInstallSession(), {
          type: 'manifestRejected',
          error: parsed.error,
        }),
      );
    }
    resolved = parsed.value;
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
