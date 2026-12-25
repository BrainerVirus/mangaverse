import { buttonSizes, buttonVariants, cn, PageContainer, Skeleton } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { Link, Navigate } from '@tanstack/react-router';

import { ThemedStatusPage } from '@/components/StatusPage.js';

import { StoreStatus } from './components/StoreStatus.js';
import { findLinkedSource } from './model/store-page.js';
import { useStore } from './use-store.js';

/**
 * An "add to MangaVerse" link from outside. It only ever leads to a source the store already has,
 * so an address nobody checked is never fetched or installed from here.
 */
export function StoreLink({ recipeUrl }: { readonly recipeUrl: string }) {
  const { t } = useLingui();
  const store = useStore();
  const { state } = store;
  const sourceId = findLinkedSource(recipeUrl, store.catalog, store.installed);
  if (state === 'loading' && !store.unreadable) {
    return (
      <PageContainer>
        <div aria-busy="true" data-testid="store-link-loading">
          <Skeleton className="h-7 w-48" />
        </div>
      </PageContainer>
    );
  }
  const isOffered = store.sources.some(({ id }) => id === sourceId);
  if (!isOffered && (state === 'signed-out' || state === 'offline' || state === 'failed')) {
    return <StoreStatus state={state} canSignIn={store.canSignIn} onRetry={store.retryFirst} />;
  }
  // The details also say so when the reader's settings keep a source out of the store.
  if (sourceId !== null) {
    return <Navigate to="/extensions" search={{ source: sourceId }} replace />;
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
