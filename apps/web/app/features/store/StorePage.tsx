import { Button, PageContainer, PageHeader, useStateReducer } from '@app/design-system';
import { getDefaultAppSettings, resolveContentSelection } from '@app/shared';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';

import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { ErrorState } from '@/components/LocalizedStates.js';
import { formatters } from '@/i18n/formatters.js';
import { goBackIfMarked } from '@/lib/navigation-history.js';

import { SourceDetails } from './components/SourceDetails.js';
import { SourceReviewDialog } from './components/SourceReviewDialog.js';
import { StoreDirectory, StoreDirectoryPlaceholder } from './components/StoreDirectory.js';
import { StoreStatus, StoreTooNew } from './components/StoreStatus.js';
import { selectSourceFacts } from './model/store-page.js';
import { selectAlternatives } from './model/streets.js';
import { useSourceReview } from './use-source-review.js';
import { useStoreActions } from './use-store-actions.js';
import { useStore, type Store } from './use-store.js';

/** The source store: every source by language, its details, and installing or updating it. */
export function StorePage({ sourceId }: { readonly sourceId: string | undefined }) {
  const store = useStore();
  const review = useSourceReview(store);
  const work = useStoreActions(store, review);
  return (
    <PageContainer>
      <div className="flex flex-col gap-6" data-testid="store-page" data-store-state={store.state}>
        <StoreHeader store={store} work={work} />
        <StoreContent store={store} work={work} />
      </div>
      <StorePanels sourceId={sourceId} store={store} review={review} work={work} />
    </PageContainer>
  );
}

interface StorePartProps {
  readonly store: Store;
  readonly work: ReturnType<typeof useStoreActions>;
}

const contentLanguagesOf = ({ settings }: Store) =>
  (settings ?? getDefaultAppSettings()).contentLanguages;

function StoreHeader({ store, work: { refresh, isRefreshing } }: StorePartProps) {
  const { t, i18n } = useLingui();
  const { state, online, catalog, fetchedAt, sources } = store;
  const summary = (): string => {
    const count = sources.length;
    const amount = t({
      id: 'store.summary.sources',
      message: plural(count, { one: '# source', other: '# sources' }),
    });
    if (fetchedAt === null || catalog === null || state === 'signed-out') return amount;
    const date = formatters(i18n.locale).date.format(new Date(fetchedAt));
    return online
      ? t({ id: 'store.summary.updated', message: `${amount} · list from ${date}` })
      : t({ id: 'store.summary.offline', message: `${amount} · offline, list from ${date}` });
  };
  return (
    <PageHeader
      title={t({ id: 'store.title', message: 'Store' })}
      description={state === 'loading' ? '…' : summary()}
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!online || isRefreshing || state === 'loading' || state === 'signed-out'}
          aria-busy={isRefreshing}
          onClick={refresh}
        >
          <RefreshCw aria-hidden="true" />
          {t({ id: 'store.action.refresh', message: 'Refresh' })}
        </Button>
      }
    />
  );
}

function StoreContent({ store, work: { actions, isBusy } }: StorePartProps) {
  const { t } = useLingui();
  const { state, online } = store;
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
  if (state === 'loading') return <StoreDirectoryPlaceholder />;
  return (
    <>
      {state === 'needs-app-update' ? <StoreTooNew onUpdate={() => actions.updateApp('')} /> : null}
      <StoreDirectory
        sources={store.sources}
        contentLanguages={contentLanguagesOf(store)}
        actions={actions}
        offline={!online}
        isBusy={isBusy}
      />
      {state === 'open' || state === 'needs-app-update' ? null : (
        <StoreStatus state={state} canSignIn={store.canSignIn} onRetry={store.retryFirst} />
      )}
    </>
  );
}

/** The details and the review. The sheet is in the top layer, so only one is up at a time. */
function StorePanels({
  sourceId,
  store,
  review,
  work: { actions, isBusy },
}: StorePartProps & {
  readonly sourceId: string | undefined;
  readonly review: ReturnType<typeof useSourceReview>;
}) {
  const { i18n } = useLingui();
  const navigate = useNavigate();
  const router = useRouter();
  const { sources, state, online, catalog, installed } = store;
  const find = (id: string | undefined) => sources.find((source) => source.id === id) ?? null;
  const factsOf = (source: ReturnType<typeof find>) =>
    source === null ? null : selectSourceFacts(source, catalog, installed);
  const shown = find(sourceId);
  // The review waits until the sheet has left.
  const [isSheetUp, setSheetUp] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );
  const detailsOpen =
    sourceId !== undefined && state !== 'loading' && !store.unreadable && !review.isOpen;
  const reviewed = find(review.target?.id);
  const reviewLanguages =
    reviewed === null || review.target?.mode !== 'install'
      ? null
      : resolveContentSelection({
          app: contentLanguagesOf(store),
          override: undefined,
          declaredLanguages: reviewed.languages,
        });

  const openSource = (id: string) =>
    void navigate({
      to: '/extensions',
      search: { source: id },
      replace: true,
      state: true,
      resetScroll: false,
    });
  const closeDetails = () => {
    if (!goBackIfMarked(router.history, 'extensions')) {
      void navigate({ to: '/extensions', search: {}, replace: true, resetScroll: false });
    }
  };

  return (
    <>
      <SourceDetails
        open={detailsOpen}
        source={shown}
        facts={factsOf(shown)}
        alternatives={
          shown === null || shown.notRespondingSince === null
            ? []
            : selectAlternatives(shown, sources, i18n.locale)
        }
        actions={actions}
        offline={!online}
        busy={shown !== null && isBusy(shown.id)}
        onOpenSource={openSource}
        onClose={closeDetails}
        onSettled={setSheetUp}
      />
      <SourceReviewDialog
        open={review.isOpen && !isSheetUp && reviewed !== null}
        mode={review.target?.mode ?? 'install'}
        source={reviewed}
        facts={factsOf(reviewed)}
        update={review.update}
        status={review.status}
        isGone={review.isGone}
        notice={
          reviewLanguages?.noMatch === true ? (
            <ContentSelectionNoMatchAlert
              testId="store-content-no-match"
              context="install"
              sources={[{ available: reviewLanguages.available }]}
            />
          ) : null
        }
        onConfirm={review.confirm}
        onRetry={review.retry}
        onClose={review.close}
      />
    </>
  );
}
