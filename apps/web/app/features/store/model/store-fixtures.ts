/** Shared builders for the store model tests. */
import type {
  InstallLifecycle,
  ProviderUpdateCheck,
  VerifiedCatalogSource,
} from '@app/extensions/core';
import {
  toExtensionInstallId,
  toProviderId,
  type ExtensionInstallMetadata,
  type ProviderManifest,
} from '@app/shared';

import { buildStoreSources, type StoreInput, type StoreSource } from './store-source.js';

export const NOW = Date.parse('2027-02-15T12:00:00Z');
const DIGEST = 'a'.repeat(64);

type Listing = VerifiedCatalogSource;
type ListingOverrides = Partial<
  Pick<Listing, 'name' | 'kind' | 'publishedAt' | 'platforms' | 'webReleases' | 'pitch'>
> & {
  readonly languages?: string[];
  readonly nsfw?: boolean;
  readonly minHostVersion?: string;
  readonly draft?: boolean;
  readonly pausedReason?: Listing['pitch'];
};

const text = (en: string, es: string) => ({ en, es });

export function listing(id: string, overrides: ListingOverrides = {}): Listing {
  const { languages, nsfw, minHostVersion, draft, pausedReason, ...fields } = overrides;
  const base = {
    id,
    name: id,
    kind: 'manga' as const,
    pitch: text('Pitch', 'Lema'),
    description: text('Description', 'Descripción'),
    releaseNotes: text('Notes', 'Notas'),
    publishedAt: '2026-06-01T00:00:00Z',
    updatedAt: '2026-06-01T00:00:00Z',
    platforms: ['desktop' as const, 'web' as const],
    bundleUrl: `https://family.example/signed/${id}.json`,
    webReleases: [{ recipeDigest: DIGEST, gatewayVersion: '1.0.0', gatewayDigest: DIGEST }],
    descriptor: {
      formatVersion: 2 as const,
      descriptorType: 'recipe' as const,
      registryId: 'family',
      publisherId: 'family',
      providerId: id,
      version: '1.0.0',
      revision: 1,
      keyId: 'family-key',
      digest: DIGEST,
      artifactLocator: `https://family.example/${id}.json`,
      declaredDomains: ['site.example'],
      permissions: ['network.http'],
      operations: ['search' as const],
      languages: languages ?? ['es'],
      contentFlags: { nsfw: nsfw ?? false, suggestive: false, violence: false },
      signature: 'signature',
      ...(minHostVersion === undefined ? {} : { minHostVersion }),
    },
    publisherKey: {
      keyId: 'family-key',
      publisherId: 'family',
      algorithm: 'Ed25519' as const,
      publicKey: 'key',
      status: 'active' as const,
    },
    ...fields,
  };
  if (pausedReason !== undefined) return { ...base, status: 'paused', pausedReason };
  return { ...base, status: draft === true ? 'draft' : 'available' };
}

interface InstallOverrides {
  /** `null` is an unsigned recipe. */
  readonly publisher?: string | null;
  readonly enabled?: boolean;
  readonly nsfw?: boolean;
  readonly languages?: readonly string[];
}

export function install(id: string, overrides: InstallOverrides = {}): ExtensionInstallMetadata {
  const publisher = overrides.publisher === undefined ? 'family' : overrides.publisher;
  const manifest: ProviderManifest = {
    id: toProviderId(id),
    name: `${id} installed`,
    version: '1.0.0',
    source: { url: 'https://site.example', ...(publisher === null ? {} : { publisher }) },
    compatibility: { platforms: ['desktop', 'web'] },
    capabilities: {},
    permissions: ['network.http'],
    languages: overrides.languages ?? ['es'],
    contentFlags: { nsfw: overrides.nsfw ?? false, suggestive: false, violence: false },
    ...(publisher === null ? {} : { signature: 'signature' }),
  };
  return {
    id: toExtensionInstallId(id),
    manifest,
    sourceUrl: 'https://site.example',
    installedVersion: '1.0.0',
    enabled: overrides.enabled ?? true,
    installedAt: '2027-01-01T00:00:00Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  };
}

export function lifecycle(
  providerId: string,
  overrides: Partial<InstallLifecycle> = {},
): InstallLifecycle {
  const trustClass = overrides.trustClass ?? 'signed-trusted';
  return {
    providerId,
    trustClass,
    officialKey: overrides.officialKey ?? trustClass === 'signed-trusted',
    revokedBy: null,
    decision: null,
    needsDecision: false,
    heldByDefault: false,
    pause: null,
    webRefusal: null,
    refusal: null,
    canReinstall: false,
    canDecline: false,
    canHold: false,
    ...overrides,
  };
}

export function update(
  providerId: string,
  overrides: Partial<ProviderUpdateCheck> = {},
): ProviderUpdateCheck {
  return {
    providerId,
    status: 'available',
    currentVersion: '1.0.0',
    remoteVersion: '1.1.0',
    checkedAt: '2027-02-15T11:00:00Z',
    requiresConfirmation: false,
    ...overrides,
  };
}

export const BROKEN = {
  firstFailureAt: '2027-02-14T09:00:00.000Z',
  lastFailureAt: '2027-02-14T10:00:00.000Z',
  failureCount: 3,
} as const;

type InputOverrides = Partial<Omit<StoreInput, 'catalog' | 'lifecycles' | 'updates'>> & {
  readonly listings?: readonly Listing[] | null;
  readonly lifecycles?: readonly InstallLifecycle[];
  readonly updates?: readonly ProviderUpdateCheck[];
};

export function build(overrides: InputOverrides = {}): StoreSource[] {
  const { listings = [], lifecycles = [], updates = [], ...fields } = overrides;
  return buildStoreSources({
    catalog:
      listings === null
        ? null
        : {
            sources: listings,
            trustRoot: {
              formatVersion: 1,
              keys: [listing('any').publisherKey],
              revokedKeys: [],
              revokedDigests: [],
            },
          },
    expired: null,
    installed: [],
    lifecycles: new Map(lifecycles.map((item) => [item.providerId, item])),
    statuses: {},
    updates: new Map(updates.map((item) => [item.providerId, item])),
    runtime: 'desktop',
    appVersion: '1.2.0',
    locale: 'es',
    explicitContent: false,
    showDrafts: false,
    now: NOW,
    ...fields,
  });
}

/** The one source with this id, without the bundled MangaDex. */
export function buildOne(id: string, overrides: InputOverrides): StoreSource | undefined {
  return build(overrides).find((source) => source.id === id);
}
