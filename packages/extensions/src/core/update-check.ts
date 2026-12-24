import type { AppDrizzleDb } from '@app/db';
import { listInstalledExtensions } from '@app/db';
import type { AppResult, ExtensionInstallMetadata, ProviderManifest } from '@app/shared';
import { createAppError, err, withoutRecipeFields } from '@app/shared';
import type { ExtensionCoreDependencies } from './confirm-install.js';

import { recordExtensionLog, sanitizeLogMessage } from './extension-logs.js';
import { compareSemver } from './health-check.js';
import { fetchAndValidateManifestFromUrl } from './manifest-fetch.js';
import { updateInstalledProviderManifest } from './providers-ops.js';
import {
  currentExtensionInstallPolicy,
  validateManifestInstallPolicy,
  type ExtensionInstallPolicy,
} from './install-policy.js';
import {
  checkInstalledRecipe,
  confirmRecipeInstall,
  prepareRecipeInstallFromUrl,
  type RecipeInstallReview,
} from './recipe-install.js';
import { canonicalDocumentJson, recipeToManifest } from './recipe-manifest.js';
import { publisherKeyFingerprint } from './registry-signatures.js';
import { loadCatalogTrustState } from './catalog-trust-store.js';
import {
  findListing,
  findPause,
  loadSourceTrust,
  type SourceTrust,
  type SourceTrustDependencies,
} from './catalog/trust.js';
import type { VerifiedCatalogSource } from './catalog/verify.js';
import { hostVersionAtLeast } from './host-version.js';
import {
  isBundledCodeInstall,
  loadInstallLifecycles,
  loadRecordedKeyFingerprint,
} from './install-lifecycle.js';

export type ProviderUpdateStatus =
  | 'available'
  | 'up-to-date'
  | 'older'
  | 'no-manifest-url'
  /** The catalogue has no update this app may install: unlisted, paused or not for this app. */
  | 'not-offered'
  | 'invalid'
  | 'network-error'
  | 'cancelled';

/** Why an available update must be read before it is applied. */
export type ProviderUpdateReviewReason =
  | 'domains'
  | 'permissions'
  | 'content-flags'
  | 'publisher-key'
  | 'provider-refused'
  | 'web-access';

type ContentFlag = 'nsfw' | 'suggestive' | 'violence';

/** Exactly what an update adds over the installed row. */
export interface ProviderUpdateAdditions {
  readonly domains: readonly string[];
  readonly permissions: readonly string[];
  readonly contentFlags: readonly ContentFlag[];
}

export interface ProviderUpdateCheck {
  readonly providerId: string;
  readonly status: ProviderUpdateStatus;
  readonly currentVersion: string;
  readonly checkedAt: string;
  readonly remoteVersion?: string;
  readonly message?: string;
  /** Present only when the remote manifest is valid and newer. */
  readonly remoteManifest?: ProviderManifest;
  /** Set when `status` is `available`: true when one tap must not apply it. */
  readonly requiresConfirmation?: boolean;
  /** The download is another release than the catalogue lists, so the saved list may be old. */
  readonly notPublished?: true;
  readonly reviewReasons?: readonly ProviderUpdateReviewReason[];
  readonly additions?: ProviderUpdateAdditions;
}

interface UpdateReview {
  readonly reviewReasons: readonly ProviderUpdateReviewReason[];
  readonly additions: ProviderUpdateAdditions;
}

export interface ProviderUpdateDependencies extends Omit<SourceTrustDependencies, 'now'> {
  readonly db: AppDrizzleDb;
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
  readonly policy?: ExtensionInstallPolicy;
  readonly verificationNow?: () => number;
}

type ComparisonDependencies = Omit<ProviderUpdateDependencies, 'fetch' | 'signal' | 'timeoutMs'>;

const reviewedUpdates = new WeakMap<
  ProviderManifest,
  {
    readonly reviewed: string;
    readonly installed: ExtensionInstallMetadata;
    readonly recipe?: RecipeInstallReview;
  }
>();

const NETWORK_CODES = new Set([
  'extensions.core.fetch.failed',
  'extensions.core.fetch.timeout',
  'extensions.core.fetch.http_error',
]);

function added(next: readonly string[], previous: readonly string[]): readonly string[] {
  const known = new Set(previous);
  return next.filter((value) => !known.has(value));
}

/** What an update brings, from a fetched manifest or from its signed catalogue entry. */
interface UpdateOffer {
  readonly domains: readonly string[];
  readonly permissions: readonly string[];
  readonly contentFlags: Readonly<Record<ContentFlag, boolean>>;
  readonly publisherId: string | undefined;
  /** The key that verified it; absent when it is not signed. */
  readonly keyFingerprint: string | undefined;
  readonly runsOnWeb: boolean;
}

function trustDependencies(deps: ComparisonDependencies) {
  return {
    db: deps.db,
    ...(deps.trustRoot === undefined ? {} : { trustRoot: deps.trustRoot }),
    ...(deps.catalogKeys === undefined ? {} : { catalogKeys: deps.catalogKeys }),
    ...(deps.verificationNow === undefined ? {} : { now: deps.verificationNow }),
    ...(deps.subtle === undefined ? {} : { subtle: deps.subtle }),
  };
}

function runtimeOf(deps: ComparisonDependencies) {
  return (deps.policy ?? currentExtensionInstallPolicy()).runtime;
}

/**
 * What widens between the installed row and the offered one. Anything that
 * cannot be proven unchanged counts as changed.
 */
async function reviewUpdate(
  installed: ExtensionInstallMetadata,
  offer: UpdateOffer,
  deps: ComparisonDependencies,
): Promise<UpdateReview> {
  const previous = installed.manifest;
  const reasons: ProviderUpdateReviewReason[] = [];
  const flags = ['nsfw', 'suggestive', 'violence'] as const;
  const additions: ProviderUpdateAdditions = {
    domains: added(offer.domains, previous.network?.domains ?? []),
    permissions: added(offer.permissions, previous.permissions),
    contentFlags: flags.filter((flag) => offer.contentFlags[flag] && !previous.contentFlags[flag]),
  };
  if (additions.domains.length > 0) reasons.push('domains');
  if (additions.permissions.length > 0) reasons.push('permissions');
  if (additions.contentFlags.length > 0) reasons.push('content-flags');
  const providerId = String(installed.id);
  let keyChanged = previous.source.publisher !== offer.publisherId;
  if (!keyChanged && offer.keyFingerprint !== undefined) {
    const recorded = await loadRecordedKeyFingerprint(deps.db, providerId);
    keyChanged =
      previous.signature === undefined || !recorded.ok || recorded.value !== offer.keyFingerprint;
  }
  if (keyChanged) reasons.push('publisher-key');
  // A confirmed install records Keep or clears a hold, so a refused row is never one tap.
  const lifecycles = await loadInstallLifecycles(trustDependencies(deps), [installed]);
  if (!lifecycles.ok || lifecycles.value.get(providerId)?.refusal !== null) {
    reasons.push('provider-refused');
  }
  // The web app runs only approved releases. Losing approval drops the provider
  // there, and the revision floor then blocks going back.
  if (
    runtimeOf(deps) === 'web' &&
    lifecycles.ok &&
    lifecycles.value.get(providerId)?.webGateway !== undefined &&
    !offer.runsOnWeb
  ) {
    reasons.push('web-access');
  }
  return { reviewReasons: reasons, additions };
}

function manifestOffer(
  remote: ProviderManifest,
  recipe: RecipeInstallReview | undefined,
): UpdateOffer {
  const signed = recipe?.authenticity.status === 'verified' ? recipe.authenticity : undefined;
  return {
    domains: remote.network?.domains ?? [],
    permissions: remote.permissions,
    contentFlags: remote.contentFlags,
    publisherId: signed?.publisherId ?? remote.source.publisher,
    keyFingerprint: signed?.keyTrust.fingerprint,
    runsOnWeb: recipe?.desktopOnly === false,
  };
}

async function loadSources(deps: ComparisonDependencies): Promise<AppResult<SourceTrust>> {
  const trustState = await loadCatalogTrustState(deps.db);
  return trustState.ok ? loadSourceTrust(trustDependencies(deps), trustState.value) : trustState;
}

interface Comparison {
  readonly status: ProviderUpdateStatus;
  readonly message: string;
  readonly remoteVersion?: string;
  readonly review?: UpdateReview;
  /** Set when `status` is `available`. */
  readonly listing?: VerifiedCatalogSource;
}

function notOffered(message: string): Comparison {
  return { status: 'not-offered', message };
}

/** Compares an installed source with its catalogue entry. Makes no request. */
async function compareWithListing(
  entry: ExtensionInstallMetadata,
  sources: SourceTrust,
  deps: ComparisonDependencies,
): Promise<Comparison> {
  if (isBundledCodeInstall(entry)) {
    return { status: 'up-to-date', message: 'This provider is updated with the app.' };
  }
  if (sources.catalog === null) {
    return notOffered('The source catalogue has expired, so it offers no updates.');
  }
  const release = {
    providerId: String(entry.id),
    publisherId: entry.manifest.source.publisher,
    digest: entry.checksum,
  };
  if (findPause(sources, release) !== null) {
    return notOffered('This source is paused, so it gets no updates for now.');
  }
  const listing = findListing(sources.catalog, entry);
  if (listing === undefined) {
    return notOffered('MangaVerse does not publish updates for this source.');
  }
  const { descriptor } = listing;
  const remoteVersion = descriptor.version;
  const comparison = compareSemver(remoteVersion, entry.installedVersion);
  if (comparison === null) {
    return { status: 'invalid', message: 'The installed version is not valid semver.' };
  }
  if (comparison === 0) {
    return {
      status: 'up-to-date',
      remoteVersion,
      message: `Provider is up to date at v${remoteVersion}.`,
    };
  }
  if (comparison < 0) {
    return {
      status: 'older',
      remoteVersion,
      message: `Published version v${remoteVersion} is older than installed v${entry.installedVersion}.`,
    };
  }
  const { appVersion } = deps.policy ?? currentExtensionInstallPolicy();
  if (
    descriptor.minHostVersion !== undefined &&
    (appVersion === undefined || hostVersionAtLeast(appVersion, descriptor.minHostVersion) !== true)
  ) {
    return notOffered(`Version v${remoteVersion} needs a newer app version.`);
  }
  const runsOnWeb = listing.webReleases.some(
    (release) => release.recipeDigest === descriptor.digest,
  );
  if (runtimeOf(deps) === 'web' && !runsOnWeb) {
    return notOffered(`Version v${remoteVersion} is available only in the desktop app.`);
  }
  const fingerprint = await publisherKeyFingerprint(listing.publisherKey, deps.subtle);
  if (!fingerprint.ok) {
    return { status: 'invalid', message: sanitizeLogMessage(fingerprint.error.message) };
  }
  const review = await reviewUpdate(
    entry,
    {
      domains: descriptor.declaredDomains,
      permissions: descriptor.permissions,
      contentFlags: descriptor.contentFlags,
      publisherId: descriptor.publisherId,
      keyFingerprint: fingerprint.value,
      runsOnWeb,
    },
    deps,
  );
  return {
    status: 'available',
    remoteVersion,
    message: `Update available: v${remoteVersion}.`,
    review,
    listing,
  };
}

function reviewFields(review: UpdateReview | undefined) {
  return review === undefined
    ? {}
    : {
        requiresConfirmation: review.reviewReasons.length > 0,
        reviewReasons: review.reviewReasons,
        additions: review.additions,
      };
}

/**
 * One check per installed source against the saved catalogue, without any request. Empty when
 * this device never got a catalogue. An available check carries no manifest: applying it
 * starts with `checkProviderUpdate`, which fetches and verifies the release.
 */
export async function compareInstalledWithCatalog(
  deps: ComparisonDependencies,
): Promise<readonly ProviderUpdateCheck[]> {
  const sources = await loadSources(deps);
  if (!sources.ok || sources.value.limits === null) return [];
  const installed = await listInstalledExtensions(deps.db);
  const checkedAt = (deps.now ?? (() => new Date()))().toISOString();
  return Promise.all(
    installed.map(async (entry) => {
      const { status, message, remoteVersion, review } = await compareWithListing(
        entry,
        sources.value,
        deps,
      );
      return {
        providerId: String(entry.id),
        status,
        currentVersion: entry.installedVersion,
        checkedAt,
        message,
        ...(remoteVersion === undefined ? {} : { remoteVersion }),
        ...reviewFields(review),
      };
    }),
  );
}

/**
 * Compares the provider with the catalogue and fetches only a newer release. Without a
 * catalogue it asks the stored manifest URL. Both use the same validated fetch path as an
 * install. Never executes provider code and never writes installation state.
 */
export async function checkProviderUpdate(
  providerId: string,
  deps: ProviderUpdateDependencies,
): Promise<ProviderUpdateCheck> {
  const checkedAt = (deps.now ?? (() => new Date()))().toISOString();
  const installed = await listInstalledExtensions(deps.db);
  const metadata = installed.find((entry) => String(entry.id) === providerId);

  const finish = async (
    status: ProviderUpdateStatus,
    extra: {
      readonly remoteVersion?: string;
      readonly message?: string;
      readonly remoteManifest?: ProviderManifest;
      readonly review?: UpdateReview;
      readonly notPublished?: boolean;
    } = {},
  ): Promise<ProviderUpdateCheck> => {
    if (status !== 'cancelled') {
      await recordExtensionLog(deps.db, {
        providerId,
        level:
          status === 'invalid'
            ? 'error'
            : status === 'network-error' || status === 'older' || status === 'no-manifest-url'
              ? 'warn'
              : 'info',
        code: `extensions.update_check.${status}`,
        message: extra.message ?? `Update check: ${status}.`,
        details: { operation: 'update-check', version: metadata?.installedVersion },
      });
    }
    return {
      providerId,
      status,
      currentVersion: metadata?.installedVersion ?? '',
      checkedAt,
      ...(extra.remoteVersion !== undefined ? { remoteVersion: extra.remoteVersion } : {}),
      ...(extra.message !== undefined ? { message: extra.message } : {}),
      ...(extra.remoteManifest !== undefined ? { remoteManifest: extra.remoteManifest } : {}),
      ...(extra.notPublished === true ? { notPublished: true } : {}),
      ...reviewFields(extra.review),
    };
  };

  if (metadata === undefined) {
    return finish('invalid', { message: 'Provider is not installed.' });
  }

  const depsWithPolicy = {
    ...trustDependencies(deps),
    ...(deps.policy === undefined ? {} : { policy: deps.policy }),
  };
  const isRecipe = metadata.manifest.recipe !== undefined;
  const allowed = isRecipe
    ? await checkInstalledRecipe(metadata, deps.policy)
    : validateManifestInstallPolicy(metadata.manifest, deps.policy, metadata.manifestUrl);
  if (!allowed.ok) return finish('invalid', { message: sanitizeLogMessage(allowed.error.message) });

  const sources = await loadSources(deps);
  if (!sources.ok) {
    return finish('invalid', { message: sanitizeLogMessage(sources.error.message) });
  }
  let published: VerifiedCatalogSource | undefined;
  if (sources.value.limits !== null) {
    const { status, listing, ...compared } = await compareWithListing(
      metadata,
      sources.value,
      deps,
    );
    if (listing === undefined) return finish(status, compared);
    published = listing;
  }

  const updateUrl = published?.bundleUrl ?? metadata.manifestUrl;
  if (updateUrl === undefined) {
    return finish('no-manifest-url', {
      message: 'No manifest URL is recorded for this provider, so updates cannot be checked.',
    });
  }

  const environment = {
    fetch: deps.fetch,
    ...(deps.signal !== undefined ? { signal: deps.signal } : {}),
    ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
  };
  const fetched = isRecipe
    ? await prepareRecipeInstallFromUrl(updateUrl, environment, depsWithPolicy)
    : await fetchAndValidateManifestFromUrl(updateUrl, environment);

  if (!fetched.ok) {
    if (fetched.error.code === 'extensions.core.fetch.aborted') {
      return finish('cancelled');
    }
    if (NETWORK_CODES.has(fetched.error.code)) {
      return finish('network-error', {
        message: sanitizeLogMessage(fetched.error.message),
      });
    }
    return finish('invalid', {
      message: sanitizeLogMessage(fetched.error.message),
      notPublished: fetched.error.code === 'extensions.source.not_published',
    });
  }

  const remote = fetched.value;
  const isRecipeReview = 'providerId' in remote;
  if (String(isRecipeReview ? remote.providerId : remote.id) !== String(metadata.id)) {
    return finish('invalid', {
      message: 'Remote manifest belongs to a different provider.',
      remoteVersion: remote.version,
    });
  }
  if (!isRecipeReview) {
    const remoteAllowed = validateManifestInstallPolicy(remote, deps.policy, updateUrl);
    if (!remoteAllowed.ok)
      return finish('invalid', { message: sanitizeLogMessage(remoteAllowed.error.message) });
  }
  if (
    isRecipeReview &&
    metadata.manifest.signature !== undefined &&
    remote.authenticity.status !== 'verified'
  ) {
    return finish('invalid', {
      message: 'Signed install requires a signed descriptor update.',
    });
  }

  if (published !== undefined && remote.checksum !== published.descriptor.digest) {
    return finish('invalid', {
      message: 'The downloaded version is not the one the catalogue publishes.',
      notPublished: true,
    });
  }

  const comparison = compareSemver(remote.version, metadata.installedVersion);
  if (comparison === null) {
    return finish('invalid', {
      message: 'Remote manifest version is not valid semver.',
      remoteVersion: remote.version,
    });
  }

  if (comparison > 0) {
    if (isRecipeReview) {
      const remoteManifest = recipeToManifest(remote.recipe, {
        checksum: remote.checksum,
        manifestUrl: updateUrl,
      });
      reviewedUpdates.set(remoteManifest, {
        reviewed: canonicalDocumentJson(remoteManifest),
        installed: metadata,
        recipe: remote,
      });
      const review = await reviewUpdate(metadata, manifestOffer(remoteManifest, remote), deps);
      const domainsAdded = remote.update?.domainsAdded ?? [];
      const removed = remote.update?.domainsRemoved ?? [];
      return finish('available', {
        remoteVersion: remote.version,
        message: [
          `Update available: v${remote.version}.`,
          domainsAdded.length > 0 ? `Network domains added: ${domainsAdded.join(', ')}.` : '',
          removed.length > 0 ? `Network domains removed: ${removed.join(', ')}.` : '',
        ]
          .filter(Boolean)
          .join(' '),
        remoteManifest,
        review,
      });
    }
    const remoteManifest = withoutRecipeFields(remote);
    reviewedUpdates.set(remoteManifest, {
      reviewed: canonicalDocumentJson(remoteManifest),
      installed: metadata,
    });
    const review = await reviewUpdate(metadata, manifestOffer(remoteManifest, undefined), deps);
    return finish('available', {
      remoteVersion: remote.version,
      message: `Update available: v${remote.version}.`,
      remoteManifest,
      review,
    });
  }
  if (comparison < 0) {
    return finish('older', {
      remoteVersion: remote.version,
      message: `Remote version v${remote.version} is older than installed v${metadata.installedVersion}.`,
    });
  }
  return finish('up-to-date', {
    remoteVersion: remote.version,
    message: `Provider is up to date at v${remote.version}.`,
  });
}

const DEFAULT_CHECK_CONCURRENCY = 3;

/**
 * Checks the installed providers, a few at a time: every one against the catalogue, or, while
 * this device has none, the ones that record a manifest URL.
 * Each goes through `checkProviderUpdate`; one failure never fails the batch.
 */
export async function checkAllProviderUpdates(
  deps: ProviderUpdateDependencies & { readonly concurrency?: number },
): Promise<readonly ProviderUpdateCheck[]> {
  const [installed, sources] = await Promise.all([
    listInstalledExtensions(deps.db),
    loadSources(deps),
  ]);
  const queue =
    sources.ok && sources.value.limits !== null
      ? installed
      : installed.filter((entry) => entry.manifestUrl !== undefined);
  const results: ProviderUpdateCheck[] = [];
  let next = 0;

  const unchecked = (
    entry: ExtensionInstallMetadata,
    status: 'cancelled' | 'invalid',
    message?: string,
  ): ProviderUpdateCheck => ({
    providerId: String(entry.id),
    status,
    currentVersion: entry.installedVersion,
    checkedAt: (deps.now ?? (() => new Date()))().toISOString(),
    ...(message === undefined ? {} : { message }),
  });

  const worker = async (): Promise<void> => {
    for (let index = next++; index < queue.length; index = next++) {
      const entry = queue[index]!;
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- each worker is one slot of the bounded pool.
      results[index] = deps.signal?.aborted
        ? unchecked(entry, 'cancelled')
        : await checkProviderUpdate(String(entry.id), deps).catch((cause: unknown) =>
            unchecked(
              entry,
              'invalid',
              sanitizeLogMessage(cause instanceof Error ? cause.message : 'Update check failed.'),
            ),
          );
    }
  };

  const slots = Math.max(1, Math.floor(deps.concurrency ?? DEFAULT_CHECK_CONCURRENCY));
  await Promise.all(Array.from({ length: Math.min(slots, queue.length) }, worker));
  return results;
}

/**
 * Applies an already validated, confirmed remote manifest through the existing
 * update op. Enabled state, settings and uninstall behavior are untouched.
 */
export async function applyProviderUpdate(
  providerId: string,
  remoteManifest: ProviderManifest,
  deps: ExtensionCoreDependencies,
): Promise<AppResult<void>> {
  const installed = await listInstalledExtensions(deps.db);
  const metadata = installed.find((entry) => String(entry.id) === providerId);
  if (metadata === undefined) {
    return err(
      createAppError({
        code: 'extensions.update.not_installed',
        message: 'Provider is not installed.',
      }),
    );
  }

  const comparison = compareSemver(remoteManifest.version, metadata.installedVersion);
  if (comparison === null || comparison <= 0) {
    return err(
      createAppError({
        code: 'extensions.update.not_newer',
        message: 'Remote manifest is not a newer valid version.',
        details: {
          installedVersion: metadata.installedVersion,
          remoteVersion: remoteManifest.version,
        },
      }),
    );
  }

  const review = reviewedUpdates.get(remoteManifest);
  if (
    review === undefined ||
    canonicalDocumentJson(remoteManifest) !== review.reviewed ||
    String(review.installed.id) !== providerId
  ) {
    return err(
      createAppError({
        code: 'extensions.update.review_changed',
        message: 'The update changed or was not reviewed. Check for updates again.',
      }),
    );
  }
  if (review.recipe !== undefined) return confirmRecipeInstall(review.recipe, deps);
  return updateInstalledProviderManifest(providerId, remoteManifest, {
    ...deps,
    reviewedInstall: review.installed,
  });
}
