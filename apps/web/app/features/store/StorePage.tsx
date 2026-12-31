import {
  Alert,
  AlertDescription,
  Button,
  buttonSizes,
  buttonVariants,
  cn,
  notify,
  PageContainer,
  PageHeader,
  useStateReducer,
} from '@app/design-system';
import { getDefaultAppSettings, resolveContentSelection } from '@app/shared';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import {
  Bell,
  Eye,
  RefreshCw,
  Search,
  Store as StoreIcon,
  WifiOff,
} from '@app/design-system/icons';
import { useCallback } from 'react';

import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { ErrorState } from '@/components/LocalizedStates.js';
import { formatters } from '@/i18n/formatters.js';
import { languageDisplayName } from '@/lib/language-options.js';
import { goBackIfMarked } from '@/lib/navigation-history.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';

import { SourceDetails } from './components/SourceDetails.js';
import { SourceReviewDialog } from './components/SourceReviewDialog.js';
import { StoreDirectory, StoreDirectoryPlaceholder } from './components/StoreDirectory.js';
import { SourceQuickLook } from './components/street/SourceQuickLook.js';
import { StreetKeys, StreetPlaceholder, StreetView } from './components/street/StreetView.js';
import { StoreStatus, StoreTooNew } from './components/StoreStatus.js';
import { hasStreet, selectSourceFacts, selectWaiting } from './model/store-page.js';
import { saveStorePrefs } from './model/store-prefs.js';
import type { StoreSource } from './model/store-source.js';
import { selectOthers } from './model/streets.js';
import { goToShop, streetPlace, useStreetVisits } from './street-place.js';
import { useHoldBack, useLeaveOrphanReview, useReviewEntry } from './use-review-entry.js';
import { useSourceReview } from './use-source-review.js';
import { useStoreActions } from './use-store-actions.js';
import { useHiddenSources, useStore, type Store } from './use-store.js';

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
  const isCovered = isDocked && sourceId !== undefined;
  const openSource = useOpenSource(sourceId !== undefined);
  const { closeDetails } = useDetailsNavigation();
  const hideSource = useHideSource(store);
  const closeOnEscape = useEscapeBeside(isCovered, closeDetails);
  return (
    <PageContainer variant={isStreet ? 'bleed' : 'wide'} ref={closeOnEscape}>
      <div
        ref={leaveOrphanReview}
        className={cn(
          'flex flex-col',
          isStreet ? 'gap-2 pt-3 max-tablet:grow tablet:pt-4 desktop:pt-5' : 'gap-6',
        )}
        data-testid="store-page"
        data-store-state={store.state}
      >
        {isStreet ? (
          <div className={GUTTER}>
            <StreetHeader store={store} work={work} covered={isCovered} onOpen={openSource} />
          </div>
        ) : (
          <StoreHeader store={store} asList={asList} />
        )}
        <StoreContent
          store={store}
          work={work}
          asList={asList}
          sourceId={sourceId}
          isCovered={isCovered}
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
        onHide={hideSource}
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
const GUTTER = 'page-frame';

const contentLanguagesOf = ({ settings }: Store) =>
  (settings ?? getDefaultAppSettings()).contentLanguages;

/** How many shops there are, how many the reader has, and the date of the list. */
function useStoreSummary({ catalog, fetchedAt, shown, state }: Store) {
  const { t, i18n } = useLingui();
  const count = shown.length;
  const installed = shown.filter((source) => source.installedVersion !== null).length;
  const date =
    fetchedAt === null || catalog === null || state === 'signed-out'
      ? null
      : formatters(i18n.locale).date.format(new Date(fetchedAt));
  return {
    amount: t({
      id: 'store.summary.shops',
      comment: 'A source is drawn as a shop on a street.',
      message: plural(count, { one: '# shop', other: '# shops' }),
    }),
    mine: t({
      id: 'store.summary.yours',
      comment: 'How many of the shops the reader has installed: "13 shops · 3 yours".',
      message: plural(installed, { one: '# yours', other: '# yours' }),
    }),
    date,
  };
}

/** Whether two moments are on the same day where the reader is. */
const isSameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** What the reader is looking at without a connection, and from when. */
function OfflineNotice({
  store: { online, fetchedAt, readAt, catalog },
  onPavement = false,
}: Pick<StorePartProps, 'store'> & {
  /** One line on the street's pavement, without a panel. */
  readonly onPavement?: boolean;
}) {
  const { t, i18n } = useLingui();
  if (online || fetchedAt === null || catalog === null) return null;
  const saved = new Date(fetchedAt);
  const format = formatters(i18n.locale);
  const time = format.time.format(saved);
  const day = format.day.format(saved);
  const title = t({ id: 'store.saved.title', message: 'No connection.' });
  const text = isSameDay(saved, new Date(readAt))
    ? t({
        id: 'store.saved.today',
        comment: '{time} is a time of day such as "9:40".',
        message: `You see the list saved today at ${time}.`,
      })
    : t({
        id: 'store.saved.day',
        comment: '{day} is a short date such as "Dec 24".',
        message: `You see the list saved on ${day}.`,
      });
  if (onPavement) {
    return (
      <output
        className="flex h-full items-center gap-1.5 type-meta leading-none"
        data-testid="store-offline"
      >
        <WifiOff aria-hidden="true" className="size-3.5 shrink-0" />
        {/* The icon says it where a line has no room for both. */}
        <strong className="shrink-0 font-semibold max-tablet:sr-only">{title}</strong>
        <span>{text}</span>
      </output>
    );
  }
  return (
    <output className="block" data-testid="store-offline">
      <Alert density="compact">
        <WifiOff aria-hidden="true" />
        <AlertDescription>
          <strong className="font-semibold">{title}</strong> {text}
        </AlertDescription>
      </Alert>
    </output>
  );
}

function RefreshButton({
  store: { online, state },
  work: { refresh, isRefreshing },
}: Pick<StorePartProps, 'store' | 'work'>) {
  const { t } = useLingui();
  return (
    <Button
      type="button"
      variant="ghost"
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
function StoreHeader({ store, asList }: Pick<StorePartProps, 'store' | 'asList'>) {
  const { t } = useLingui();
  const { amount, mine } = useStoreSummary(store);
  return (
    <PageHeader
      title={t({ id: 'store.title', message: 'Store' })}
      description={store.state === 'loading' ? '…' : `${amount} · ${mine}`}
      actions={
        asList && hasStreet(store.state) ? (
          <Link to="/extensions" search={{}} className={cn(buttonVariants.outline, buttonSizes.sm)}>
            <StoreIcon aria-hidden="true" />
            {t({ id: 'store.view.street', message: 'Street' })}
          </Link>
        ) : undefined
      }
    />
  );
}

/** One line over the sky: the street, what waits for the reader, and the way to a source by name. */
function StreetHeader({
  store,
  work: { actions },
  covered = false,
  onOpen,
}: Pick<StorePartProps, 'store' | 'work'> & {
  /** Its actions sit under the docked details panel and must not take focus while hidden. */
  readonly covered?: boolean;
  readonly onOpen: (sourceId: string) => void;
}) {
  const { t } = useLingui();
  const isWide = useLayoutStore((layout) => layout.deviceLayout !== 'mobile');
  const { amount, mine } = useStoreSummary(store);
  const waiting = selectWaiting(store.shown);
  const [first] = waiting;
  const count = waiting.length;
  const notices = t({
    id: 'store.street.waiting',
    comment: 'Button: sources with an update or a problem.',
    message: plural(count, { one: '# notice', other: '# notices' }),
  });
  const find = t({ id: 'store.search.label', message: 'Find a shop' });
  // A phone has no room for both.
  const note = isWide ? `${amount} · ${mine}` : amount;
  return (
    <PageHeader
      inline
      title={
        store.state === 'loading'
          ? t({ id: 'store.title', message: 'Store' })
          : t({ id: 'store.street.title', message: 'The street' })
      }
      description={store.state === 'loading' ? '…' : note}
      actions={
        <div className="flex items-center gap-2.5" inert={covered}>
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
        </div>
      }
    />
  );
}

/** Where the list comes from, after everything else, with the way to ask for it again. */
function StoreFoot({ store, work }: Pick<StorePartProps, 'store' | 'work'>) {
  const { t } = useLingui();
  const { date } = useStoreSummary(store);
  const { showAll } = useHiddenSources(store);
  const count = store.hiddenCount;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-6">
      {date === null ? null : (
        <p className="type-meta text-muted-foreground">
          {t({ id: 'store.street.foot', message: `MangaVerse catalogue · list from ${date}` })}
        </p>
      )}
      <RefreshButton store={store} work={work} />
      {count === 0 ? null : (
        <Button type="button" variant="ghost" size="sm" onClick={showAll}>
          <Eye aria-hidden="true" />
          {t({
            id: 'store.foot.showHidden',
            comment: 'Button: brings back the sources the reader chose not to see in the store.',
            message: plural(count, { one: 'Show # hidden', other: 'Show # hidden' }),
          })}
        </Button>
      )}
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

interface StoreContentProps extends StorePartProps {
  readonly sourceId: string | undefined;
  readonly isCovered: boolean;
  readonly onOpen: (sourceId: string) => void;
  readonly onQuickLook: (source: StoreSource) => void;
}

/** The street, and from the tablet class the list under it. */
function StoreStreet({
  store,
  sourceId,
  isCovered,
  onOpen,
  onQuickLook,
  work,
  isWide,
}: Omit<StoreContentProps, 'asList'> & { readonly isWide: boolean }) {
  const { online, db, shown: sources } = store;
  const contentLanguages = contentLanguagesOf(store);
  const visit = useStreetVisits();
  return (
    <>
      <StreetView
        key={visit}
        sources={sources}
        contentLanguages={contentLanguages}
        actions={work.actions}
        offline={!online}
        isBusy={work.isBusy}
        openId={sourceId}
        covered={isCovered}
        notice={<OfflineNotice store={store} onPavement />}
        startShop={streetPlace.getState().shopId}
        startStreet={store.lastStreet}
        onArrive={(shopId, street) => {
          const moved = street !== (streetPlace.getState().street ?? store.lastStreet);
          streetPlace.setState({ shopId, street });
          // Only a convenience for the next visit, so a failed write is not worth a word.
          if (moved && db !== null)
            void saveStorePrefs(db, () => ({ lastStreet: street })).catch(() => undefined);
        }}
        onOpen={onOpen}
        onQuickLook={onQuickLook}
      />
      {isWide ? (
        // Beside open details, so every row of it can still be reached.
        <div className={isCovered ? 'pr-115' : undefined}>
          <div className={cn(GUTTER, 'pt-6 pb-8')}>
            <StoreDirectory sources={sources} contentLanguages={contentLanguages} inColumns />
            <StoreFoot store={store} work={work} />
            <StreetKeys />
          </div>
        </div>
      ) : null}
    </>
  );
}

function StoreContent(props: StoreContentProps) {
  const { store, asList, work } = props;
  const { t } = useLingui();
  // A phone shows one of the two; from the tablet class the list follows the street.
  const isWide = useLayoutStore((layout) => layout.deviceLayout !== 'mobile');
  const { state } = store;
  const showsStreet = hasStreet(state) && !asList;
  const isOpen = state === 'open' || state === 'needs-app-update';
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
  return (
    <>
      {state === 'needs-app-update' ? (
        <div className={showsStreet ? GUTTER : undefined}>
          <StoreTooNew onUpdate={() => work.actions.updateApp('')} />
        </div>
      ) : null}
      {showsStreet ? (
        <StoreStreet {...props} isWide={isWide} />
      ) : (
        <div className="flex flex-col gap-4">
          <OfflineNotice store={store} />
          <StoreDirectory sources={store.shown} contentLanguages={contentLanguagesOf(store)} />
          {isOpen ? <StoreFoot store={store} work={work} /> : null}
        </div>
      )}
      {isOpen ? null : (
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
    goToShop(id);
    void navigate({ to: '/extensions', search: {}, replace: true });
  };
  return { closeDetails, showOnStreet };
}

/** Hides a source with a way back at once; the end of the list has one for later. */
function useHideSource(store: Store) {
  const { t } = useLingui();
  const { hide, show } = useHiddenSources(store);
  return (id: string) => {
    const name = store.sources.find((source) => source.id === id)?.name ?? id;
    hide(id);
    notify.undoable({
      key: `store-hide:${id}`,
      message: t({ id: 'store.toast.hidden', message: `${name} is no longer shown here` }),
      undoLabel: t({ id: 'store.toast.undo', message: 'Undo' }),
      onUndo: () => show(id),
    });
  };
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
  const { closeDetails, showOnStreet } = useDetailsNavigation();
  const { sources, state, online, catalog, installed } = store;
  const shown = sources.find((source) => source.id === sourceId) ?? null;
  const others =
    shown === null || shown.notRespondingSince === null
      ? undefined
      : selectOthers(shown, store.shown, i18n.locale);
  return (
    <SourceDetails
      open={sourceId !== undefined && state !== 'loading' && !store.unreadable && hasRoom}
      docked={isDocked}
      source={shown}
      facts={shown === null ? null : selectSourceFacts(shown, catalog, installed)}
      others={
        others === undefined
          ? undefined
          : {
              language: languageDisplayName(others.language, i18n.locale, 'inline'),
              onSee: () => showOnStreet(others.first.id),
            }
      }
      actions={actions}
      offline={!online}
      busy={shown !== null && isBusy(shown.id)}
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
  onHide,
  work,
}: StorePartProps & {
  readonly sourceId: string | undefined;
  readonly isDocked: boolean;
  readonly look: QuickLook;
  readonly onCloseLook: () => void;
  readonly onHide: (sourceId: string) => void;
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
        onHide={onHide}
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
