import type { AppDrizzleDb } from '@app/db';
import {
  confirmRecipeInstall,
  extensionsQueryKeys,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
  type RecipeInstallReview,
} from '@app/extensions';
import { useMutation, type QueryClient } from '@tanstack/react-query';
import { searchQueryKeys } from '@/features/search';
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
  readonly prepareText: (text: string) => void;
  readonly prepareUrl: (url: string) => void;
  readonly prepareFile: (file: File) => void;
  readonly confirm: (approvedForWeb: boolean) => void;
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
): RecipeInstallController {
  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: preparing a recipe only validates and checksums a local document and writes it to the mutation result, which renders the review; the confirm mutation below invalidates the extensions query once it persists.
  const prepare = useMutation({
    mutationFn: async (input: RecipePrepareInput): Promise<RecipeInstallReview> => {
      if (db === null) {
        throw new Error('Database is not ready.');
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

  const confirm = useMutation({
    mutationFn: async (input: {
      readonly review: RecipeInstallReview;
      readonly approvedForWeb: boolean;
    }): Promise<void> => {
      if (db === null) {
        throw new Error('Database is not ready.');
      }
      const result = await confirmRecipeInstall(
        input.review,
        { approvedForWeb: input.approvedForWeb },
        { db },
      );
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
      close();
    },
  });

  const error =
    prepare.error !== null
      ? actionFailureMessage(prepare.error, 'Could not review the recipe.')
      : confirm.error !== null
        ? actionFailureMessage(confirm.error, 'Could not install the recipe.')
        : null;

  return {
    review: prepare.data ?? null,
    ready: db !== null,
    isLoading: prepare.isPending || confirm.isPending,
    error,
    prepareText: (text) => prepare.mutate({ kind: 'text', text }),
    prepareUrl: (url) => prepare.mutate({ kind: 'url', url }),
    prepareFile: (file) => prepare.mutate({ kind: 'file', file }),
    confirm: (approvedForWeb) => {
      if (prepare.data !== undefined) {
        confirm.mutate({ review: prepare.data, approvedForWeb });
      }
    },
    reset: () => {
      prepare.reset();
      confirm.reset();
    },
  };
}
