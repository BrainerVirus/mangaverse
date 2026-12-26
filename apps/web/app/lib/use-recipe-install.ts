import type { AppDrizzleDb } from '@app/db';
import {
  checkReinstallReview,
  confirmRecipeInstall,
  extensionsQueryKeys,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
  trustCustomPublisherKey,
  type PublisherKeyTrustInfo,
  type RecipeInstallReview,
} from '@app/extensions';
import { msg } from '@lingui/core/macro';
import { useMutation, type QueryClient } from '@tanstack/react-query';
import { i18n } from '@/i18n/runtime';
import { discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { actionFailureMessage } from './app-feedback.js';
import { flushLocalDb } from './local-db.js';
import { createUserInitiatedFetch } from './provider-fetch.js';
import { syncProviderNetworkAllowlistReported } from './provider-allowlist-sync.js';
import { refreshRecipeProviderBindings } from './provider-registry.js';

export interface RecipeInstallController {
  readonly review: RecipeInstallReview | null;
  /** False while the local database is still opening; review actions must wait. */
  readonly ready: boolean;
  readonly isLoading: boolean;
  readonly error: string | null;
  /** Updated key trust after an explicit out-of-band verification action. */
  readonly trustedKey: PublisherKeyTrustInfo | null;
  readonly prepareText: (text: string) => void;
  readonly prepareUrl: (url: string) => void;
  readonly prepareFile: (file: File) => void;
  readonly trustKey: (key: PublisherKeyTrustInfo) => void;
  readonly confirm: () => void;
  readonly reset: () => void;
}

type RecipePrepareInput =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'url'; readonly url: string }
  | { readonly kind: 'file'; readonly file: File };

/**
 * Recipe install and update review state. The review lives in mutation data
 * (not component state), and nothing is written until the user confirms.
 */
export function useRecipeInstall(
  db: AppDrizzleDb | null,
  queryClient: QueryClient,
  close: () => void,
  /** S15 reinstall target: the confirmed review must be a verified recipe for this id. */
  reinstallProviderId?: string,
): RecipeInstallController {
  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: preparing a recipe only validates and checksums a local document and writes it to the mutation result, which renders the review; the confirm mutation below invalidates the extensions query once it persists.
  const prepare = useMutation({
    mutationFn: async (input: RecipePrepareInput): Promise<RecipeInstallReview> => {
      if (db === null) {
        throw new Error(
          i18n._(msg({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' })),
        );
      }
      if (input.kind === 'url') {
        const result = await prepareRecipeInstallFromUrl(
          input.url,
          { fetch: createUserInitiatedFetch() },
          { db },
        );
        if (!result.ok) throw result.error;
        return result.value;
      }
      const text = input.kind === 'file' ? await input.file.text() : input.text;
      const result = await prepareRecipeInstall({ kind: 'text', text }, { db });
      if (!result.ok) throw result.error;
      return result.value;
    },
  });

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: explicit key trust writes the device-local trust state; the extensions queries are invalidated below when it succeeds.
  const trust = useMutation({
    mutationFn: async (key: PublisherKeyTrustInfo): Promise<PublisherKeyTrustInfo> => {
      if (db === null) {
        throw new Error(
          i18n._(msg({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' })),
        );
      }
      const result = await trustCustomPublisherKey(db, { key });
      if (!result.ok) throw result.error;
      await flushLocalDb();
      return result.value;
    },
    onSuccess: () => {
      if (db !== null) void syncProviderNetworkAllowlistReported(db);
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    },
  });

  const confirm = useMutation({
    mutationFn: async (review: RecipeInstallReview): Promise<void> => {
      if (db === null) {
        throw new Error(
          i18n._(msg({ id: 'extensions.error.dbNotReady', message: 'Database is not ready.' })),
        );
      }
      if (reinstallProviderId !== undefined) {
        const target = checkReinstallReview(review, reinstallProviderId);
        if (!target.ok) throw target.error;
      }
      const result = await confirmRecipeInstall(review, { db });
      if (!result.ok) throw result.error;
      // Durability point: a confirmed recipe must survive an immediate reload.
      await flushLocalDb();
      await refreshRecipeProviderBindings(db);
    },
    onSuccess: () => {
      prepare.reset();
      if (db !== null) void syncProviderNetworkAllowlistReported(db);
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
      close();
    },
  });

  const error =
    prepare.error !== null
      ? actionFailureMessage(
          prepare.error,
          i18n._(
            msg({ id: 'extensions.error.reviewRecipe', message: 'Could not review the recipe.' }),
          ),
        )
      : confirm.error !== null
        ? actionFailureMessage(
            confirm.error,
            i18n._(
              msg({
                id: 'extensions.error.installRecipe',
                message: 'Could not install the recipe.',
              }),
            ),
          )
        : trust.error !== null
          ? actionFailureMessage(
              trust.error,
              i18n._(
                msg({
                  id: 'extensions.error.verifyPublisherKey',
                  message: 'Could not verify the publisher key.',
                }),
              ),
            )
          : null;

  return {
    review: prepare.data ?? null,
    ready: db !== null,
    isLoading: prepare.isPending || confirm.isPending || trust.isPending,
    error,
    trustedKey: trust.data ?? null,
    prepareText: (text) => {
      trust.reset();
      prepare.mutate({ kind: 'text', text });
    },
    prepareUrl: (url) => {
      trust.reset();
      prepare.mutate({ kind: 'url', url });
    },
    prepareFile: (file) => {
      trust.reset();
      prepare.mutate({ kind: 'file', file });
    },
    trustKey: (key) => trust.mutate(key),
    confirm: () => {
      if (prepare.data !== undefined) {
        confirm.mutate(prepare.data);
      }
    },
    reset: () => {
      prepare.reset();
      confirm.reset();
      trust.reset();
    },
  };
}
