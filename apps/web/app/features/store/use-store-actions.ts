import { extensionsQueryKeys } from '@app/extensions';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex/manifest';
import { notify } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import { readSyncConfig, settleRefusedSession, syncQueryKeys } from '@/features/sync';
import { probeProviderNow } from '@/lib/provider-operations.js';
import { refreshSourceCatalogNow } from '@/lib/source-catalog-refresh.js';

import type { StoreActions } from './model/store-actions.js';
import type { SourceReview } from './use-source-review.js';
import type { Store } from './use-store.js';

/** What each button of the store does. The screens only say which source. */
export function useStoreActions(store: Store, review: SourceReview) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { db } = store;
  const nameOf = (id: string) => store.sources.find((source) => source.id === id)?.name ?? id;

  const checking = useMutation({
    mutationFn: async (id: string) => {
      const entry = store.installed.find((item) => String(item.id) === id);
      const manifest = entry?.manifest ?? MANGADEX_MANIFEST;
      return probeProviderNow(db!, { id, manifest }, store.settings?.explicitContent === true);
    },
    onSuccess: (answered, id) => {
      const name = nameOf(id);
      if (answered) {
        notify.success(t({ id: 'store.toast.answers', message: `${name} answers again` }));
      } else {
        notify.failure({
          key: 'store-check',
          message: t({ id: 'store.toast.stillDown', message: `${name} still does not respond` }),
        });
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all }),
    meta: { feedback: { surface: 'inline' } },
  });

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: `refreshSourceCatalogNow` invalidates the catalogue and everything it changes itself.
  const refreshing = useMutation({
    mutationFn: async () => {
      const outcome = await refreshSourceCatalogNow(db!, queryClient);
      const config = readSyncConfig();
      if (outcome.kind === 'signed-out' && config !== null) {
        // The store then shows that it is signed out, or the web app its sign-in page.
        await settleRefusedSession(db, config).catch(() => undefined);
        await queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
      }
      return outcome;
    },
    onSuccess: ({ kind }) => {
      if (kind === 'signed-out') {
        notify.failure({
          key: 'store-refresh',
          message: t({
            id: 'store.toast.sessionEnded',
            message: 'Your session ended. Sign in again to refresh the list.',
          }),
        });
      } else if (kind === 'failed' || kind === 'refused' || kind === 'empty') {
        notify.failure({
          key: 'store-refresh',
          message: t({
            id: 'store.toast.refreshFailed',
            message: 'The list could not be refreshed. You can keep using this one.',
          }),
        });
      } else if (kind === 'updated' || kind === 'unchanged' || kind === 'fresh') {
        notify.success(t({ id: 'store.toast.refreshed', message: 'The list is up to date' }));
      }
    },
    meta: { feedback: { surface: 'inline' } },
  });
  const refresh = () => {
    if (db !== null && !refreshing.isPending) refreshing.mutate();
  };

  const actions: StoreActions = {
    install: (id) => review.open({ id, name: nameOf(id), mode: 'install' }),
    reviewUpdate: (id) => review.open({ id, name: nameOf(id), mode: 'update' }),
    applyUpdate: (id) => review.applyUpdate({ id, name: nameOf(id), mode: 'update' }),
    explore: (id) => void navigate({ to: '/discover', search: { provider: id } }),
    manage: (id) =>
      void navigate({
        to: '/extensions/$providerId',
        params: { providerId: id },
        state: (previous) => ({ ...previous, navigationOpener: 'extensions' }),
      }),
    check: (id) => {
      if (db !== null && !checking.isPending) checking.mutate(id);
    },
    refresh,
    // A web page is as new as its last load.
    updateApp: () => {
      if (hasDesktopBridge()) void navigate({ to: '/settings/updates' });
      else globalThis.location.reload();
    },
  };
  return {
    actions,
    refresh,
    isRefreshing: refreshing.isPending,
    isBusy: (id: string) =>
      review.updatingId === id || (checking.isPending && checking.variables === id),
  };
}
