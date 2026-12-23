import type { AppResult } from '@app/shared';
import { createAppError, err, isPlainObject, ok } from '@app/shared';
import type {
  ExtensionInstallWarning,
  ExtensionRegistryEntry,
  ProviderContentFlags,
} from '@app/shared';
import { listExtensionRegistries, listInstalledExtensions, upsertExtensionRegistry } from '@app/db';
import type { AppDrizzleDb } from '@app/db';

import { fetchManifestFromUrl, validateManifestOrigin } from './manifest-fetch.js';
import type { ExtensionFetchEnvironment } from './manifest-fetch.js';
import type { ExtensionTrustDependencies, RegistryProviderEntry } from './prepare-install.js';
import {
  prepareManualExtensionInstall,
  prepareRegistryExtensionInstall,
} from './prepare-install.js';
import { confirmExtensionInstall } from './confirm-install.js';
import {
  loadTrustStateFor,
  saveTrustStateFor,
  withCatalogTrustLock,
  verificationOptionsFor,
} from './catalog-trust-store.js';
import {
  parseSignedRecipeDescriptor,
  publisherKeyRecordSchema,
  verifySignedRecipeDescriptor,
  type CatalogTrustState,
  type PublisherKeyRecord,
} from './registry-signatures.js';
import type { ExtensionInstallSession } from './install-types.js';
import type { ExtensionInstallPolicy } from './install-policy.js';
import type { ExtensionCoreDependencies } from './confirm-install.js';

export interface ExtensionRegistryImportDocument {
  readonly name: string;
  readonly registryUrl: string;
  readonly description?: string;
  readonly entries: readonly unknown[];
  /** Custom publisher public keys presented with the registry (TOFU candidates; never private). */
  readonly publisherKeys?: readonly PublisherKeyRecord[];
}

export interface ExtensionRegistryImportResult {
  readonly registry: ExtensionRegistryEntry;
  readonly entries: readonly RegistryProviderEntry[];
  readonly warnings: readonly ExtensionInstallWarning[];
  readonly publisherKeys?: readonly PublisherKeyRecord[];
}

export interface ExtensionRegistryExportEntry {
  readonly name: string;
  /** Provider source page; informational only. */
  readonly sourceUrl: string;
  /** Manifest URL recorded at install; absent for bundled providers. */
  readonly manifestUrl?: string;
  readonly installedVersion: string;
  readonly enabled: boolean;
  readonly registryUrl?: string;
}

/**
 * Importable extension list document (version 2).
 *
 * ```json
 * {
 *   "version": 2,
 *   "exportedAt": "2026-10-22T00:00:00.000Z",
 *   "registries": [{ "name": "Main", "registryUrl": "https://example.com/index.json" }],
 *   "providers": [
 *     {
 *       "name": "Demo",
 *       "sourceUrl": "https://example.com",
 *       "manifestUrl": "https://example.com/manifest.json",
 *       "installedVersion": "1.0.0",
 *       "enabled": true,
 *       "registryUrl": "https://example.com/index.json"
 *     }
 *   ],
 *   "warnings": []
 * }
 * ```
 *
 * Import fetches and validates every manifest through the normal install path;
 * it never executes provider code. Providers without a recorded manifest URL
 * are listed in `warnings` and skipped. Version 1 documents are accepted.
 */
export interface ExtensionRegistryExport {
  readonly version: 2;
  readonly exportedAt: string;
  readonly registries: readonly ExtensionRegistryEntry[];
  readonly providers: readonly ExtensionRegistryExportEntry[];
  readonly warnings: readonly ExtensionInstallWarning[];
}

/** One provider from an extension list document, normalized for preview. */
export interface ExtensionListProviderEntry {
  readonly name: string;
  readonly manifestUrl?: string;
  readonly installedVersion?: string;
  readonly enabled: boolean;
  readonly registryUrl?: string;
}

export type ExtensionImportKind = 'registry' | 'extension-list';

export interface ExtensionImportPreview {
  readonly kind: ExtensionImportKind;
  readonly registries: readonly ExtensionRegistryEntry[];
  /** Provider entries from a registry document, never persisted. */
  readonly entries: readonly RegistryProviderEntry[];
  /** Providers from an extension list export, fetched only after review. */
  readonly providers: readonly ExtensionListProviderEntry[];
  readonly warnings: readonly ExtensionInstallWarning[];
  /** Presented custom publisher keys for registry preview verification/trust UI. */
  readonly publisherKeys?: readonly PublisherKeyRecord[];
}

export interface ExtensionListImportSession {
  readonly entry: ExtensionListProviderEntry;
  readonly session: ExtensionInstallSession;
}

export interface ExtensionListImportPreparation {
  readonly registries: readonly ExtensionRegistryEntry[];
  readonly sessions: readonly ExtensionListImportSession[];
  readonly warnings: readonly ExtensionInstallWarning[];
}

export interface ExtensionListImportResult {
  readonly installed: readonly string[];
  readonly registries: number;
  readonly warnings: readonly ExtensionInstallWarning[];
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function parsePresentedPublisherKeys(raw: unknown): AppResult<readonly PublisherKeyRecord[]> {
  if (raw === undefined) return ok([]);
  if (!Array.isArray(raw) || raw.length > 64) {
    return err(
      createAppError({
        code: 'extensions.catalog.publisher_key_invalid',
        message: 'Registry publisher keys must be a bounded array of public key records.',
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
          message: 'Registry publisher key record is invalid (public keys only).',
        }),
      );
    }
    keys.push(parsed.data);
  }
  return ok(keys);
}

function validateDocument(input: unknown): AppResult<ExtensionRegistryImportDocument> {
  if (!isPlainObject(input)) {
    return err(
      createAppError({
        code: 'extensions.core.registry.invalid',
        message: 'Registry document must be an object.',
      }),
    );
  }
  if (!isNonEmptyString(input['name'])) {
    return err(
      createAppError({
        code: 'extensions.core.registry.invalid',
        message: 'Registry name is required.',
      }),
    );
  }
  if (!isNonEmptyString(input['registryUrl'])) {
    return err(
      createAppError({
        code: 'extensions.core.registry.invalid',
        message: 'Registry URL is required.',
      }),
    );
  }
  if (!Array.isArray(input['entries'])) {
    return err(
      createAppError({
        code: 'extensions.core.registry.invalid',
        message: 'Registry entries must be an array.',
      }),
    );
  }
  const publisherKeys = parsePresentedPublisherKeys(input['publisherKeys']);
  if (!publisherKeys.ok) return publisherKeys;
  return ok({
    name: String(input['name']),
    registryUrl: String(input['registryUrl']),
    ...(typeof input['description'] === 'string' ? { description: input['description'] } : {}),
    entries: input['entries'],
    ...(input['publisherKeys'] !== undefined ? { publisherKeys: publisherKeys.value } : {}),
  });
}

function hasSignedEntryFields(raw: Record<string, unknown>): boolean {
  return (
    'descriptor' in raw ||
    'signature' in raw ||
    'keyId' in raw ||
    'descriptorType' in raw ||
    'formatVersion' in raw
  );
}

function normalizeSignedEntry(
  raw: Record<string, unknown>,
  index: number,
): { entry?: RegistryProviderEntry; error?: AppResult<never> } {
  if (!isNonEmptyString(raw['name'])) {
    return {
      error: err(
        createAppError({
          code: 'extensions.catalog.descriptor_invalid',
          message: `Signed entry ${index} is missing a provider name.`,
        }),
      ),
    };
  }
  const descriptorResult = parseSignedRecipeDescriptor(raw['descriptor']);
  if (!descriptorResult.ok) return { error: descriptorResult };
  const descriptor = descriptorResult.value;
  const locator = validateManifestOrigin(descriptor.artifactLocator);
  if (!locator.ok) return { error: locator };
  if (isNonEmptyString(raw['manifestUrl'])) {
    const declared = validateManifestOrigin(String(raw['manifestUrl']));
    if (!declared.ok) return { error: declared };
    if (declared.value !== locator.value) {
      return {
        error: err(
          createAppError({
            code: 'extensions.catalog.artifact_mismatch',
            message: `Entry ${index} manifest URL does not match its signed artifact locator.`,
          }),
        ),
      };
    }
  }
  const entry: RegistryProviderEntry = {
    name: String(raw['name']),
    manifestUrl: locator.value,
    ...(typeof raw['description'] === 'string' ? { description: raw['description'] } : {}),
    publisher: descriptor.publisherId,
    languages: descriptor.languages,
    contentFlags: descriptor.contentFlags,
    descriptor,
  };
  return { entry };
}

function normalizeEntry(
  raw: unknown,
  index: number,
): { entry?: RegistryProviderEntry; warning?: ExtensionInstallWarning; error?: AppResult<never> } {
  if (!isPlainObject(raw)) {
    return {
      warning: {
        code: 'extensions.core.registry.bad_entry',
        message: `Entry ${index} is not an object.`,
        severity: 'warning',
        messageKey: 'extensions.warning.registry.entryNotObject',
        params: { index },
      },
    };
  }
  if (hasSignedEntryFields(raw)) return normalizeSignedEntry(raw, index);
  if (!isNonEmptyString(raw['name'])) {
    return {
      warning: {
        code: 'extensions.core.registry.bad_entry',
        message: `Entry ${index} is missing a provider name.`,
        severity: 'warning',
        messageKey: 'extensions.warning.registry.entryMissingName',
        params: { index },
      },
    };
  }
  if (!isNonEmptyString(raw['manifestUrl'])) {
    return {
      warning: {
        code: 'extensions.core.registry.bad_entry',
        message: `Entry ${index} is missing a manifest URL.`,
        severity: 'warning',
        messageKey: 'extensions.warning.registry.entryMissingManifestUrl',
        params: { index },
      },
    };
  }
  const urlCheck = validateManifestOrigin(String(raw['manifestUrl']));
  if (!urlCheck.ok) {
    return {
      warning: {
        code: 'extensions.core.registry.bad_entry',
        message: `Entry ${index} has invalid manifest URL: ${urlCheck.error.message}`,
        severity: 'warning',
        messageKey: 'extensions.warning.registry.entryInvalidManifestUrl',
        params: { index },
      },
    };
  }

  let contentFlags: ProviderContentFlags | undefined;
  const cf = raw['contentFlags'];
  if (isPlainObject(cf)) {
    if (
      typeof cf['nsfw'] === 'boolean' &&
      typeof cf['suggestive'] === 'boolean' &&
      typeof cf['violence'] === 'boolean'
    ) {
      contentFlags = { nsfw: cf['nsfw'], suggestive: cf['suggestive'], violence: cf['violence'] };
    }
  }

  const entry: RegistryProviderEntry = {
    name: String(raw['name']),
    manifestUrl: urlCheck.value,
    ...(typeof raw['description'] === 'string' ? { description: raw['description'] } : {}),
    ...(typeof raw['publisher'] === 'string' ? { publisher: raw['publisher'] } : {}),
    ...(Array.isArray(raw['languages']) && raw['languages'].every(isNonEmptyString)
      ? { languages: raw['languages'] as string[] }
      : {}),
    ...(contentFlags !== undefined ? { contentFlags } : {}),
  };

  return { entry };
}

/**
 * Validates a registry document and normalizes its entries without touching the
 * database, so the UI can preview warnings before the user confirms.
 */
export function parseExtensionRegistryDocument(
  input: unknown,
): AppResult<ExtensionRegistryImportResult> {
  const docResult = validateDocument(input);
  if (!docResult.ok) return docResult;
  const doc = docResult.value;

  const registryUrlResult = validateManifestOrigin(doc.registryUrl);
  if (!registryUrlResult.ok) {
    return err(registryUrlResult.error);
  }

  const entries: RegistryProviderEntry[] = [];
  const warnings: ExtensionInstallWarning[] = [];

  let signedEntryError: AppResult<never> | undefined;
  doc.entries.forEach((raw, index) => {
    if (signedEntryError !== undefined) return;
    const { entry, warning, error } = normalizeEntry(raw, index);
    if (error !== undefined) {
      signedEntryError = error;
      return;
    }
    if (warning) warnings.push(warning);
    if (entry) entries.push(entry);
  });
  if (signedEntryError !== undefined) return signedEntryError;

  const publisherKeys = doc.publisherKeys ?? [];
  const entriesWithKeys =
    publisherKeys.length === 0
      ? entries
      : entries.map((entry) =>
          entry.descriptor !== undefined ? { ...entry, publisherKeys } : entry,
        );
  return ok({
    registry: {
      name: doc.name,
      registryUrl: registryUrlResult.value,
      ...(doc.description !== undefined ? { description: doc.description } : {}),
    },
    entries: entriesWithKeys,
    warnings,
    ...(doc.publisherKeys !== undefined ? { publisherKeys } : {}),
  });
}

function normalizeRegistryMetadata(
  raw: unknown,
  index: number,
  warnings: ExtensionInstallWarning[],
): ExtensionRegistryEntry | undefined {
  if (!isPlainObject(raw)) {
    warnings.push({
      code: 'extensions.core.import.bad_registry',
      message: `Registry ${index} is not an object.`,
      severity: 'warning',
      messageKey: 'extensions.warning.import.registryNotObject',
      params: { index },
    });
    return undefined;
  }
  if (!isNonEmptyString(raw['name']) || !isNonEmptyString(raw['registryUrl'])) {
    warnings.push({
      code: 'extensions.core.import.bad_registry',
      message: `Registry ${index} needs a name and URL.`,
      severity: 'warning',
      messageKey: 'extensions.warning.import.registryNeedsNameUrl',
      params: { index },
    });
    return undefined;
  }
  const urlCheck = validateManifestOrigin(String(raw['registryUrl']));
  if (!urlCheck.ok) {
    warnings.push({
      code: 'extensions.core.import.bad_registry',
      message: `Registry ${index} has an invalid URL: ${urlCheck.error.message}`,
      severity: 'warning',
      messageKey: 'extensions.warning.import.registryInvalidUrl',
      params: { index },
    });
    return undefined;
  }
  return {
    name: String(raw['name']),
    registryUrl: urlCheck.value,
    ...(typeof raw['description'] === 'string' ? { description: raw['description'] } : {}),
  };
}

function normalizeProviderEntry(
  raw: unknown,
  index: number,
  warnings: ExtensionInstallWarning[],
): ExtensionListProviderEntry | undefined {
  if (!isPlainObject(raw) || !isNonEmptyString(raw['name'])) {
    warnings.push({
      code: 'extensions.core.import.bad_provider',
      message: `Extension ${index} is missing a provider name.`,
      severity: 'warning',
      messageKey: 'extensions.warning.import.providerMissingName',
      params: { index },
    });
    return undefined;
  }

  const name = String(raw['name']);
  let manifestUrl: string | undefined;
  if (!isNonEmptyString(raw['manifestUrl'])) {
    warnings.push({
      code: 'extensions.core.import.missing_manifest_url',
      message: `${name} has no recorded manifest URL and will be skipped.`,
      severity: 'warning',
      messageKey: 'extensions.warning.import.providerMissingManifestUrl',
      params: { name },
    });
  } else {
    const urlCheck = validateManifestOrigin(String(raw['manifestUrl']));
    if (!urlCheck.ok) {
      warnings.push({
        code: 'extensions.core.import.bad_manifest_url',
        message: `${name} has an invalid manifest URL and will be skipped: ${urlCheck.error.message}`,
        severity: 'warning',
        messageKey: 'extensions.warning.import.providerInvalidManifestUrl',
        params: { name },
      });
    } else {
      manifestUrl = urlCheck.value;
    }
  }

  let registryUrl: string | undefined;
  if (isNonEmptyString(raw['registryUrl'])) {
    const registryCheck = validateManifestOrigin(String(raw['registryUrl']));
    if (registryCheck.ok) registryUrl = registryCheck.value;
  }

  return {
    name,
    ...(manifestUrl !== undefined ? { manifestUrl } : {}),
    ...(typeof raw['installedVersion'] === 'string'
      ? { installedVersion: raw['installedVersion'] }
      : {}),
    enabled: raw['enabled'] !== false,
    ...(registryUrl !== undefined ? { registryUrl } : {}),
  };
}

function parseExtensionListDocument(
  input: Record<string, unknown>,
): AppResult<ExtensionImportPreview> {
  const version = input['version'];
  if (version !== 1 && version !== 2) {
    return err(
      createAppError({
        code: 'extensions.core.import.unsupported_version',
        message: 'Extension export version must be 1 or 2.',
      }),
    );
  }
  if (!Array.isArray(input['providers'])) {
    return err(
      createAppError({
        code: 'extensions.core.import.invalid',
        message: 'Extension export providers must be an array.',
      }),
    );
  }
  if (input['registries'] !== undefined && !Array.isArray(input['registries'])) {
    return err(
      createAppError({
        code: 'extensions.core.import.invalid',
        message: 'Extension export registries must be an array.',
      }),
    );
  }

  const warnings: ExtensionInstallWarning[] = [];
  const registries: ExtensionRegistryEntry[] = [];
  const registryRows = Array.isArray(input['registries']) ? input['registries'] : [];
  registryRows.forEach((raw, index) => {
    const registry = normalizeRegistryMetadata(raw, index, warnings);
    if (registry !== undefined) registries.push(registry);
  });

  const providers: ExtensionListProviderEntry[] = [];
  input['providers'].forEach((raw, index) => {
    const provider = normalizeProviderEntry(raw, index, warnings);
    if (provider !== undefined) providers.push(provider);
  });

  return ok({ kind: 'extension-list', registries, entries: [], providers, warnings });
}

/**
 * Accepts either a registry document or an installed-extension export and
 * normalizes it for preview. Neither form writes to the database here.
 */
export function parseExtensionImportDocument(input: unknown): AppResult<ExtensionImportPreview> {
  if (!isPlainObject(input)) {
    return err(
      createAppError({
        code: 'extensions.core.import.invalid',
        message: 'Import must be a JSON object.',
      }),
    );
  }
  if (Array.isArray(input['providers'])) {
    return parseExtensionListDocument(input);
  }
  if (Array.isArray(input['entries'])) {
    const parsed = parseExtensionRegistryDocument(input);
    if (!parsed.ok) return parsed;
    return ok({
      kind: 'registry',
      registries: [parsed.value.registry],
      entries: parsed.value.entries,
      providers: [],
      warnings: parsed.value.warnings,
      ...(parsed.value.publisherKeys !== undefined
        ? { publisherKeys: parsed.value.publisherKeys }
        : {}),
    });
  }
  return err(
    createAppError({
      code: 'extensions.core.import.invalid',
      message:
        'Expected a registry (name, registryUrl, entries) or an extension export (version, providers).',
    }),
  );
}

/**
 * Verifies every signed registry entry and advances the revision floor in the
 * supplied trust context. Legacy unsigned entries stay unverified (their
 * ordinary validation and explicit confirmation are unchanged); a malformed or
 * invalid signed entry fails the whole import typed before any write.
 */
export async function verifyExtensionRegistryEntries(
  entries: readonly RegistryProviderEntry[],
  trust: ExtensionTrustDependencies = {},
): Promise<
  AppResult<{
    readonly entries: readonly RegistryProviderEntry[];
    readonly trustState: CatalogTrustState | undefined;
  }>
> {
  if (!entries.some((entry) => entry.descriptor !== undefined)) {
    return ok({ entries: [...entries], trustState: undefined });
  }
  const stateResult = await loadTrustStateFor(trust);
  if (!stateResult.ok) return stateResult;
  let trustState = stateResult.value;
  const presentedKeys: PublisherKeyRecord[] = [];
  const seenPresented = new Set<string>();
  for (const key of [
    ...(trust.presentedKeys ?? []),
    ...entries.flatMap((entry) => entry.publisherKeys ?? []),
  ]) {
    const identity = `${key.keyId}\n${key.publisherId}\n${key.algorithm}\n${key.publicKey}`;
    if (seenPresented.has(identity)) continue;
    seenPresented.add(identity);
    presentedKeys.push(key);
  }
  const trusted = await verificationOptionsFor(
    { ...trust, ...(presentedKeys.length > 0 ? { presentedKeys } : {}) },
    trustState,
  );
  if (!trusted.ok) return trusted;
  const verifiedEntries: RegistryProviderEntry[] = [];
  for (const entry of entries) {
    if (entry.descriptor === undefined) {
      verifiedEntries.push(entry);
      continue;
    }
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- entries share one publisher revision floor and must verify in document order so a replay inside the same document cannot slip through.
    const verified = await verifySignedRecipeDescriptor(entry.descriptor, {
      ...trusted.value.options,
      trustState,
    });
    if (!verified.ok) return verified;
    trustState = verified.value.trustState;
    const descriptor = verified.value.descriptor;
    verifiedEntries.push({
      ...entry,
      verification: {
        registryId: descriptor.registryId,
        publisherId: descriptor.publisherId,
        keyId: descriptor.keyId,
        revision: descriptor.revision,
        keyTrust: verified.value.keyTrust,
      },
    });
  }
  return ok({ entries: verifiedEntries, trustState });
}

/**
 * Verifies the signed registry entries in an already parsed preview for
 * display before import confirmation. Pure verification: no fetch, no write,
 * and legacy unsigned entries stay explicitly unverified. A tampered signed
 * entry returns its typed verification error.
 */
export async function verifyExtensionImportPreview(
  preview: ExtensionImportPreview,
  trust: ExtensionTrustDependencies = {},
): Promise<AppResult<ExtensionImportPreview>> {
  if (preview.kind !== 'registry') return ok(preview);
  const verified = await verifyExtensionRegistryEntries(
    preview.entries,
    preview.publisherKeys !== undefined && trust.presentedKeys === undefined
      ? { ...trust, presentedKeys: preview.publisherKeys }
      : trust,
  );
  if (!verified.ok) return verified;
  return ok({ ...preview, entries: verified.value.entries });
}

/** Fetches a registry document over http(s) and returns its preview. */
export async function fetchExtensionRegistryDocumentFromUrl(
  url: string,
  environment: ExtensionFetchEnvironment,
  trust: ExtensionTrustDependencies = {},
): Promise<AppResult<ExtensionRegistryImportResult>> {
  const fetched = await fetchManifestFromUrl(url, environment, 'registry');
  if (!fetched.ok) return fetched;
  const parsed = parseExtensionRegistryDocument(fetched.value.json);
  if (!parsed.ok) return parsed;
  const verified = await verifyExtensionRegistryEntries(
    parsed.value.entries,
    parsed.value.publisherKeys !== undefined && trust.presentedKeys === undefined
      ? { ...trust, presentedKeys: parsed.value.publisherKeys }
      : trust,
  );
  if (!verified.ok) return verified;
  return ok({ ...parsed.value, entries: verified.value.entries });
}

/** Fetches a registry or extension export and keeps the raw document for import. */
export async function fetchExtensionImportDocumentFromUrl(
  url: string,
  environment: ExtensionFetchEnvironment,
  trust: ExtensionTrustDependencies = {},
): Promise<AppResult<{ document: unknown; preview: ExtensionImportPreview }>> {
  const fetched = await fetchManifestFromUrl(url, environment, 'import');
  if (!fetched.ok) return fetched;
  const preview = parseExtensionImportDocument(fetched.value.json);
  if (!preview.ok) return preview;
  if (preview.value.kind !== 'registry') {
    return ok({ document: fetched.value.json, preview: preview.value });
  }
  const verified = await verifyExtensionRegistryEntries(
    preview.value.entries,
    preview.value.publisherKeys !== undefined && trust.presentedKeys === undefined
      ? { ...trust, presentedKeys: preview.value.publisherKeys }
      : trust,
  );
  if (!verified.ok) return verified;
  return ok({
    document: fetched.value.json,
    preview: { ...preview.value, entries: verified.value.entries },
  });
}

export async function importExtensionRegistry(
  input: { readonly document: unknown },
  deps: { readonly db: AppDrizzleDb },
  trust: ExtensionTrustDependencies = {},
): Promise<AppResult<ExtensionRegistryImportResult>> {
  const parsed = parseExtensionRegistryDocument(input.document);
  if (!parsed.ok) return parsed;
  const context: ExtensionTrustDependencies = { ...trust, db: trust.db ?? deps.db };
  const verified = await withCatalogTrustLock(context.db ?? deps.db, async () => {
    const checked = await verifyExtensionRegistryEntries(parsed.value.entries, context);
    if (!checked.ok || checked.value.trustState === undefined) return checked;
    const saved = await saveTrustStateFor(context, checked.value.trustState);
    return saved.ok ? checked : saved;
  });
  if (!verified.ok) return verified;

  await upsertExtensionRegistry(deps.db, parsed.value.registry);
  return ok({ ...parsed.value, entries: verified.value.entries });
}

/**
 * Fetches and validates every provider manifest in an extension export so the
 * user can review names, publishers, flags and sources before consenting.
 * Failures become warnings; nothing is written or executed.
 */
export async function prepareExtensionImport(
  preview: ExtensionImportPreview,
  environment: ExtensionFetchEnvironment,
  policy?: ExtensionInstallPolicy,
  trust: ExtensionTrustDependencies = {},
): Promise<AppResult<ExtensionListImportPreparation>> {
  if (preview.kind !== 'extension-list') {
    return err(
      createAppError({
        code: 'extensions.core.import.not_extension_list',
        message: 'Only an extension export can install providers.',
      }),
    );
  }

  const sessions: ExtensionListImportSession[] = [];
  const warnings = [...preview.warnings];

  for (const entry of preview.providers) {
    if (entry.manifestUrl === undefined) continue;
    const prepared =
      entry.registryUrl !== undefined
        ? // react-doctor-disable-next-line react-doctor/async-await-in-loop -- prepares providers one at a time so an import does not fan out unbounded manifest fetches
          await prepareRegistryExtensionInstall(
            entry.registryUrl,
            { name: entry.name, manifestUrl: entry.manifestUrl },
            environment,
            policy,
            trust,
          )
        : await prepareManualExtensionInstall(entry.manifestUrl, environment, policy);

    if (!prepared.ok) {
      warnings.push({
        code: prepared.error.code,
        message: prepared.error.message,
        severity: 'warning',
      });
      continue;
    }
    if (prepared.value.step === 'awaitingConfirmation') {
      sessions.push({ entry, session: prepared.value });
      continue;
    }
    warnings.push({
      code: prepared.value.lastError?.code ?? 'extensions.core.import.provider_skipped',
      message:
        prepared.value.lastError?.message ??
        `${entry.name} could not be reviewed and will be skipped.`,
      severity: 'warning',
      ...(prepared.value.lastError === undefined
        ? {
            messageKey: 'extensions.warning.import.providerSkipped',
            params: { name: entry.name },
          }
        : {}),
    });
  }

  return ok({ registries: preview.registries, sessions, warnings });
}

/**
 * Persists the exported registry list and installs every reviewed provider
 * through the normal confirm flow. A failing provider is reported without
 * discarding the rest of the import.
 */
export async function confirmExtensionImport(
  preparation: ExtensionListImportPreparation,
  deps: ExtensionCoreDependencies,
): Promise<AppResult<ExtensionListImportResult>> {
  try {
    for (const registry of preparation.registries) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- upserts run in document order against one write lock; order is the existing behavior
      await upsertExtensionRegistry(deps.db, registry);
    }

    const warnings = [...preparation.warnings];
    const installed: string[] = [];
    for (const { entry, session } of preparation.sessions) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- one install at a time: each confirm writes through the normal flow and a failure becomes a warning for that entry
      const confirmed = await confirmExtensionInstall(session, deps, entry.enabled);
      if (!confirmed.ok) {
        warnings.push({
          code: confirmed.error.code,
          message: `${entry.name}: ${confirmed.error.message}`,
          severity: 'warning',
          messageKey: 'extensions.warning.import.providerFailed',
          params: { name: entry.name },
        });
        continue;
      }
      installed.push(entry.name);
    }

    return ok({ installed, registries: preparation.registries.length, warnings });
  } catch (e) {
    return err(
      createAppError({
        code: 'extensions.core.import.failed',
        message: 'Could not import extensions.',
        cause: e,
      }),
    );
  }
}

/**
 * Serializes installed registries and providers as the importable document
 * described by `ExtensionRegistryExport`. Providers installed before manifest
 * URLs were persisted are exported without one and flagged for skipping.
 */
export async function exportExtensionRegistryData(deps: {
  readonly db: AppDrizzleDb;
}): Promise<AppResult<ExtensionRegistryExport>> {
  try {
    const [registries, installed] = await Promise.all([
      listExtensionRegistries(deps.db),
      listInstalledExtensions(deps.db),
    ]);
    const warnings: ExtensionInstallWarning[] = [];
    const providers = installed.map((provider) => {
      if (provider.manifestUrl === undefined) {
        warnings.push({
          code: 'extensions.core.export.missing_manifest_url',
          message: `${provider.manifest.name} has no recorded manifest URL and will be skipped on import. Reinstall it from its manifest URL to include it.`,
          severity: 'warning',
          messageKey: 'extensions.warning.export.missingManifestUrl',
          params: { name: provider.manifest.name },
        });
      }
      return {
        name: provider.manifest.name,
        sourceUrl: provider.sourceUrl,
        ...(provider.manifestUrl !== undefined ? { manifestUrl: provider.manifestUrl } : {}),
        installedVersion: provider.installedVersion,
        enabled: provider.enabled,
        ...(provider.registryUrl !== undefined ? { registryUrl: provider.registryUrl } : {}),
      };
    });

    return ok({
      version: 2,
      exportedAt: new Date().toISOString(),
      registries,
      providers,
      warnings,
    });
  } catch (e) {
    return err(
      createAppError({
        code: 'extensions.core.registry.export_failed',
        message: 'Could not export installed extensions.',
        cause: e,
      }),
    );
  }
}
