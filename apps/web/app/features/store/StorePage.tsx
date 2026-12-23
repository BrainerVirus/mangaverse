import {
  Button,
  buttonSizes,
  buttonVariants,
  cn,
  PageContainer,
  PageHeader,
  useStateReducer,
} from '@app/design-system';
import { getDefaultAppSettings, resolveContentSelection } from '@app/shared';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { List, RefreshCw, Store as StoreIcon } from 'lucide-react';

import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { ErrorState } from '@/components/LocalizedStates.js';
import { formatters } from '@/i18n/formatters.js';
import { goBackIfMarked } from '@/lib/navigation-history.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';

import { SourceDetails } from './components/SourceDetails.js';
import { SourceReviewDialog } from './components/SourceReviewDialog.js';
import { StoreDirectory, StoreDirectoryPlaceholder } from './components/StoreDirectory.js';
import { SourceQuickLook } from './components/street/SourceQuickLook.js';
import { StreetPlaceholder, StreetView } from './components/street/StreetView.js';
import { StoreStatus, StoreTooNew } from './components/StoreStatus.js';
import { saveLastStreet } from './model/last-street.js';
import { hasStreet, selectSourceFacts } from './model/store-page.js';
import type { StoreSource } from './model/store-source.js';
import { selectAlternatives } from './model/streets.js';
import { streetPlace } from './street-place.js';
import { useHoldBack, useLeaveOrphanReview, useReviewEntry } from './use-review-entry.js';
import { useSourceReview } from './use-source-review.js';
import { useStoreActions } from './use-store-actions.js';
import { useStore, type Store } from './use-store.js';

/** The source store: every source by language, its details, and installing or updating it. */
export function StorePage({
  sourceId,
  asList,
}: {
  readonly sourceId: string | undefined;
  /** The plain list instead of the street. */
  readonly asList: boolean;
}) {
  const store = useStore();
  const review = useSourceReview(store, useReviewEntry());
  const leaveOrphanReview = useLeaveOrphanReview();
  useHoldBack(review.status === 'applying' && review.isOpen);
  const work = useStoreActions(store, review);
  const [look, setLook] = useStateReducer(
    (current: QuickLook, next: Partial<QuickLook>): QuickLook => ({ ...current, ...next }),
    { source: null, isOpen: false },
  );
  return (
    <PageContainer>
      <div
        ref={leaveOrphanReview}
        className="flex flex-col gap-6"
        data-testid="store-page"
        data-store-state={store.state}
      >
        <StoreHeader store={store} work={work} asList={asList} />
        <StoreContent
          store={store}
          work={work}
          asList={asList}
          sourceId={sourceId}
          onQuickLook={(source) => setLook({ source, isOpen: true })}
        />
      </div>
      <StorePanels
        sourceId={sourceId}
        asList={asList}
        store={store}
        review={review}
        work={work}
        look={look}
        onCloseLook={() => setLook({ isOpen: false })}
      />
    </PageContainer>
  );
}

interface QuickLook {
  readonly source: StoreSource | null;
  readonly isOpen: boolean;
}

interface StorePartProps {
  readonly asList: boolean;
  readonly store: Store;
  readonly work: ReturnType<typeof useStoreActions>;
}

const contentLanguagesOf = ({ settings }: Store) =>
  (settings ?? getDefaultAppSettings()).contentLanguages;

function StoreHeader({ store, asList, work: { refresh, isRefreshing } }: StorePartProps) {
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
        <>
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
          {hasStreet(state) ? (
            <Link
              to="/extensions"
              search={asList ? {} : { view: 'list' }}
              className={cn(buttonVariants.outline, buttonSizes.sm)}
            >
              {asList ? <StoreIcon aria-hidden="true" /> : <List aria-hidden="true" />}
              {asList
                ? t({ id: 'store.view.street', message: 'Street' })
                : t({ id: 'store.view.list', message: 'List' })}
            </Link>
          ) : null}
        </>
      }
    />
  );
}

function StoreContent({
  store,
  asList,
  sourceId,
  onQuickLook,
  work: { actions, isBusy },
}: StorePartProps & {
  readonly sourceId: string | undefined;
  readonly onQuickLook: (source: StoreSource) => void;
}) {
  const { t } = useLingui();
  const openSource = useOpenSource();
  // A phone shows one of the two; from the tablet class the list follows the street.
  const isWide = useLayoutStore((layout) => layout.deviceLayout !== 'mobile');
  const { state, online, db } = store;
  const showsStreet = hasStreet(state) && !asList;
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
      <>
        {showsStreet ? <StreetPlaceholder /> : null}
        {asList || isWide ? <StoreDirectoryPlaceholder isQuiet={showsStreet} /> : null}
      </>
    );
  }
  const shared = {
    sources: store.sources,
    contentLanguages: contentLanguagesOf(store),
    actions,
    offline: !online,
    isBusy,
  };
  return (
    <>
      {state === 'needs-app-update' ? <StoreTooNew onUpdate={() => actions.updateApp('')} /> : null}
      {showsStreet ? (
        <StreetView
          {...shared}
          openId={sourceId}
          startShop={streetPlace.getState().shopId}
          startStreet={store.lastStreet}
          onArrive={(shopId, street) => {
            const moved = street !== (streetPlace.getState().street ?? store.lastStreet);
            streetPlace.setState({ shopId, street });
            // Only a convenience for the next visit, so a failed write is not worth a word.
            if (moved && db !== null) void saveLastStreet(db, street).catch(() => undefined);
          }}
          onOpen={openSource}
          onQuickLook={onQuickLook}
        />
      ) : null}
      {showsStreet && !isWide ? null : <StoreDirectory {...shared} />}
      {state === 'open' || state === 'needs-app-update' ? null : (
        <StoreStatus state={state} canSignIn={store.canSignIn} onRetry={store.retryFirst} />
      )}
    </>
  );
}

/** Opens the details of a source over the view on screen; Back closes them. */
function useOpenSource() {
  const navigate = useNavigate();
  return (id: string) =>
    void navigate({
      to: '/extensions',
      search: ({ view }) => ({ view, source: id }),
      state: (previous) => ({ ...previous, navigationOpener: 'extensions' }),
      resetScroll: false,
    });
}

/** Moves from the open details: to another source, back to the view, or to its shop. */
function useDetailsNavigation() {
  const navigate = useNavigate();
  const router = useRouter();
  const openSource = (id: string) =>
    void navigate({
      to: '/extensions',
      search: ({ view }) => ({ view, source: id }),
      replace: true,
      state: true,
      resetScroll: false,
    });
  const closeDetails = () => {
    if (!goBackIfMarked(router.history, 'extensions')) {
      void navigate({
        to: '/extensions',
        search: ({ view }) => ({ view }),
        replace: true,
        resetScroll: false,
      });
    }
  };
  const showOnStreet = (id: string) => {
    streetPlace.setState({ shopId: id });
    void navigate({ to: '/extensions', search: {}, replace: true });
  };
  return { openSource, closeDetails, showOnStreet };
}

/** Says when a new source has none of the reader's languages. */
function ReviewLanguageNotice({
  store,
  review: { source, mode },
}: {
  readonly store: Store;
  readonly review: ReturnType<typeof useSourceReview>;
}) {
  if (source === null || mode !== 'install') return null;
  const { noMatch, available } = resolveContentSelection({
    app: contentLanguagesOf(store),
    override: undefined,
    declaredLanguages: source.languages,
  });
  return noMatch ? (
    <ContentSelectionNoMatchAlert
      testId="store-content-no-match"
      context="install"
      sources={[{ available }]}
    />
  ) : null;
}

/** The details of the source in the address, over the view on screen. */
function DetailsPanel({
  sourceId,
  asList,
  store,
  hasRoom,
  onSettled,
  work: { actions, isBusy },
}: StorePartProps & {
  readonly sourceId: string | undefined;
  /** No other panel is up. */
  readonly hasRoom: boolean;
  readonly onSettled: (isUp: boolean) => void;
}) {
  const { i18n } = useLingui();
  const { openSource, closeDetails, showOnStreet } = useDetailsNavigation();
  const { sources, state, online, catalog, installed } = store;
  const shown = sources.find((source) => source.id === sourceId) ?? null;
  return (
    <SourceDetails
      open={sourceId !== undefined && state !== 'loading' && !store.unreadable && hasRoom}
      source={shown}
      facts={shown === null ? null : selectSourceFacts(shown, catalog, installed)}
      alternatives={
        shown === null || shown.notRespondingSince === null
          ? []
          : selectAlternatives(shown, sources, i18n.locale)
      }
      actions={actions}
      offline={!online}
      busy={shown !== null && isBusy(shown.id)}
      onOpenSource={openSource}
      onShowOnStreet={
        asList && shown !== null && hasStreet(state) ? () => showOnStreet(shown.id) : undefined
      }
      onClose={closeDetails}
      onSettled={onSettled}
    />
  );
}

/** The details, the quick look and the review. Only one of them is up at a time. */
function StorePanels({
  sourceId,
  asList,
  store,
  review,
  look,
  onCloseLook,
  work,
}: StorePartProps & {
  readonly sourceId: string | undefined;
  readonly look: QuickLook;
  readonly onCloseLook: () => void;
  readonly review: ReturnType<typeof useSourceReview>;
}) {
  const { actions, isBusy } = work;
  const { sources, online } = store;
  // The review waits until the sheet has left.
  const [isSheetUp, setSheetUp] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );
  const [isLookUp, setLookUp] = useStateReducer((_previous: boolean, next: boolean) => next, false);
  const looked = sources.find((source) => source.id === look.source?.id) ?? look.source;
  const enterSource = useOpenSource();

  return (
    <>
      <DetailsPanel
        sourceId={sourceId}
        asList={asList}
        store={store}
        work={work}
        hasRoom={!review.isOpen && !isLookUp}
        onSettled={setSheetUp}
      />
      <SourceQuickLook
        open={look.isOpen && !review.isOpen && sourceId === undefined}
        source={looked}
        actions={actions}
        offline={!online}
        busy={looked !== null && isBusy(looked.id)}
        onOpenDetails={enterSource}
        onClose={onCloseLook}
        onPresence={setLookUp}
      />
      <SourceReviewDialog
        open={review.isOpen && !isSheetUp && !isLookUp}
        mode={review.mode}
        source={review.source}
        facts={review.facts}
        update={review.update}
        status={review.status}
        notice={<ReviewLanguageNotice store={store} review={review} />}
        onConfirm={review.confirm}
        onRetry={review.retry}
        onClose={review.close}
      />
    </>
  );
}
