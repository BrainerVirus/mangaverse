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
import { Bell, RefreshCw, Search, Store as StoreIcon } from 'lucide-react';
import { useCallback } from 'react';

import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { ErrorState } from '@/components/LocalizedStates.js';
import { formatters } from '@/i18n/formatters.js';
import { goBackIfMarked } from '@/lib/navigation-history.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';

import { SourceDetails } from './components/SourceDetails.js';
import { SourceReviewDialog } from './components/SourceReviewDialog.js';
import { StoreDirectory, StoreDirectoryPlaceholder } from './components/StoreDirectory.js';
import { SourceQuickLook } from './components/street/SourceQuickLook.js';
import { StreetKeys, StreetPlaceholder, StreetView } from './components/street/StreetView.js';
import { StoreStatus, StoreTooNew } from './components/StoreStatus.js';
import { saveLastStreet } from './model/last-street.js';
import { hasStreet, selectSourceFacts, selectWaiting } from './model/store-page.js';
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
  const isDesktop = useLayoutStore((layout) => layout.deviceLayout === 'desktop');
  const isStreet = !asList && !store.unreadable && hasStreet(store.state);
  // On a desktop the details stand beside the street, which stays usable.
  const isDocked = isDesktop && isStreet;
  const openSource = useOpenSource(sourceId !== undefined);
  const { closeDetails } = useDetailsNavigation();
  const closeOnEscape = useEscapeBeside(isDocked && sourceId !== undefined, closeDetails);
  return (
    <PageContainer variant={isStreet ? 'bleed' : 'wide'} ref={closeOnEscape}>
      <div
        ref={leaveOrphanReview}
        className={cn(
          'flex flex-col',
          isStreet ? 'gap-2 pt-3 max-tablet:grow tablet:pt-4 desktop:pt-5' : 'gap-6',
          // The panel's own width, so nothing of the street is under it. It stays for a review,
          // which gives the details back.
          isDocked && sourceId !== undefined && 'mr-115',
        )}
        data-testid="store-page"
        data-store-state={store.state}
      >
        {isStreet ? (
          <div className={GUTTER}>
            <StreetHeader store={store} work={work} onOpen={openSource} />
          </div>
        ) : (
          <StoreHeader store={store} work={work} asList={asList} />
        )}
        <StoreContent
          store={store}
          work={work}
          asList={asList}
          sourceId={sourceId}
          onOpen={openSource}
          onQuickLook={(source) => {
            // Open details already show more than a quick look.
            if (sourceId === undefined) setLook({ source, isOpen: true });
            else openSource(source.id);
          }}
        />
      </div>
      <StorePanels
        sourceId={sourceId}
        asList={asList}
        isDocked={isDocked}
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

/** The panel takes Escape while the focus is in it; this takes it from the street beside it. */
function useEscapeBeside(isActive: boolean, close: () => void) {
  return useCallback(
    (page: HTMLElement | null) => {
      if (page === null || !isActive) return undefined;
      const onKeyDown = (event: KeyboardEvent) => {
        const { target } = event;
        if (event.key !== 'Escape' || event.defaultPrevented || !(target instanceof Element))
          return;
        if (target.closest('input, [role="dialog"]') === null) close();
      };
      page.addEventListener('keydown', onKeyDown);
      return () => page.removeEventListener('keydown', onKeyDown);
    },
    [isActive, close],
  );
}

/** The page's gutters, for what is not the street itself. */
const GUTTER = 'px-4 tablet:px-6 desktop:px-8';

const contentLanguagesOf = ({ settings }: Store) =>
  (settings ?? getDefaultAppSettings()).contentLanguages;

/** How many sources there are, and the date of the list when that matters. */
function useStoreSummary({ online, catalog, fetchedAt, sources, state }: Store) {
  const { t, i18n } = useLingui();
  const count = sources.length;
  const amount = t({
    id: 'store.summary.sources',
    message: plural(count, { one: '# source', other: '# sources' }),
  });
  const date =
    fetchedAt === null || catalog === null || state === 'signed-out'
      ? null
      : formatters(i18n.locale).date.format(new Date(fetchedAt));
  const offline =
    date === null || online
      ? null
      : t({ id: 'store.summary.offline', message: `${amount} · offline, list from ${date}` });
  const day =
    date === null || fetchedAt === null
      ? ''
      : formatters(i18n.locale).day.format(new Date(fetchedAt));
  return { amount, date, day, offline };
}

function RefreshButton({
  store: { online, state },
  work: { refresh, isRefreshing },
}: Pick<StorePartProps, 'store' | 'work'>) {
  const { t } = useLingui();
  return (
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
  );
}

/** The list's header, and the one of a store without a street. */
function StoreHeader({ store, asList, work }: StorePartProps) {
  const { t } = useLingui();
  const { amount, date, offline } = useStoreSummary(store);
  const updated =
    date === null
      ? amount
      : t({ id: 'store.summary.updated', message: `${amount} · list from ${date}` });
  return (
    <PageHeader
      title={t({ id: 'store.title', message: 'Store' })}
      description={store.state === 'loading' ? '…' : (offline ?? updated)}
      actions={
        <>
          <RefreshButton store={store} work={work} />
          {asList && hasStreet(store.state) ? (
            <Link
              to="/extensions"
              search={{}}
              className={cn(buttonVariants.outline, buttonSizes.sm)}
            >
              <StoreIcon aria-hidden="true" />
              {t({ id: 'store.view.street', message: 'Street' })}
            </Link>
          ) : null}
        </>
      }
    />
  );
}

/** One line over the sky: the street, what waits for the reader, and the way to a source by name. */
function StreetHeader({
  store,
  work: { actions },
  onOpen,
}: Pick<StorePartProps, 'store' | 'work'> & { readonly onOpen: (sourceId: string) => void }) {
  const { t } = useLingui();
  const isWide = useLayoutStore((layout) => layout.deviceLayout !== 'mobile');
  const { amount, day, offline } = useStoreSummary(store);
  const { sources, state } = store;
  const installed = sources.filter((source) => source.installedVersion !== null).length;
  const waiting = selectWaiting(sources);
  const [first] = waiting;
  const count = waiting.length;
  const mine = t({ id: 'store.summary.installed', message: `${amount} · ${installed} installed` });
  const notices = t({
    id: 'store.street.waiting',
    comment: 'Button: sources with an update or a problem.',
    message: plural(count, { one: '# notice', other: '# notices' }),
  });
  // A phone has no room for the count too.
  const saved = t({ id: 'store.street.offline', message: `Offline, list from ${day}` });
  const find = t({ id: 'store.search.label', message: 'Find a source' });
  const note = isWide ? (offline ?? mine) : offline === null ? amount : saved;
  return (
    <PageHeader
      inline
      title={t({ id: 'store.street.title', message: 'The street' })}
      description={state === 'loading' ? '…' : note}
      actions={
        <>
          {first === undefined ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={notices}
              onClick={() =>
                first.state.kind === 'update' && first.state.needsReview
                  ? actions.reviewUpdate(first.id)
                  : onOpen(first.id)
              }
            >
              {/* The narrowest phones show the number; the name says it whole. */}
              <Bell aria-hidden="true" className="@phone:hidden" />
              <span className="@phone:hidden">{count}</span>
              <span className="hidden @phone:inline">{notices}</span>
            </Button>
          )}
          <Link
            to="/extensions"
            search={{ view: 'list' }}
            aria-label={find}
            className={cn(buttonVariants.poster, 'size-11 rounded-full')}
            onClick={(event) => {
              // From the tablet class the list, with its search, is under the street.
              const field = document.querySelector<HTMLElement>('[data-testid="search-input"]');
              if (field === null) return;
              event.preventDefault();
              field.focus();
            }}
          >
            <Search aria-hidden="true" />
          </Link>
        </>
      }
    />
  );
}

/** Where the list comes from, after everything else, with the way to ask for it again. */
function StreetFoot({ store, work }: Pick<StorePartProps, 'store' | 'work'>) {
  const { t } = useLingui();
  const { date } = useStoreSummary(store);
  return (
    <div className="flex flex-col gap-4 pt-6">
      <div className="flex flex-wrap items-center gap-3">
        {date === null ? null : (
          <p className="type-meta text-muted-foreground">
            {t({ id: 'store.street.foot', message: `MangaVerse catalogue · list from ${date}` })}
          </p>
        )}
        <RefreshButton store={store} work={work} />
      </div>
      <StreetKeys />
    </div>
  );
}

function StoreLoading({
  showsStreet,
  showsList,
}: {
  readonly showsStreet: boolean;
  readonly showsList: boolean;
}) {
  return (
    <>
      {showsStreet ? <StreetPlaceholder /> : null}
      {showsList ? (
        <div className={showsStreet ? cn(GUTTER, 'pt-6 pb-8') : undefined}>
          <StoreDirectoryPlaceholder isQuiet={showsStreet} />
        </div>
      ) : null}
    </>
  );
}

function StoreContent({
  store,
  asList,
  sourceId,
  onOpen,
  onQuickLook,
  work,
}: StorePartProps & {
  readonly sourceId: string | undefined;
  readonly onOpen: (sourceId: string) => void;
  readonly onQuickLook: (source: StoreSource) => void;
}) {
  const { t } = useLingui();
  // A phone shows one of the two; from the tablet class the list follows the street.
  const isWide = useLayoutStore((layout) => layout.deviceLayout !== 'mobile');
  const { actions, isBusy } = work;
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
    return <StoreLoading showsStreet={showsStreet} showsList={asList || isWide} />;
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
      {state === 'needs-app-update' ? (
        <div className={showsStreet ? GUTTER : undefined}>
          <StoreTooNew onUpdate={() => actions.updateApp('')} />
        </div>
      ) : null}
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
          onOpen={onOpen}
          onQuickLook={onQuickLook}
        />
      ) : null}
      {showsStreet && isWide ? (
        <div className={cn(GUTTER, 'pt-6 pb-8')}>
          <StoreDirectory {...shared} inColumns />
          <StreetFoot store={store} work={work} />
        </div>
      ) : null}
      {showsStreet ? null : <StoreDirectory {...shared} />}
      {state === 'open' || state === 'needs-app-update' ? null : (
        <StoreStatus state={state} canSignIn={store.canSignIn} onRetry={store.retryFirst} />
      )}
    </>
  );
}

/**
 * Opens the details of a source with the view still there; Back closes them. Beside open details
 * another source takes their place, so one Back is still enough.
 */
function useOpenSource(isReplacing: boolean) {
  const navigate = useNavigate();
  return (id: string) =>
    void navigate({
      to: '/extensions',
      search: ({ view }) => ({ view, source: id }),
      replace: isReplacing,
      state: isReplacing ? true : (previous) => ({ ...previous, navigationOpener: 'extensions' }),
      resetScroll: false,
    });
}

/** Moves from the open details: to another source, back to the view, or to its shop. */
function useDetailsNavigation() {
  const navigate = useNavigate();
  const router = useRouter();
  const openSource = useOpenSource(true);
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
  isDocked,
  store,
  hasRoom,
  onSettled,
  work: { actions, isBusy },
}: StorePartProps & {
  readonly sourceId: string | undefined;
  readonly isDocked: boolean;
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
      docked={isDocked}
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
  isDocked,
  store,
  review,
  look,
  onCloseLook,
  work,
}: StorePartProps & {
  readonly sourceId: string | undefined;
  readonly isDocked: boolean;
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
  const enterSource = useOpenSource(sourceId !== undefined);

  return (
    <>
      <DetailsPanel
        sourceId={sourceId}
        asList={asList}
        isDocked={isDocked}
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
