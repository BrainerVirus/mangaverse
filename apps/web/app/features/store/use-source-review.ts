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
import { discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { installFirstPartyProviders } from '@/lib/first-party-providers.js';
import { flushLocalDb } from '@/lib/local-db.js';
import { createUserInitiatedFetch } from '@/lib/provider-fetch.js';
import { installReviewedUpdate } from '@/lib/provider-operations.js';
import { syncProviderNetworkAllowlistReported } from '@/lib/provider-allowlist-sync.js';
import { refreshRecipeProviderBindings } from '@/lib/provider-registry.js';
import { refreshSourceCatalogNow } from '@/lib/source-catalog-refresh.js';

import { selectReviewStanding } from './model/review-standing.js';
import { selectSourceFacts, type SourceFacts } from './model/store-page.js';
import type { StoreSource } from './model/store-source.js';
import type { ReviewEntry } from './use-review-entry.js';
import type { Store } from './use-store.js';

interface ReviewTarget {
  readonly id: string;
  readonly name: string;
  readonly mode: 'install' | 'update';
}

/**
 * One review. What the reader sees is frozen together with the release that is prepared from
 * it, so a new list never changes the facts under a ready button.
 */
interface ReviewSession {
  readonly id: string;
  readonly target: ReviewTarget;
  readonly source: StoreSource;
  readonly facts: SourceFacts | null;
  /** The release on screen; `null` for a source that comes with the app. */
  readonly listing: { readonly digest: string; readonly bundleUrl: string } | null;
  /** What the saved list says an update adds, until the download answers. */
  readonly update: ProviderUpdateCheck | undefined;
}

type Prepared =
  | { readonly kind: 'bundled' }
  | { readonly kind: 'install'; readonly review: RecipeInstallReview }
  | { readonly kind: 'update'; readonly check: ProviderUpdateCheck };

export type ReviewStatus = 'preparing' | 'ready' | 'applying' | 'failed' | 'changed' | 'gone';

const BUNDLED_ID = String(MANGADEX_MANIFEST.id);
const CHANGED = 'store.review.changed';
const GONE = 'store.review.gone';
/** The list moved under the reader, so a new one is asked for. */
const MOVED: ReadonlyMap<string, 'changed' | 'gone'> = new Map([
  // The download is not the listed release: the source published a newer one.
  ['extensions.source.not_published', 'changed'],
  [CHANGED, 'changed'],
  ['extensions.source.paused', 'gone'],
  ['extensions.source.catalog_expired', 'gone'],
  // The list on screen offered it here, so it expired or changed while the review was open.
  ['extensions.recipe.desktop_only', 'gone'],
  [GONE, 'gone'],
]);

function movedTo(error: unknown): 'changed' | 'gone' | undefined {
  const { code } = (error ?? {}) as { readonly code?: unknown };
  return typeof code === 'string' ? MOVED.get(code) : undefined;
}

const changed = () =>
  createAppError({ code: CHANGED, message: 'The source published another release.' });

function freeze(
  { sources, catalog, installed, updates }: Store,
  id: string,
  target: ReviewTarget,
): ReviewSession | null {
  const source = sources.find((item) => item.id === target.id);
  if (source === undefined) return null;
  const listing = catalog?.sources.find((item) => item.id === target.id);
  return {
    id,
    target,
    source,
    facts: selectSourceFacts(source, catalog, installed),
    listing:
      target.id === BUNDLED_ID || listing === undefined
        ? null
        : { digest: listing.descriptor.digest, bundleUrl: listing.bundleUrl },
    update: target.mode === 'update' ? updates?.get(target.id) : undefined,
  };
}

async function checkUpdate(db: LocalDataHandle, id: string): Promise<ProviderUpdateCheck> {
  const check = await checkProviderUpdate(id, { db, fetch: createUserInitiatedFetch() });
  if (check.status === 'available' && check.remoteManifest !== undefined) return check;
  if (check.notPublished === true) throw changed();
  const isFailure =
    check.status === 'network-error' || check.status === 'invalid' || check.status === 'cancelled';
  throw createAppError(
    isFailure
      ? { code: 'store.review.check_failed', message: 'The update could not be checked.' }
      : { code: GONE, message: 'The update is not offered any more.' },
  );
}

async function prepare(db: LocalDataHandle, { target, listing }: ReviewSession): Promise<Prepared> {
  if (target.id === BUNDLED_ID) return { kind: 'bundled' };
  if (listing === null) {
    throw createAppError({ code: GONE, message: 'The source is not offered any more.' });
  }
  if (target.mode === 'update') {
    const check = await checkUpdate(db, target.id);
    if (check.remoteManifest?.checksum !== listing.digest) throw changed();
    return { kind: 'update', check };
  }
  const result = await prepareRecipeInstallFromUrl(
    listing.bundleUrl,
    { fetch: createUserInitiatedFetch() },
    { db },
  );
  if (!result.ok) throw result.error;
  // The facts on screen are the listing's, so the download must be that very release.
  if (result.value.checksum !== listing.digest) throw changed();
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
  retry: (count: number, error: Error) => count < 2 && movedTo(error) === undefined,
  retryDelay: (count: number) => 800 * 2 ** count,
} as const;

/**
 * Installing and updating from the store. Nothing is written before the reader confirms,
 * except an update that asks for nothing new, which is one tap.
 */
export function useSourceReview(store: Store, entry: ReviewEntry) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const { db } = store;
  // The session outlives the closing dialog, so its content does not vanish as it fades.
  const [session, setSession] = useStateReducer(
    (_previous: ReviewSession | null, next: ReviewSession | null) => next,
    null,
  );

  const refreshIfMoved = async (error: unknown) => {
    if (db !== null && movedTo(error) !== undefined) await refreshSourceCatalogNow(db, queryClient);
  };
  const installed = ({ name, mode }: ReviewTarget) => {
    void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
    void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
    notify.success(
      mode === 'install'
        ? t({ id: 'store.toast.installed', message: `${name} is installed` })
        : t({ id: 'store.toast.updated', message: `${name} is up to date` }),
    );
  };

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: preparing only downloads and verifies a release; the confirm mutation below invalidates once it is written.
  const preparing = useMutation({
    mutationFn: (next: ReviewSession) => prepare(db!, next),
    // Awaited, so another look already has the new list.
    onError: refreshIfMoved,
    ...PREPARE_RETRY,
    meta: { feedback: { surface: 'inline' } },
  });
  const confirming = useMutation({
    mutationFn: (input: { readonly session: ReviewSession; readonly prepared: Prepared }) =>
      apply(db!, input.session.target, input.prepared),
    onSuccess: (_result, input) => {
      entry.leave(input.session.id);
      installed(input.session.target);
    },
    onError: refreshIfMoved,
    meta: { feedback: { surface: 'inline' } },
  });

  const start = (next: ReviewSession) => {
    confirming.reset();
    setSession(next);
    preparing.mutate(next);
  };
  const open = (target: ReviewTarget) => {
    const next = freeze(store, globalThis.crypto.randomUUID(), target);
    if (db === null || next === null) return;
    start(next);
    entry.enter(next.id);
  };

  const quick = useMutation({
    mutationFn: async (next: ReviewTarget) => {
      const check = await checkUpdate(db!, next.id);
      if (check.requiresConfirmation !== false) return false;
      await apply(db!, next, { kind: 'update', check });
      return true;
    },
    onSuccess: (applied, next) => {
      const { name } = next;
      if (applied) installed(next);
      // It asks for more than the saved list said, so the reader decides.
      else if (entry.isFree()) open(next);
      else {
        notify.failure({
          key: 'store-update-waits',
          message: t({
            id: 'store.toast.updateWaits',
            message: `${name} was not updated. Its new version asks for something more, so review it first.`,
          }),
        });
      }
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    },
    onError: (error) => void refreshIfMoved(error),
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

  const isPreparedHere = session !== null && preparing.variables === session;
  const prepared = isPreparedHere ? preparing.data : undefined;
  const isWritten = confirming.isSuccess && confirming.variables.session === session;

  const selectStatus = (): ReviewStatus => {
    if (session === null) return 'preparing';
    if (confirming.isPending || isWritten) return 'applying';
    const standing = selectReviewStanding(
      { id: session.target.id, digest: session.listing?.digest ?? null },
      store.sources,
      store.catalog,
    );
    if (standing !== 'current') return standing;
    const failure = confirming.error ?? (isPreparedHere ? preparing.error : null);
    if (failure !== null) return movedTo(failure) ?? 'failed';
    return prepared === undefined ? 'preparing' : 'ready';
  };
  const status = selectStatus();

  return {
    mode: session?.target.mode ?? 'install',
    source: session?.source ?? null,
    facts: session?.facts ?? null,
    isOpen: session !== null && entry.openId === session.id && !isWritten,
    status,
    /** What the update adds: from the saved catalogue at once, then from the download. */
    update: prepared?.kind === 'update' ? prepared.check : session?.update,
    updatingId: quick.isPending ? quick.variables.id : null,
    open,
    applyUpdate: (next: ReviewTarget) => {
      if (db !== null && !quick.isPending) quick.mutate(next);
    },
    /** Another look, at what the store offers now. */
    retry: () => {
      if (session === null || db === null) return;
      start(freeze(store, session.id, session.target) ?? { ...session });
    },
    confirm: () => {
      if (session !== null && prepared !== undefined && status === 'ready') {
        confirming.mutate({ session, prepared });
      }
    },
    /** Kept open while it writes, so a tap outside never hides an install under way. */
    close: () => {
      if (session !== null && !confirming.isPending) entry.leave(session.id);
    },
  };
}

export type SourceReview = ReturnType<typeof useSourceReview>;
