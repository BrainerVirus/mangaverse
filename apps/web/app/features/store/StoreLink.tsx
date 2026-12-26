import { buttonSizes, buttonVariants, cn, PageContainer, Skeleton } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { Link, Navigate, useNavigate } from '@tanstack/react-router';

import { ErrorState } from '@/components/LocalizedStates.js';
import { ThemedStatusPage } from '@/components/StatusPage.js';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';

import { StoreStatus, StoreTooNew } from './components/StoreStatus.js';
import { findLinkedSource } from './model/store-page.js';
import { useStore } from './use-store.js';

/**
 * An "add to MangaVerse" link from outside. It only ever leads to a source the store already has,
 * so an address nobody checked is never fetched or installed from here.
 */
export function StoreLink({ recipeUrl }: { readonly recipeUrl: string }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const store = useStore();
  const { state } = store;
  if (store.unreadable) {
    return (
      <ErrorState
        title={t({ id: 'store.unreadable.title', message: 'The store could not be read' })}
        message={t({
          id: 'store.unreadable.body',
          message: 'The saved data on this device did not open. Reload the app to try again.',
        })}
      />
    );
  }
  if (state === 'loading') {
    return (
      <PageContainer>
        <div aria-busy="true" data-testid="store-link-loading">
          <Skeleton className="h-7 w-48" />
        </div>
      </PageContainer>
    );
  }
  const sourceId = findLinkedSource(recipeUrl, store.catalog, store.installed);
  const isOffered = store.sources.some(({ id }) => id === sourceId);
  if (!isOffered && (state === 'signed-out' || state === 'offline' || state === 'failed')) {
    return (
      <StoreStatus
        state={state}
        canSignIn={store.canSignIn}
        onRetry={store.retryFirst}
        headingLevel={1}
      />
    );
  }
  // The details also say so when the reader's settings keep a source out of the store.
  if (sourceId !== null) {
    return <Navigate to="/extensions" search={{ source: sourceId }} replace />;
  }
  if (state === 'needs-app-update') {
    return (
      <StoreTooNew
        headingLevel={1}
        onUpdate={() => {
          if (hasDesktopBridge()) void navigate({ to: '/settings/updates' });
          else globalThis.location.reload();
        }}
      />
    );
  }
  return (
    <ThemedStatusPage
      size="compact"
      scene="empty"
      headingLevel={1}
      title={t({ id: 'store.link.title', message: 'This source is not in the store' })}
      description={t({
        id: 'store.link.body',
        message:
          'The link is for a source that MangaVerse does not offer. Nothing was installed or changed.',
      })}
      actions={
        <Link
          to="/extensions"
          search={{}}
          replace
          className={cn(buttonVariants.default, buttonSizes.default)}
        >
          {t({ id: 'store.open', message: 'Open the store' })}
        </Link>
      }
    />
  );
}
