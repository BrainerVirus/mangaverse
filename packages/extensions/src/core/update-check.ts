import type { AppDrizzleDb } from '@app/db';
import { listInstalledExtensions } from '@app/db';
import type { AppResult, ExtensionInstallMetadata, ProviderManifest } from '@app/shared';
import { createAppError, err, withoutRecipeFields } from '@app/shared';
import type { ExtensionCoreDependencies } from './confirm-install.js';

import { recordExtensionLog, sanitizeLogMessage } from './extension-logs.js';
import { compareSemver } from './health-check.js';
import { fetchAndValidateManifestFromUrl } from './manifest-fetch.js';
import { updateInstalledProviderManifest } from './providers-ops.js';
import { validateManifestInstallPolicy, type ExtensionInstallPolicy } from './install-policy.js';
import {
  checkInstalledRecipe,
  confirmRecipeInstall,
  prepareRecipeInstallFromUrl,
  type RecipeInstallReview,
} from './recipe-install.js';
import { canonicalDocumentJson, recipeToManifest } from './recipe-manifest.js';
import type { CatalogTrustRoot } from './registry-signatures.js';
import { loadInstallLifecycles, loadRecordedKeyFingerprint } from './install-lifecycle.js';

export type ProviderUpdateStatus =
  | 'available'
  | 'up-to-date'
  | 'older'
  | 'no-manifest-url'
  | 'invalid'
  | 'network-error'
  | 'cancelled';

/** Why an available update must be read before it is applied. */
export type ProviderUpdateReviewReason =
  | 'domains'
  | 'permissions'
  | 'content-flags'
  | 'publisher-key'
  | 'provider-refused';

const REVIEW_REASON_MESSAGES: Readonly<Record<ProviderUpdateReviewReason, string>> = {
  domains: 'It reaches new network domains.',
  permissions: 'It requests new permissions.',
  'content-flags': 'It adds content flags.',
  'publisher-key': 'Its publisher key changed or cannot be matched to the installed one.',
  'provider-refused': 'This provider is on hold or revoked.',
};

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
  readonly reviewReasons?: readonly ProviderUpdateReviewReason[];
}

export interface ProviderUpdateDependencies {
  readonly db: AppDrizzleDb;
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
  readonly policy?: ExtensionInstallPolicy;
  readonly trustRoot?: CatalogTrustRoot;
  readonly verificationNow?: () => number;
  readonly subtle?: SubtleCrypto | null;
}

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

function adds(next: readonly string[], previous: readonly string[]): boolean {
  const known = new Set(previous);
  return next.some((value) => !known.has(value));
}

/**
 * What widens between the installed row and the remote manifest. Anything that
 * cannot be proven unchanged counts as changed.
 */
async function reviewReasonsFor(
  installed: ExtensionInstallMetadata,
  remote: ProviderManifest,
  recipe: RecipeInstallReview | undefined,
  deps: ProviderUpdateDependencies,
): Promise<readonly ProviderUpdateReviewReason[]> {
  const previous = installed.manifest;
  const reasons: ProviderUpdateReviewReason[] = [];
  if (adds(remote.network?.domains ?? [], previous.network?.domains ?? [])) reasons.push('domains');
  if (adds(remote.permissions, previous.permissions)) reasons.push('permissions');
  const flags = ['nsfw', 'suggestive', 'violence'] as const;
  if (flags.some((flag) => remote.contentFlags[flag] && !previous.contentFlags[flag])) {
    reasons.push('content-flags');
  }
  const providerId = String(installed.id);
  let keyChanged =
    recipe?.authenticity.status === 'verified'
      ? previous.signature === undefined ||
        previous.source.publisher !== recipe.authenticity.publisherId
      : previous.source.publisher !== remote.source.publisher;
  if (!keyChanged && recipe?.authenticity.status === 'verified') {
    const recorded = await loadRecordedKeyFingerprint(deps.db, providerId);
    keyChanged = !recorded.ok || recorded.value !== recipe.authenticity.keyTrust.fingerprint;
  }
  if (keyChanged) reasons.push('publisher-key');
  // A confirmed install records Keep or clears a hold, so a refused row is never one tap.
  const lifecycles = await loadInstallLifecycles(
    { db: deps.db, ...(deps.trustRoot === undefined ? {} : { trustRoot: deps.trustRoot }) },
    [installed],
  );
  if (!lifecycles.ok || lifecycles.value.get(providerId)?.refusal !== null) {
    reasons.push('provider-refused');
  }
  return reasons;
}

/**
 * Checks the stored manifest URL through the same validated fetch path as an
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
      readonly reviewReasons?: readonly ProviderUpdateReviewReason[];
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
      ...(extra.reviewReasons !== undefined
        ? {
            requiresConfirmation: extra.reviewReasons.length > 0,
            reviewReasons: extra.reviewReasons,
          }
        : {}),
    };
  };

  if (metadata === undefined) {
    return finish('invalid', { message: 'Provider is not installed.' });
  }

  const depsWithPolicy = {
    db: deps.db,
    ...(deps.policy === undefined ? {} : { policy: deps.policy }),
    ...(deps.trustRoot === undefined ? {} : { trustRoot: deps.trustRoot }),
    ...(deps.verificationNow === undefined ? {} : { now: deps.verificationNow }),
    ...(deps.subtle !== undefined ? { subtle: deps.subtle } : {}),
  };
  const isRecipe = metadata.manifest.recipe !== undefined;
  const allowed = isRecipe
    ? await checkInstalledRecipe(metadata, deps.policy)
    : validateManifestInstallPolicy(metadata.manifest, deps.policy, metadata.manifestUrl);
  if (!allowed.ok) return finish('invalid', { message: sanitizeLogMessage(allowed.error.message) });

  if (metadata.manifestUrl === undefined) {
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
    ? await prepareRecipeInstallFromUrl(metadata.manifestUrl, environment, depsWithPolicy)
    : await fetchAndValidateManifestFromUrl(metadata.manifestUrl, environment);

  if (!fetched.ok) {
    if (fetched.error.code === 'extensions.core.fetch.aborted') {
      return finish('cancelled');
    }
    if (NETWORK_CODES.has(fetched.error.code)) {
      return finish('network-error', {
        message: sanitizeLogMessage(fetched.error.message),
      });
    }
    return finish('invalid', { message: sanitizeLogMessage(fetched.error.message) });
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
    const remoteAllowed = validateManifestInstallPolicy(remote, deps.policy, metadata.manifestUrl);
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
        manifestUrl: metadata.manifestUrl,
      });
      reviewedUpdates.set(remoteManifest, {
        reviewed: canonicalDocumentJson(remoteManifest),
        installed: metadata,
        recipe: remote,
      });
      const reviewReasons = await reviewReasonsFor(metadata, remoteManifest, remote, deps);
      const added = remote.update?.domainsAdded ?? [];
      const removed = remote.update?.domainsRemoved ?? [];
      return finish('available', {
        remoteVersion: remote.version,
        message: [
          `Update available: v${remote.version}.`,
          added.length > 0 ? `Network domains added: ${added.join(', ')}.` : '',
          removed.length > 0 ? `Network domains removed: ${removed.join(', ')}.` : '',
          ...reviewReasons
            .filter((reason) => reason !== 'domains')
            .map((reason) => REVIEW_REASON_MESSAGES[reason]),
        ]
          .filter(Boolean)
          .join(' '),
        remoteManifest,
        reviewReasons,
      });
    }
    const remoteManifest = withoutRecipeFields(remote);
    reviewedUpdates.set(remoteManifest, {
      reviewed: canonicalDocumentJson(remoteManifest),
      installed: metadata,
    });
    const reviewReasons = await reviewReasonsFor(metadata, remoteManifest, undefined, deps);
    return finish('available', {
      remoteVersion: remote.version,
      message: [
        `Update available: v${remote.version}.`,
        ...reviewReasons.map((reason) => REVIEW_REASON_MESSAGES[reason]),
      ].join(' '),
      remoteManifest,
      reviewReasons,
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
 * Checks every installed provider that records a manifest URL, a few at a time.
 * Each goes through `checkProviderUpdate`; one failure never fails the batch.
 */
export async function checkAllProviderUpdates(
  deps: ProviderUpdateDependencies & { readonly concurrency?: number },
): Promise<readonly ProviderUpdateCheck[]> {
  const installed = await listInstalledExtensions(deps.db);
  const queue = installed.filter((entry) => entry.manifestUrl !== undefined);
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
