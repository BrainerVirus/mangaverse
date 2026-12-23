import {
  checkProviderUpdate,
  confirmRecipeInstall,
  extensionsQueryKeys,
  prepareRecipeInstallFromUrl,
  type ProviderUpdateCheck,
  type RecipeInstallReview,
} from '@app/extensions';
import { clearUninstallIntent } from '@app/extensions/core';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex/manifest';
import { notify, useStateReducer } from '@app/design-system';
import { createAppError } from '@app/shared';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { LocalDataHandle } from '@/data/local-data-handle';
import { searchQueryKeys } from '@/features/search';
import { installFirstPartyProviders } from '@/lib/first-party-providers.js';
import { flushLocalDb } from '@/lib/local-db.js';
import { createUserInitiatedFetch } from '@/lib/provider-fetch.js';
import { installReviewedUpdate } from '@/lib/provider-operations.js';
import { syncProviderNetworkAllowlistReported } from '@/lib/provider-allowlist-sync.js';
import { refreshRecipeProviderBindings } from '@/lib/provider-registry.js';
import { refreshSourceCatalogNow } from '@/lib/source-catalog-refresh.js';

import type { Store } from './use-store.js';

interface ReviewTarget {
  readonly id: string;
  readonly name: string;
  readonly mode: 'install' | 'update';
}

type Prepared =
  | { readonly kind: 'bundled' }
  | { readonly kind: 'install'; readonly review: RecipeInstallReview }
  | { readonly kind: 'update'; readonly check: ProviderUpdateCheck };

const BUNDLED_ID = String(MANGADEX_MANIFEST.id);
/** The catalogue changed under the reader, so the saved copy is asked for again. */
const CATALOG_MOVED: ReadonlySet<string> = new Set([
  'extensions.source.paused',
  'extensions.source.not_published',
  'extensions.source.catalog_expired',
]);

function isCatalogMoved(error: unknown): boolean {
  const { code } = (error ?? {}) as { readonly code?: unknown };
  return typeof code === 'string' && CATALOG_MOVED.has(code);
}

function unavailable() {
  return createAppError({
    code: 'extensions.source.not_published',
    message: 'The source is not offered any more.',
  });
}

async function checkUpdate(db: LocalDataHandle, id: string): Promise<ProviderUpdateCheck> {
  const check = await checkProviderUpdate(id, { db, fetch: createUserInitiatedFetch() });
  if (check.status !== 'available' || check.remoteManifest === undefined) throw unavailable();
  return check;
}

async function prepare(
  db: LocalDataHandle,
  { id, mode }: ReviewTarget,
  catalog: Store['catalog'],
): Promise<Prepared> {
  if (id === BUNDLED_ID) return { kind: 'bundled' };
  if (mode === 'update') return { kind: 'update', check: await checkUpdate(db, id) };
  const listing = catalog?.sources.find((source) => source.id === id);
  if (listing === undefined) throw unavailable();
  const result = await prepareRecipeInstallFromUrl(
    listing.bundleUrl,
    { fetch: createUserInitiatedFetch() },
    { db },
  );
  if (!result.ok) throw result.error;
  // The facts on screen are the listing's, so the download must be that very release.
  if (result.value.checksum !== listing.descriptor.digest) throw unavailable();
  return { kind: 'install', review: result.value };
}

async function apply(db: LocalDataHandle, { id }: ReviewTarget, prepared: Prepared): Promise<void> {
  if (prepared.kind === 'update') {
    await installReviewedUpdate(db, id, prepared.check.remoteManifest!);
  } else if (prepared.kind === 'install') {
    const result = await confirmRecipeInstall(prepared.review, { db });
    if (!result.ok) throw result.error;
  } else {
    const cleared = await clearUninstallIntent(db, id);
    if (!cleared.ok) throw cleared.error;
    await installFirstPartyProviders(db);
  }
  // Durability point: a confirmed install must survive an immediate reload.
  await flushLocalDb();
  await refreshRecipeProviderBindings(db);
  void syncProviderNetworkAllowlistReported(db);
}

/** A slow or busy site gets two more tries before the reader hears about it. */
const PREPARE_RETRY = {
  retry: (count: number, error: Error) => count < 2 && !isCatalogMoved(error),
  retryDelay: (count: number) => 800 * 2 ** count,
} as const;

/**
 * Installing and updating from the store. Nothing is written before the reader confirms,
 * except an update that asks for nothing new, which is one tap.
 */
export function useSourceReview(store: Store) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const { db, catalog } = store;
  // The target outlives the closing dialog, so its content does not vanish as it fades.
  const [target, setTarget] = useStateReducer(
    (_previous: ReviewTarget | null, next: ReviewTarget | null) => next,
    null,
  );
  const [isOpen, setOpen] = useStateReducer((_previous: boolean, next: boolean) => next, false);

  const refreshIfMoved = (error: unknown) => {
    if (db !== null && isCatalogMoved(error)) {
      void refreshSourceCatalogNow(db, queryClient);
    }
  };
  const installed = ({ name, mode }: ReviewTarget) => {
    void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
    notify.success(
      mode === 'install'
        ? t({ id: 'store.toast.installed', message: `${name} is installed` })
        : t({ id: 'store.toast.updated', message: `${name} is up to date` }),
    );
  };

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: preparing only downloads and verifies a release; the confirm mutation below invalidates once it is written.
  const preparing = useMutation({
    mutationFn: (next: ReviewTarget) => prepare(db!, next, catalog),
    onError: refreshIfMoved,
    ...PREPARE_RETRY,
    meta: { feedback: { surface: 'inline' } },
  });
  const confirming = useMutation({
    mutationFn: (input: { readonly target: ReviewTarget; readonly prepared: Prepared }) =>
      apply(db!, input.target, input.prepared),
    onSuccess: (_result, input) => {
      setOpen(false);
      installed(input.target);
    },
    onError: refreshIfMoved,
    meta: { feedback: { surface: 'inline' } },
  });

  const open = (next: ReviewTarget) => {
    if (db === null) return;
    confirming.reset();
    setTarget(next);
    setOpen(true);
    preparing.mutate(next);
  };

  const quick = useMutation({
    mutationFn: async (next: ReviewTarget) => {
      const check = await checkUpdate(db!, next.id);
      if (check.requiresConfirmation !== false) return false;
      await apply(db!, next, { kind: 'update', check });
      return true;
    },
    onSuccess: (applied, next) => {
      // It asks for more than the saved list said, so the reader decides.
      if (applied) installed(next);
      else open(next);
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    },
    onError: refreshIfMoved,
    ...PREPARE_RETRY,
    meta: {
      feedback: {
        surface: 'toast',
        message: t({
          id: 'store.toast.updateFailed',
          message: 'The update could not finish. The version you have keeps working.',
        }),
      },
    },
  });

  const prepared = preparing.variables === target ? preparing.data : undefined;
  const status: 'preparing' | 'ready' | 'applying' | 'failed' = confirming.isPending
    ? 'applying'
    : confirming.isError || (preparing.variables === target && preparing.isError)
      ? 'failed'
      : prepared === undefined
        ? 'preparing'
        : 'ready';

  const failure = confirming.error ?? (preparing.variables === target ? preparing.error : null);

  return {
    target,
    isOpen,
    status,
    /** The catalogue took the source back; trying again cannot help. */
    isGone: isCatalogMoved(failure),
    /** What the update adds: from the saved catalogue at once, then from the download. */
    update:
      target?.mode !== 'update'
        ? undefined
        : prepared?.kind === 'update'
          ? prepared.check
          : store.updates?.get(target.id),
    updatingId: quick.isPending ? quick.variables.id : null,
    open,
    applyUpdate: (next: ReviewTarget) => {
      if (db !== null && !quick.isPending) quick.mutate(next);
    },
    retry: () => {
      if (target !== null) open(target);
    },
    confirm: () => {
      if (target !== null && prepared !== undefined && !confirming.isPending) {
        confirming.mutate({ target, prepared });
      }
    },
    /** Kept open while it writes, so a tap outside never hides an install under way. */
    close: () => {
      if (!confirming.isPending) setOpen(false);
    },
  };
}

export type SourceReview = ReturnType<typeof useSourceReview>;
