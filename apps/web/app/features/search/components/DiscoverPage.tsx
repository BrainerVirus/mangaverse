import { useRef, type ComponentProps, type ReactNode, type Ref } from 'react';
import { useLingui } from '@lingui/react/macro';
import { TriangleAlert, CloudOff, Search } from '@app/design-system/icons';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DockPicker,
  ListRow,
  LoadingState,
  PageContainer,
  PageHeader,
  Rail,
  RailItem,
  SectionHeader,
  SectionHeaderSkeleton,
  cn,
  useRailController,
} from '@app/design-system';
import { sourcesPlaceAction } from '@/lib/sources-place.js';
import { RailControls } from '@/components/LocalizedChrome';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { useSkeletonReveal } from '@app/design-system/motion';
import { MangaCardSkeleton } from '@/components/manga/manga-card.js';
import { ResultCard } from './ResultCard.js';
import { useCopyDetails } from '@/lib/copy-details.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type {
  AppErrorKind,
  ChapterId,
  LibraryEntry,
  MangaId,
  MangaIdentity,
  NetworkCause,
} from '@app/shared';
import {
  DISCOVER_PREVIEW_SIZE,
  DISCOVER_RAIL_NEXT_PAGE_SKELETON_COUNT,
  DISCOVER_RAIL_PREFETCH_PX,
  DISCOVER_SECTION_PAGE_SIZE,
} from '../discover-sizes.js';
import { groupByRelease } from '../release-groups.js';
import { ReleaseGroups } from './ReleaseGroups.js';
import { useInfiniteScrollSentinel } from '../hooks/use-infinite-scroll-sentinel.js';
import type { ProviderSessionFailure } from '../session-state.js';
import { SignInPrompt } from './SignInPrompt.js';
import { DiscoverExpandedSectionHeader } from './DiscoverExpandedSectionHeader.js';
import { VirtualSearchGrid } from './VirtualSearchGrid.js';
import {
  DiscoverPosterHero,
  DiscoverPosterHeroSkeleton,
  type LoadedChaptersOptions,
} from './DiscoverPosterHero.js';
import {
  DiscoverGenres,
  DiscoverShapedHeading,
  DiscoverShapedHeadingSkeleton,
  DiscoverShapedSection,
  DiscoverShapedSkeleton,
  type DiscoverGenre,
} from './DiscoverShapedSections.js';
import {
  DEFAULT_SECTION_IDS,
  discoverShape,
  GENRES_ID,
  sectionOrder,
  sectionSpace,
  spotlightSection,
} from './discover-shapes.js';
import { QuickLookHost } from '@/features/quick-look/components/QuickLookHost.js';
import { LibraryEntriesProvider } from '@/features/card-actions/library-entries-context.js';

function providerLabelMap(
  providers: readonly {
    readonly providerId: string;
    readonly label?: string;
    readonly providerName?: string;
  }[],
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const provider of providers) {
    labels[provider.providerId] = provider.label ?? provider.providerName ?? provider.providerId;
  }
  return labels;
}

export type DiscoverSectionStatus = 'ok' | 'empty' | 'error' | 'loading';

/** A user-safe, classified explanation for one section (or one loaded section's next page). */
export interface DiscoverSectionFailure {
  /** An `AppErrorKind`: `rate-limited`, `offline`, `provider-unavailable`, … */
  readonly kind: AppErrorKind;
  readonly message: string;
  /** The typed network cause, when one was identified. */
  readonly networkCause?: NetworkCause;
  readonly dnsHostname?: string;
  /** A redacted one-liner for Copy details. */
  readonly details?: string;
  /** Usually clears on its own: the placeholder stays, with one calm note instead of an error. */
  readonly transient?: boolean;
}

export interface DiscoverSection {
  readonly id: string;
  readonly title: string;
  readonly capability: string;
  readonly results: readonly MangaIdentity[];
  /** The source sends scores and new chapters after its lists, so cards keep room for them. */
  readonly lateNumbers?: boolean;
  /** Omitted by callers that only have results: `ok` when non-empty, else `empty`. */
  readonly status?: DiscoverSectionStatus;
  readonly error?: DiscoverSectionFailure;
  /** More titles can be fetched for this rail's next horizontal page. */
  readonly hasMore?: boolean;
  /** The rail's next page is in flight; loaded results and skeleton placeholders stay. */
  readonly isFetchingNextPage?: boolean;
  /** The rail's next page failed; loaded results stay and a Retry is offered. */
  readonly nextPageError?: DiscoverSectionFailure;
}

export interface DiscoverProviderFeed {
  readonly providerId: string;
  readonly providerName: string;
  readonly sections: readonly DiscoverSection[];
  /** Genres the source can list, shown as tiles. */
  readonly genres?: readonly DiscoverGenre[] | undefined;
}

export interface DiscoverPageData {
  readonly providers: readonly DiscoverProviderFeed[];
}

/** Page-level failure, typed so a local-DB failure never reads as a provider failure. */
export interface DiscoverPageFailure {
  readonly kind: 'database' | 'provider' | 'settings';
  readonly title: string;
  readonly message: string;
  /** A redacted one-liner for Copy details, for provider failures only. */
  readonly details?: string;
}

export interface DiscoverExpandedSectionState {
  readonly title: string;
  readonly results: readonly MangaIdentity[];
  /** The shop's other titles, once the section itself has no more. */
  readonly rest?: readonly MangaIdentity[];
  /** When a list ordered by release loaded: its titles are grouped by how long before they came out. */
  readonly loadedAt?: number;
  readonly lateNumbers?: boolean;
  readonly isLoading: boolean;
  readonly isFetchingNextPage: boolean;
  readonly hasNextPage: boolean;
  /** The first page failed and there is nothing to show. */
  readonly error?: DiscoverSectionFailure;
  /** A later page failed; the already-loaded results stay. */
  readonly nextPageError?: DiscoverSectionFailure;
}

export interface DiscoverPageProps {
  readonly data: DiscoverPageData | undefined;
  readonly selectedProviderId: string | null;
  /** The source Discover opens on by default; shown with a filled house in the source pill. */
  readonly homeProviderId?: string | null;
  readonly expandedSection: { providerId: string; sectionId: string } | null;
  readonly expandedSectionState?: DiscoverExpandedSectionState;
  readonly isLoading: boolean;
  /** The page cannot be drawn: the library, the descriptor read or settings failed. */
  readonly failure?: DiscoverPageFailure;
  /** Non-blocking: settings could not be read, so Discover runs with safe defaults. */
  readonly settingsFailure?: DiscoverPageFailure;
  readonly showProviderHint?: boolean;
  /**
   * The account cannot reach providers (typed session outcome): the compact sign-in
   * prompt replaces the provider browser and every error card.
   */
  readonly sessionPrompt?: ProviderSessionFailure;
  /** A provider refusal is settling while the local account state is read. */
  readonly sessionPending?: boolean;
  onSignIn?: () => void;
  onSelectProvider: (providerId: string) => void;
  onSetHomeProvider?: (providerId: string) => void;
  onOpenManga: (mangaId: MangaId) => void;
  onOpenChapter?: (chapterId: ChapterId) => void;
  /** Card overflow actions (add to library, open source); omitted leaves them inert. */
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  /** A sharper cover for the poster, when the title's source offers one. */
  largeCoverUrl?: (manga: MangaIdentity) => string | undefined;
  /** Opens a poster title in the reader; its chapters may have to load first. */
  onStartReading?: (mangaId: MangaId) => void;
  /** The title `onStartReading` is still looking up. */
  startingMangaId?: MangaId | undefined;
  /** Counts the chapters of the poster on screen, for a source whose lists do not say. */
  loadedChapters?: ((mangaId: MangaId) => LoadedChaptersOptions) | undefined;
  /** The search button over the poster. */
  onOpenSearch?: () => void;
  /** Library membership for result-card badges. */
  libraryMangaIds?: ReadonlySet<MangaId>;
  /** Library entries for in-library result-card quick actions. */
  libraryEntries?: ReadonlyMap<MangaId, LibraryEntry>;
  onSeeAllSection: (providerId: string, sectionId: string) => void;
  onBackFromSection: () => void;
  onLoadMoreSection?: () => void;
  /** Loads the next horizontal page of one preview rail, when it has more titles. */
  onLoadMoreRailSection?: (sectionId: string) => void;
  /** Retries a failed next rail page, keeping the titles already loaded. */
  onRetryRailSection?: (sectionId: string) => void;
  onRetrySection?: (sectionId: string) => void;
  onRetryExpandedSection?: () => void;
  onRetrySettings?: () => void;
  onBrowseProviders?: () => void;
  /**
   * The committed (debounced) connection is offline. Discover then says so in place, only where
   * the network is needed, keeps whatever is cached and offers the Library instead.
   */
  readonly offline?: boolean;
  /** The local fallback while offline: the Library works without a connection. */
  onOpenLibrary?: () => void;
  onRetry?: () => void;
  /** Writes the redacted failure line; false when the clipboard refused. */
  onCopyDetails?: (text: string) => Promise<boolean>;
  /** Renders the Check connection control for the active provider, when available. */
  renderCheckConnection?: (providerId: string, providerName: string) => ReactNode;
  dnsSuggestion?: ReactNode;
}

/** The Retry and Copy details controls under a failed section's alert. */
function SectionFailureActions({
  details,
  onRetry,
  onCopyDetails,
  renderCheckConnection,
  providerId,
  providerName,
}: {
  details: string | undefined;
  onRetry: (() => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
  providerId: string | undefined;
  providerName: string | undefined;
}) {
  const { status, copy } = useCopyDetails(onCopyDetails);
  const { t } = useLingui();
  const canCheck =
    renderCheckConnection !== undefined && providerId !== undefined && providerName !== undefined;
  if (
    onRetry === undefined &&
    (onCopyDetails === undefined || details === undefined) &&
    !canCheck
  ) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {onRetry !== undefined ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t({ id: 'sync.retry', message: 'Retry' })}
        </Button>
      ) : null}
      {onCopyDetails !== undefined && details !== undefined ? (
        <Button type="button" variant="outline" size="sm" onClick={() => copy(details)}>
          {t({ id: 'discover.copyDetails', message: 'Copy details' })}
        </Button>
      ) : null}
      {renderCheckConnection !== undefined && providerId !== undefined && providerName !== undefined
        ? renderCheckConnection(providerId, providerName)
        : null}
      {status === 'copied' ? (
        <output>{t({ id: 'discover.copied', message: 'Copied' })}</output>
      ) : null}
      {status === 'failed' ? (
        <output>{t({ id: 'discover.copyFailed', message: 'Couldn’t copy' })}</output>
      ) : null}
    </div>
  );
}

/** Stops the pulse of the placeholders inside: nothing is loading behind them right now. */
const STILL_PLACEHOLDER_CLASSES = '[&_.animate-pulse]:animate-none';

/**
 * The calm outage note at the top of Discover (or an expanded grid).
 * - `banner`: overlaid over the Spotlight hero's artwork band so layout never shifts.
 * - `inline`: in-flow above the first section when no Spotlight leads, so headings and cards are never covered.
 * - `overlay`: overlaid over an empty expanded-grid skeleton.
 */
function QuietFailureNote({
  message,
  onRetry,
  placement = 'overlay',
}: {
  message: string;
  onRetry: (() => void) | undefined;
  placement?: 'overlay' | 'inline' | 'banner';
}) {
  const { t } = useLingui();
  const wrapperClass =
    placement === 'banner'
      ? 'discover-quiet-banner'
      : placement === 'inline'
        ? 'mb-4 flex justify-center'
        : 'pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center px-4';
  return (
    <output className={wrapperClass}>
      <ListRow
        tone="card"
        padding="row"
        data-testid="discover-quiet-note"
        data-placement={placement}
        className="pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-2"
      >
        <p className="type-body min-w-0 break-words">{message}</p>
        {onRetry !== undefined ? (
          <div className="shrink-0">
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              {t({ id: 'sync.retry', message: 'Retry' })}
            </Button>
          </div>
        ) : null}
      </ListRow>
    </output>
  );
}

function railViewportFromTarget(target: EventTarget): HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null;
  if (target.matches('[data-rail-viewport]')) return target;
  return target.closest('[data-rail-viewport]');
}

function isNearRailEnd(viewport: HTMLElement): boolean {
  const max = viewport.scrollWidth - viewport.clientWidth;
  const offset = Math.abs(viewport.scrollLeft);
  return max - offset <= DISCOVER_RAIL_PREFETCH_PX;
}

/** A section's heading and the way to its full list, which there is once it has titles. */
function DiscoverSectionHeading({
  section,
  controller,
  onSeeAll,
}: {
  readonly section: DiscoverSection;
  readonly controller: ReturnType<typeof useRailController>;
  readonly onSeeAll: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const shape = discoverShape(section.id);
  const seeAll =
    onSeeAll === undefined ? null : (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-testid={`discover-section-${section.id}-see-all`}
        onClick={onSeeAll}
      >
        {t({ id: 'discover.seeAll', message: 'See all' })}
      </Button>
    );
  if (shape !== 'rail') {
    return (
      <DiscoverShapedHeading
        sectionId={section.id}
        // The text, not the button's padding, lines up with the rows under it.
        action={seeAll !== null ? <div className="-me-2 flex shrink-0">{seeAll}</div> : null}
      />
    );
  }
  return (
    <SectionHeader
      id={`discover-section-${section.id}`}
      title={section.title}
      action={
        seeAll === null ? undefined : (
          <>
            {seeAll}
            {/* A phone swipes; there the arrows would only cut the heading short. */}
            <div className="flex max-tablet:hidden">
              <RailControls controller={controller} />
            </div>
          </>
        )
      }
    />
  );
}

function DiscoverSectionPreview({
  section,
  providerId,
  providerName,
  onOpenManga,
  onSeeAll,
  onRetry,
  onLoadMore,
  onRetryNextPage,
  onCopyDetails,
  renderCheckConnection,
  onResultAction,
  libraryMangaIds,
}: {
  section: DiscoverSection;
  providerId: string;
  providerName: string;
  onOpenManga: (mangaId: MangaId) => void;
  onSeeAll: () => void;
  onRetry: (() => void) | undefined;
  onLoadMore: (() => void) | undefined;
  onRetryNextPage: (() => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  const { t } = useLingui();
  const status = sectionStatus(section);
  const sectionTitle = section.title;
  const railController = useRailController();
  // The cards take the skeleton's slots at full opacity: a reveal from nothing left a frame where
  // neither the skeleton nor the cards painted, and the page background flashed through on phones.

  return (
    <section
      aria-labelledby={`discover-section-${section.id}`}
      className={cn('flex flex-col', sectionSpace(section.id))}
    >
      <DiscoverSectionHeading
        section={section}
        controller={railController}
        onSeeAll={status === 'ok' ? onSeeAll : undefined}
      />

      {status === 'loading' ? (
        <div aria-busy="true">
          <DiscoverSectionSkeleton sectionId={section.id} />
        </div>
      ) : null}

      {status === 'error' && section.error?.transient === true ? (
        <div className={STILL_PLACEHOLDER_CLASSES}>
          <DiscoverSectionSkeleton sectionId={section.id} />
        </div>
      ) : null}

      {status === 'error' && section.error?.transient !== true ? (
        <ListRow
          tone="warning"
          padding="row"
          role="alert"
          aria-live="polite"
          data-testid={`discover-section-${section.id}-error`}
          className="flex flex-wrap items-center gap-x-3 gap-y-2"
        >
          <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
            <p className="type-label break-words text-foreground">
              {t({
                id: 'discover.sectionLoadFailed',
                comment: 'Section title followed by its load failure.',
                message: `${sectionTitle} couldn’t load`,
              })}
            </p>
            <p className="type-meta break-words text-muted-foreground">
              {section.error?.message ??
                t({
                  id: 'discover.sectionLoadFallback',
                  message: 'This section could not load. Try again in a moment.',
                })}
            </p>
          </div>
          <SectionFailureActions
            details={section.error?.details}
            onRetry={onRetry}
            onCopyDetails={onCopyDetails}
            renderCheckConnection={renderCheckConnection}
            providerId={providerId}
            providerName={providerName}
          />
        </ListRow>
      ) : null}

      {status === 'ok' ? (
        <DiscoverSectionTitles
          section={section}
          controller={railController}
          providerId={providerId}
          providerName={providerName}
          onOpenManga={onOpenManga}
          onLoadMore={onLoadMore}
          onRetryNextPage={onRetryNextPage}
          renderCheckConnection={renderCheckConnection}
          {...(onResultAction === undefined ? {} : { onResultAction })}
          {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
        />
      ) : null}
    </section>
  );
}

/** The loaded titles in the section's own shape; one without a shape is a paged rail. */
function DiscoverSectionTitles(rail: ComponentProps<typeof DiscoverSectionRail>) {
  const { section } = rail;
  if (discoverShape(section.id) === 'rail') return <DiscoverSectionRail {...rail} />;
  return (
    <div data-testid={`discover-section-${section.id}`} data-discover-section-rail="">
      <DiscoverShapedSection
        sectionId={section.id}
        results={section.results}
        sourceLabel={rail.providerName}
        lateNumbers={section.lateNumbers === true}
        libraryMangaIds={rail.libraryMangaIds}
        onOpenManga={rail.onOpenManga}
        onResultAction={rail.onResultAction}
      />
    </div>
  );
}

/** Callers that only have results leave the status out. */
function sectionStatus(section: DiscoverSection): DiscoverSectionStatus {
  return section.status ?? (section.results.length > 0 ? 'ok' : 'empty');
}

function DiscoverRailSkeleton() {
  return (
    <Rail size="cover-md">
      {Array.from({ length: DISCOVER_PREVIEW_SIZE }, (_, index) => (
        <RailItem key={index}>
          <MangaCardSkeleton />
        </RailItem>
      ))}
    </Rail>
  );
}

/** A section while its preview loads: the boxes its titles will take, so the page does not move. */
function DiscoverSectionSkeleton({ sectionId }: { readonly sectionId: string }) {
  return (
    <div data-testid="discover-grid-skeleton" aria-hidden="true">
      {discoverShape(sectionId) !== 'rail' ? (
        <DiscoverShapedSkeleton sectionId={sectionId} />
      ) : (
        <DiscoverRailSkeleton />
      )}
    </div>
  );
}

/** A loaded section: one horizontal row of real rail cards with lazy next-page loading. */
function DiscoverSectionRail({
  section,
  controller,
  providerId,
  providerName,
  onOpenManga,
  onLoadMore,
  onRetryNextPage,
  renderCheckConnection,
  onResultAction,
  libraryMangaIds,
}: {
  section: DiscoverSection;
  controller: ReturnType<typeof useRailController>;
  providerId: string;
  providerName: string;
  onOpenManga: (mangaId: MangaId) => void;
  onLoadMore: (() => void) | undefined;
  onRetryNextPage: (() => void) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  const { t } = useLingui();
  const isFetchingNextPage = section.isFetchingNextPage === true;
  const canLoadMore =
    section.hasMore === true &&
    !isFetchingNextPage &&
    section.nextPageError === undefined &&
    section.results.length > 0 &&
    onLoadMore !== undefined;

  const maybeLoadMore = (target: EventTarget) => {
    if (!canLoadMore || onLoadMore === undefined) return;
    const viewport = railViewportFromTarget(target);
    if (viewport === null || !isNearRailEnd(viewport)) return;
    onLoadMore();
  };

  return (
    <div
      data-testid={`discover-section-${section.id}`}
      data-discover-section-rail=""
      aria-busy={isFetchingNextPage || undefined}
      onScrollCapture={(event) => maybeLoadMore(event.target)}
      onFocusCapture={(event) => maybeLoadMore(event.target)}
    >
      <Rail controller={controller} size="cover-md" labelledBy={`discover-section-${section.id}`}>
        {section.results.map((manga) => (
          <RailItem key={manga.id}>
            <ResultCard
              manga={manga}
              sourceLabel={providerName}
              density="rail"
              lateNumbers={section.lateNumbers === true}
              onOpen={() => onOpenManga(manga.id)}
              inLibrary={libraryMangaIds?.has(manga.id) ?? false}
              {...(onResultAction === undefined
                ? {}
                : { onAction: (action: string) => onResultAction(manga, action) })}
            />
          </RailItem>
        ))}
        {isFetchingNextPage
          ? Array.from({ length: DISCOVER_RAIL_NEXT_PAGE_SKELETON_COUNT }, (_, index) => (
              <RailItem key={`loading-${index}`} aria-hidden="true">
                <MangaCardSkeleton />
              </RailItem>
            ))
          : null}
        {section.nextPageError?.transient === true ? (
          <RailItem>
            <div className={`relative ${STILL_PLACEHOLDER_CLASSES}`}>
              <MangaCardSkeleton />
              <div className="absolute inset-0 flex items-center justify-center">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t({ id: 'discover.retryMore', message: 'Retry loading more titles' })}
                  onClick={() => onRetryNextPage?.()}
                >
                  {t({ id: 'sync.retry', message: 'Retry' })}
                </Button>
              </div>
            </div>
          </RailItem>
        ) : null}
      </Rail>
      {section.nextPageError !== undefined && section.nextPageError.transient !== true ? (
        <div className="mt-3">
          <LoadMoreFailure
            message={section.nextPageError.message}
            onRetry={() => onRetryNextPage?.()}
            providerId={providerId}
            providerName={providerName}
            {...(renderCheckConnection !== undefined ? { renderCheckConnection } : {})}
          />
        </div>
      ) : null}
    </div>
  );
}

function DiscoverAllSectionsFailure({
  provider,
  message,
  details,
  networkCause,
  onRetry,
  onCopyDetails,
  renderCheckConnection,
}: {
  provider: DiscoverProviderFeed;
  message: string | undefined;
  details: string | undefined;
  networkCause: NetworkCause | undefined;
  onRetry: (() => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const { t } = useLingui();
  const { status, copy } = useCopyDetails(onCopyDetails);
  const providerName = provider.providerName;
  const summary =
    message ??
    t({
      id: 'discover.allSectionsFailed',
      message: 'Every section from this shop failed to load. Try again.',
    });
  const report =
    networkCause === undefined
      ? summary
      : t({
          id: 'discover.networkCause',
          comment: 'Failure summary followed by the typed network cause.',
          message: `${summary} · Network: ${networkCause}`,
        });
  return (
    <div role="alert" data-testid="discover-all-sections-error">
      <ErrorState
        title={t({
          id: 'discover.providerLoadFailed',
          comment: 'Provider name followed by the Discover feed load failure.',
          message: `${providerName} couldn’t load Discover`,
        })}
        message={report}
        {...(onRetry !== undefined ? { onRetry } : {})}
        {...(onCopyDetails !== undefined && details !== undefined
          ? {
              detailsAction: {
                label: t({ id: 'discover.copyDetails', message: 'Copy details' }),
                onClick: () => copy(details),
                status,
                fallbackText: details,
              },
            }
          : {})}
      />
      {renderCheckConnection !== undefined ? (
        <div className="mt-3 flex justify-center">
          {renderCheckConnection(provider.providerId, provider.providerName)}
        </div>
      ) : null}
    </div>
  );
}

function DiscoverExpandedSectionView({
  state,
  providerId,
  providerName,
  onOpenManga,
  onBackFromSection,
  onLoadMoreSection,
  onRetry,
  onCopyDetails,
  renderCheckConnection,
  onResultAction,
  libraryMangaIds,
}: {
  state: DiscoverExpandedSectionState;
  providerId: string;
  providerName: string;
  onOpenManga: (mangaId: MangaId) => void;
  onBackFromSection: () => void;
  onLoadMoreSection?: () => void;
  onRetry: () => void;
  onCopyDetails?: (text: string) => Promise<boolean>;
  renderCheckConnection?: ((providerId: string, providerName: string) => ReactNode) | undefined;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  const hasInitialFailure =
    state.error !== undefined && state.error.transient !== true && state.results.length === 0;

  return (
    <div className="flex flex-col gap-4" data-testid="discover-expanded-section">
      {hasInitialFailure ? (
        <ExpandedFailure
          state={state}
          providerId={providerId}
          providerName={providerName}
          onRetry={onRetry}
          onBack={onBackFromSection}
          {...(onCopyDetails !== undefined ? { onCopyDetails } : {})}
          {...(renderCheckConnection !== undefined ? { renderCheckConnection } : {})}
        />
      ) : (
        <ExpandedResults
          state={state}
          providerId={providerId}
          providerName={providerName}
          onOpenManga={onOpenManga}
          onLoadMoreSection={onLoadMoreSection}
          onRetry={onRetry}
          {...(renderCheckConnection !== undefined ? { renderCheckConnection } : {})}
          {...(onResultAction === undefined ? {} : { onResultAction })}
          {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
        />
      )}
    </div>
  );
}

function ExpandedFailure({
  state,
  providerId,
  providerName,
  onRetry,
  onBack,
  onCopyDetails,
  renderCheckConnection,
}: {
  state: DiscoverExpandedSectionState;
  providerId: string;
  providerName: string;
  onRetry: () => void;
  onBack: () => void;
  onCopyDetails?: (text: string) => Promise<boolean>;
  renderCheckConnection?: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const { t } = useLingui();
  const { status, copy } = useCopyDetails(onCopyDetails);
  const details = state.error?.details;
  const sectionTitle = state.title;

  return (
    <div role="alert">
      <ErrorState
        title={t({
          id: 'discover.sectionLoadFailed',
          comment: 'Section title followed by its load failure.',
          message: `${sectionTitle} couldn’t load`,
        })}
        message={
          state.error?.message ??
          t({
            id: 'discover.sectionLoadFallback',
            message: 'This section could not load. Try again in a moment.',
          })
        }
        onRetry={onRetry}
        onBack={onBack}
        {...(onCopyDetails !== undefined && details !== undefined
          ? {
              detailsAction: {
                label: t({ id: 'discover.copyDetails', message: 'Copy details' }),
                onClick: () => copy(details),
                status,
                fallbackText: details,
              },
            }
          : {})}
      />
      {renderCheckConnection !== undefined ? (
        <div className="mt-3 flex justify-center">
          {renderCheckConnection(providerId, providerName)}
        </div>
      ) : null}
    </div>
  );
}

function ExpandedResults({
  state,
  providerId,
  providerName,
  onOpenManga,
  onLoadMoreSection,
  onRetry,
  renderCheckConnection,
  onResultAction,
  libraryMangaIds,
}: {
  state: DiscoverExpandedSectionState;
  providerId: string;
  providerName: string;
  onOpenManga: (mangaId: MangaId) => void;
  onLoadMoreSection: (() => void) | undefined;
  onRetry: () => void;
  renderCheckConnection?: ((providerId: string, providerName: string) => ReactNode) | undefined;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  const { t } = useLingui();
  const sentinelRef = useRef<HTMLDivElement>(null);
  const sectionTitle = state.title;
  const gridName = t({
    id: 'discover.sectionGrid',
    comment: 'Accessible name of one section title grid.',
    message: `${sectionTitle} titles`,
  });
  const canLoadMore =
    state.hasNextPage &&
    !state.isFetchingNextPage &&
    state.nextPageError === undefined &&
    state.results.length > 0;

  useInfiniteScrollSentinel(
    sentinelRef,
    onLoadMoreSection,
    canLoadMore && onLoadMoreSection !== undefined,
  );

  if (state.results.length === 0) {
    if (state.error?.transient === true) {
      return (
        <div className={`relative ${STILL_PLACEHOLDER_CLASSES}`}>
          <div aria-hidden="true">
            <LoadingState type="grid" count={DISCOVER_SECTION_PAGE_SIZE} />
          </div>
          <QuietFailureNote message={state.error.message} onRetry={onRetry} />
        </div>
      );
    }
    return state.isLoading ? (
      <LoadingState type="grid" count={DISCOVER_SECTION_PAGE_SIZE} />
    ) : (
      <EmptyState type="no-results" />
    );
  }

  const grid = (titles: readonly MangaIdentity[], name: string) => (
    <VirtualSearchGrid
      results={titles}
      onOpenManga={onOpenManga}
      density="rail"
      lateNumbers={state.lateNumbers === true}
      roving
      gridProps={{ role: 'grid', 'aria-label': name }}
      {...(onResultAction === undefined ? {} : { onResultAction })}
      {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
    />
  );

  return (
    <>
      <ExpandedTitles state={state} gridName={gridName} providerName={providerName}>
        {grid}
      </ExpandedTitles>
      {state.isFetchingNextPage ? (
        <LoadingState type="grid" count={DISCOVER_SECTION_PAGE_SIZE} />
      ) : null}
      {state.nextPageError !== undefined ? (
        <LoadMoreFailure
          message={state.nextPageError.message}
          onRetry={onRetry}
          providerId={providerId}
          providerName={providerName}
          {...(renderCheckConnection !== undefined ? { renderCheckConnection } : {})}
        />
      ) : null}
      {canLoadMore ? <div ref={sentinelRef} aria-hidden className="h-px w-full" /> : null}
    </>
  );
}

/** The section's own titles, by the time they came out when known, then the shop's other titles. */
function ExpandedTitles({
  state: { results, loadedAt, rest = [] },
  gridName,
  providerName,
  children,
}: {
  readonly state: DiscoverExpandedSectionState;
  readonly gridName: string;
  readonly providerName: string;
  readonly children: (titles: readonly MangaIdentity[], name: string) => ReactNode;
}) {
  const { t } = useLingui();
  const groups = loadedAt === undefined ? undefined : groupByRelease(results, loadedAt);
  const restTitle = t({
    id: 'discover.moreFromShop',
    comment: "Heading over a shop's other titles, after a list that has ended.",
    message: `More from ${providerName}`,
  });
  return (
    <>
      {groups === undefined ? (
        children(results, gridName)
      ) : (
        <ReleaseGroups groups={groups} label={gridName}>
          {children}
        </ReleaseGroups>
      )}
      {rest.length === 0 ? null : (
        <section aria-labelledby="discover-rest" className="flex flex-col gap-3 pt-6">
          <h2 id="discover-rest" className="type-shelf">
            {restTitle}
          </h2>
          {children(rest, restTitle)}
        </section>
      )}
    </>
  );
}

function LoadMoreFailure({
  message,
  onRetry,
  providerId,
  providerName,
  renderCheckConnection,
}: {
  message: string;
  onRetry: () => void;
  providerId: string;
  providerName: string;
  renderCheckConnection?: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const { t } = useLingui();
  return (
    <ListRow
      tone="warning"
      padding="row"
      role="alert"
      aria-live="polite"
      data-testid="discover-section-load-more-error"
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
    >
      <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <p className="type-label text-foreground">
          {t({ id: 'discover.loadMoreFailed', message: 'Couldn’t load more' })}
        </p>
        <p className="type-meta break-words text-muted-foreground">{message}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t({ id: 'sync.retry', message: 'Retry' })}
        </Button>
        {renderCheckConnection !== undefined
          ? renderCheckConnection(providerId, providerName)
          : null}
      </div>
    </ListRow>
  );
}

/** Each section sets the room after it (`sectionSpace`). */
const SECTION_STACK = 'flex flex-col';
const SPOTLIGHT_SLOT = 'pb-4 empty:hidden tablet:pb-6';

/** The page's notes under the poster; nothing, not even a gap, when there are none. */
function DiscoverNotices({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-col gap-4 pb-9 empty:hidden">{children}</div>;
}

/**
 * The poster and rail-shaped sections: each skeleton holds the
 * geometry it will be replaced by (proposal §3.5, M2 settle), so the loaded page does not jump.
 * Three section skeletons stand in for the provider's sections; the rest is below the fold.
 */
function DiscoverLoading({
  providerName,
  offline = false,
  poster,
  notices,
}: {
  readonly providerName?: string | undefined;
  readonly offline?: boolean;
  /** The page opens with the poster; a "See all" page does not. */
  readonly poster: boolean;
  readonly notices: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-4" aria-busy="true" data-discover-loading>
      {/* One polite status per page; every placeholder below is aria-hidden. While offline the
          in-context connectivity note is the one live region, so the loading status stays quiet. */}
      {offline ? null : (
        <output className="sr-only" data-testid="discover-loading-status">
          {providerName === undefined
            ? t({ id: 'discover.loadingStatusGeneric', message: 'Loading Discover' })
            : t({
                id: 'discover.loadingStatus',
                comment: 'Polite status while Discover loads, followed by the provider name.',
                message: `Loading Discover from ${providerName}`,
              })}
        </output>
      )}
      <div className={SECTION_STACK}>
        <div className={SPOTLIGHT_SLOT}>{poster ? <DiscoverPosterHeroSkeleton /> : null}</div>
        <DiscoverNotices>{notices}</DiscoverNotices>
        <div className="flex flex-col" aria-hidden="true">
          {DEFAULT_SECTION_IDS.map((sectionId) => (
            <div key={sectionId} className={cn('flex flex-col', sectionSpace(sectionId))}>
              {discoverShape(sectionId) === 'rail' ? (
                <SectionHeaderSkeleton action />
              ) : (
                <DiscoverShapedHeadingSkeleton sectionId={sectionId} />
              )}
              <DiscoverSectionSkeleton sectionId={sectionId} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The in-context offline message (Offline & connection, Option C): a polite status where a
 * network action was attempted, never a page. Cached sections stay; refreshing is already queued
 * behind the connection and runs by itself when it returns.
 */
function DiscoverOfflineNote({
  onOpenLibrary,
}: {
  readonly onOpenLibrary: (() => void) | undefined;
}) {
  const { t } = useLingui();
  return (
    <output className="block" data-testid="discover-offline-note" data-connectivity-note="">
      <Alert>
        <CloudOff aria-hidden />
        <AlertTitle>
          {t({ id: 'discover.offline.title', message: 'Discover needs a connection' })}
        </AlertTitle>
        <AlertDescription>
          <p>
            {t({
              id: 'discover.offline.body',
              message:
                'Showing what is saved on this device. Refreshing runs by itself when you are back online.',
            })}
          </p>
          {onOpenLibrary !== undefined ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={onOpenLibrary}
            >
              {t({ id: 'discover.offline.openLibrary', message: 'Open library' })}
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    </output>
  );
}

export function DiscoverPage(props: DiscoverPageProps) {
  return (
    <LocaleScope>
      <LocalizedDiscoverPage {...props} />
    </LocaleScope>
  );
}

// react-doctor-disable-next-line react-doctor/no-high-complexity-react-function -- ruling: discover-page-surface: the route wires optional offline, session, provider, failure, settings and expanded-section surfaces; the branch count is composition, not logic to split.
function LocalizedDiscoverPage({
  data,
  selectedProviderId,
  homeProviderId,
  expandedSection,
  expandedSectionState,
  isLoading,
  failure,
  settingsFailure,
  showProviderHint = false,
  sessionPrompt,
  sessionPending = false,
  onSignIn,
  onSelectProvider,
  onSetHomeProvider,
  onOpenManga,
  onOpenChapter,
  onResultAction,
  largeCoverUrl,
  onStartReading,
  startingMangaId,
  loadedChapters,
  onOpenSearch,
  libraryMangaIds,
  libraryEntries,
  onSeeAllSection,
  onBackFromSection,
  onLoadMoreSection,
  onLoadMoreRailSection,
  onRetryRailSection,
  onRetrySection,
  onRetryExpandedSection,
  onRetrySettings,
  onBrowseProviders,
  offline = false,
  onOpenLibrary,
  onRetry,
  onCopyDetails,
  renderCheckConnection,
  dnsSuggestion,
}: DiscoverPageProps) {
  const { t } = useLingui();
  const providers = data?.providers ?? [];
  const activeProviderId = selectedProviderId ?? providers[0]?.providerId ?? null;
  const activeProvider = providers.find((provider) => provider.providerId === activeProviderId);
  const isExpandedView =
    expandedSection !== null &&
    expandedSectionState !== undefined &&
    (expandedSection.providerId === activeProviderId || (isLoading && activeProviderId === null));
  const sessionGated = sessionPrompt !== undefined && onSignIn !== undefined;

  const totalTitles = providers.reduce(
    (count, provider) =>
      count +
      provider.sections.reduce((sectionCount, section) => sectionCount + section.results.length, 0),
    0,
  );

  const showCount = !sessionGated && !isExpandedView && failure === undefined && totalTitles > 0;
  // The tabs and the panel fade in where the page skeleton was; the header never moved.
  const browserRef = useSkeletonReveal(isLoading);

  const sourceLabels = providerLabelMap(providers);

  // The poster is the top of the page, behind the title (DESIGN.md §7.4.1), so the page's notes go
  // under it instead of pushing it down.
  const loadingPoster = expandedSection === null;
  const posterLeads =
    !sessionGated &&
    failure === undefined &&
    (sessionPending || isLoading
      ? loadingPoster
      : activeProvider !== undefined && hasSpotlight(activeProvider, isExpandedView, offline));
  const notices = sessionPending ? null : (
    <>
      {offline && failure === undefined && !isExpandedView ? (
        <DiscoverOfflineNote onOpenLibrary={onOpenLibrary} />
      ) : null}
      <DiscoverSettingsSurface
        settingsFailure={settingsFailure}
        onRetrySettings={onRetrySettings}
      />
      {dnsSuggestion}
    </>
  );
  const noticesUnderPoster = posterLeads;
  const dock =
    !sessionGated && !sessionPending && failure === undefined && activeProvider !== undefined;

  return (
    <LibraryEntriesProvider entries={libraryEntries}>
      <div className={cn('flex flex-col', dock && 'dock-page')}>
        <PageContainer variant={isExpandedView ? 'wide' : 'poster'}>
          <div className="flex items-start gap-6">
            <section
              aria-label={
                isExpandedView
                  ? expandedSectionState.title
                  : t({ id: 'discover.title', message: 'Discover' })
              }
              className="flex min-w-0 flex-1 flex-col gap-4"
            >
              {isExpandedView ? (
                <DiscoverExpandedSectionHeader
                  title={expandedSectionState.title}
                  backLabel={t({ id: 'discover.backToDiscover', message: 'Back to discover' })}
                  onBack={onBackFromSection}
                />
              ) : (
                <PageHeader
                  overArt={posterLeads}
                  actions={
                    posterLeads && onOpenSearch !== undefined ? (
                      <Button
                        type="button"
                        variant="poster"
                        size="icon"
                        className="size-11"
                        aria-label={t({ id: 'nav.search', message: 'Search' })}
                        onClick={onOpenSearch}
                      >
                        <Search aria-hidden />
                      </Button>
                    ) : null
                  }
                  title={t({ id: 'discover.title', message: 'Discover' })}
                  description={t({
                    id: 'discover.description',
                    message: 'Browse trending, popular, latest and more from your enabled shops.',
                  })}
                  {...(showCount
                    ? {
                        count: totalTitles,
                        countLabel: t({
                          id: 'discover.titlesLabel',
                          comment: 'Unit beside the Discover title total.',
                          message: 'titles',
                        }),
                      }
                    : {})}
                />
              )}
              {sessionGated ? (
                <SignInPrompt reason={sessionPrompt} onSignIn={onSignIn} />
              ) : sessionPending ? (
                isExpandedView ? (
                  <LoadingState type="grid" count={DISCOVER_SECTION_PAGE_SIZE} />
                ) : (
                  <DiscoverLoading
                    providerName={activeProvider?.providerName}
                    offline={offline}
                    poster={loadingPoster}
                    notices={null}
                  />
                )
              ) : (
                <>
                  <DiscoverLoadingSurface
                    isLoading={isLoading}
                    isExpandedView={isExpandedView}
                    hasActiveProvider={activeProvider !== undefined}
                    failure={failure}
                    providerName={activeProvider?.providerName}
                    offline={offline}
                    poster={loadingPoster}
                    notices={noticesUnderPoster ? notices : null}
                  />
                  <DiscoverFailureSurface
                    failure={failure}
                    hasExpandedSection={expandedSection !== null}
                    onRetry={onRetry}
                    onBackFromSection={onBackFromSection}
                    onCopyDetails={onCopyDetails}
                    activeProviderId={activeProvider?.providerId}
                    activeProviderName={activeProvider?.providerName}
                    renderCheckConnection={renderCheckConnection}
                  />
                  {noticesUnderPoster ? null : notices}
                  <DiscoverHintSurface
                    failure={failure}
                    showProviderHint={showProviderHint}
                    onBrowseProviders={onBrowseProviders}
                  />
                  <DiscoverBrowserSurface
                    browserRef={browserRef}
                    failure={failure}
                    activeProvider={activeProvider}
                    isExpandedView={isExpandedView}
                    expandedSectionState={expandedSectionState}
                    onOpenManga={onOpenManga}
                    {...(onResultAction === undefined ? {} : { onResultAction })}
                    notices={noticesUnderPoster && !isLoading ? notices : null}
                    largeCoverUrl={largeCoverUrl}
                    onStartReading={onStartReading}
                    startingMangaId={startingMangaId}
                    loadedChapters={loadedChapters}
                    {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
                    onSeeAllSection={onSeeAllSection}
                    onBackFromSection={onBackFromSection}
                    onLoadMoreSection={onLoadMoreSection}
                    onLoadMoreRailSection={onLoadMoreRailSection}
                    onRetryRailSection={onRetryRailSection}
                    onRetrySection={onRetrySection}
                    onRetryExpandedSection={onRetryExpandedSection}
                    onCopyDetails={onCopyDetails}
                    renderCheckConnection={renderCheckConnection}
                    offline={offline}
                  />
                </>
              )}
            </section>
            <QuickLookHost
              onOpenManga={onOpenManga}
              onOpenChapter={onOpenChapter}
              sourceLabels={sourceLabels}
            />
          </div>
        </PageContainer>
        {dock ? (
          <DiscoverSourceDock
            providers={providers}
            activeProviderId={activeProvider.providerId}
            homeProviderId={homeProviderId}
            onSelectProvider={onSelectProvider}
            onSetHomeProvider={onSetHomeProvider}
            onBrowseProviders={onBrowseProviders}
          />
        ) : null}
      </div>
    </LibraryEntriesProvider>
  );
}

function DiscoverLoadingSurface({
  isLoading,
  isExpandedView,
  hasActiveProvider,
  failure,
  providerName,
  offline,
  poster,
  notices,
}: {
  poster: boolean;
  notices: ReactNode;
  isLoading: boolean;
  isExpandedView: boolean;
  hasActiveProvider: boolean;
  failure: DiscoverPageFailure | undefined;
  providerName: string | undefined;
  offline: boolean;
}) {
  if (!isLoading || failure !== undefined) return null;
  if (isExpandedView) {
    return hasActiveProvider ? null : (
      <LoadingState type="grid" count={DISCOVER_SECTION_PAGE_SIZE} />
    );
  }
  return (
    <DiscoverLoading
      providerName={providerName}
      offline={offline}
      poster={poster}
      notices={notices}
    />
  );
}

function DiscoverFailureSurface({
  failure,
  hasExpandedSection,
  onRetry,
  onBackFromSection,
  onCopyDetails,
  activeProviderId,
  activeProviderName,
  renderCheckConnection,
}: {
  failure: DiscoverPageFailure | undefined;
  hasExpandedSection: boolean;
  onRetry: (() => void) | undefined;
  onBackFromSection: () => void;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  activeProviderId: string | undefined;
  activeProviderName: string | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const { t } = useLingui();
  const { status, copy } = useCopyDetails(onCopyDetails);
  if (failure === undefined) return null;
  const details = failure.details;

  return (
    <div role="alert">
      <ErrorState
        title={failure.title}
        message={failure.message}
        {...(onRetry !== undefined ? { onRetry } : {})}
        {...(hasExpandedSection ? { onBack: onBackFromSection } : {})}
        {...(onCopyDetails !== undefined && details !== undefined
          ? {
              detailsAction: {
                label: t({ id: 'discover.copyDetails', message: 'Copy details' }),
                onClick: () => copy(details),
                status,
                fallbackText: details,
              },
            }
          : {})}
      />
      {failure.kind === 'provider' &&
      renderCheckConnection !== undefined &&
      activeProviderId !== undefined &&
      activeProviderName !== undefined ? (
        <div className="mt-3 flex justify-center">
          {renderCheckConnection(activeProviderId, activeProviderName)}
        </div>
      ) : null}
    </div>
  );
}

function DiscoverSettingsSurface({
  settingsFailure,
  onRetrySettings,
}: {
  settingsFailure: DiscoverPageFailure | undefined;
  onRetrySettings: (() => void) | undefined;
}) {
  const { t } = useLingui();
  if (settingsFailure === undefined) return null;
  return (
    <Alert data-testid="discover-settings-error" aria-live="polite">
      <AlertTitle>{settingsFailure.title}</AlertTitle>
      <AlertDescription>
        <p>{settingsFailure.message}</p>
        {onRetrySettings !== undefined ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={onRetrySettings}
          >
            {t({ id: 'sync.retry', message: 'Retry' })}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

function DiscoverHintSurface({
  failure,
  showProviderHint,
  onBrowseProviders,
}: {
  failure: DiscoverPageFailure | undefined;
  showProviderHint: boolean;
  onBrowseProviders: (() => void) | undefined;
}) {
  const { i18n } = useLingui();
  if (failure !== undefined || !showProviderHint) return null;
  return (
    <EmptyState
      type="no-results"
      {...(onBrowseProviders !== undefined
        ? {
            action: {
              label: i18n._(sourcesPlaceAction),
              onClick: onBrowseProviders,
            },
          }
        : {})}
    />
  );
}

function DiscoverBrowserSurface({
  browserRef,
  failure,
  activeProvider,
  isExpandedView,
  expandedSectionState,
  onOpenManga,
  onResultAction,
  libraryMangaIds,
  onSeeAllSection,
  onBackFromSection,
  onLoadMoreSection,
  onLoadMoreRailSection,
  onRetryRailSection,
  onRetrySection,
  onRetryExpandedSection,
  onCopyDetails,
  renderCheckConnection,
  offline,
  largeCoverUrl,
  onStartReading,
  startingMangaId,
  loadedChapters,
  notices,
}: PosterPanelProps & {
  browserRef: Ref<HTMLDivElement>;
  offline: boolean;
  failure: DiscoverPageFailure | undefined;
  activeProvider: DiscoverProviderFeed | undefined;
  isExpandedView: boolean;
  expandedSectionState: DiscoverExpandedSectionState | undefined;
  onOpenManga: (mangaId: MangaId) => void;
  /** Card overflow actions (add to library, open source); omitted leaves them inert. */
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  /** Library membership for result-card badges. */
  libraryMangaIds?: ReadonlySet<MangaId>;
  onSeeAllSection: (providerId: string, sectionId: string) => void;
  onBackFromSection: () => void;
  onLoadMoreSection: (() => void) | undefined;
  onLoadMoreRailSection: ((sectionId: string) => void) | undefined;
  onRetryRailSection: ((sectionId: string) => void) | undefined;
  onRetrySection: ((sectionId: string) => void) | undefined;
  onRetryExpandedSection: (() => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  if (failure !== undefined) return null;
  return (
    <DiscoverProviderBrowser
      largeCoverUrl={largeCoverUrl}
      onStartReading={onStartReading}
      startingMangaId={startingMangaId}
      loadedChapters={loadedChapters}
      notices={notices}
      browserRef={browserRef}
      offline={offline}
      activeProvider={activeProvider}
      isExpandedView={isExpandedView}
      expandedSectionState={expandedSectionState}
      onOpenManga={onOpenManga}
      {...(onResultAction === undefined ? {} : { onResultAction })}
      {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
      onSeeAllSection={onSeeAllSection}
      onBackFromSection={onBackFromSection}
      onLoadMoreSection={onLoadMoreSection}
      onLoadMoreRailSection={onLoadMoreRailSection}
      onRetryRailSection={onRetryRailSection}
      onRetrySection={onRetrySection}
      onRetryExpandedSection={onRetryExpandedSection}
      onCopyDetails={onCopyDetails}
      renderCheckConnection={renderCheckConnection}
    />
  );
}

/** The failure field every section shares, or `undefined` when they differ (or there are none). */
function sharedSectionFailureValue<T>(
  sections: readonly DiscoverSection[],
  pick: (section: DiscoverSection) => T | undefined,
): T | undefined {
  const [first, ...rest] = sections;
  if (first === undefined) return undefined;
  const value = pick(first);
  return rest.every((section) => pick(section) === value) ? value : undefined;
}

/** Whether the Spotlight slot holds anything: a title, or the frame of one that may still come. */
function hasSpotlight(
  provider: DiscoverProviderFeed,
  isExpandedView: boolean,
  offline: boolean,
): boolean {
  if (isExpandedView || failedSectionsOf(provider, isExpandedView, offline).length > 0) {
    return false;
  }
  const section = spotlightSection(provider.sections);
  return (
    section !== undefined &&
    (section.results.length > 0 ||
      section.status === 'loading' ||
      section.error?.transient === true)
  );
}

/** What the poster needs, passed from the page to the Spotlight slot. */
interface PosterProps {
  readonly largeCoverUrl: DiscoverPageProps['largeCoverUrl'] | undefined;
  readonly onStartReading: DiscoverPageProps['onStartReading'] | undefined;
  readonly startingMangaId: MangaId | undefined;
  readonly loadedChapters: DiscoverPageProps['loadedChapters'];
}

interface PosterPanelProps extends PosterProps {
  /** The page's notes, when they belong under the poster. */
  readonly notices: ReactNode;
}

/** The Spotlight slot: a loading frame while its section settles, then the poster. */
function DiscoverSpotlightSlot({
  provider,
  onOpenManga,
  onResultAction,
  libraryMangaIds,
  largeCoverUrl,
  onStartReading,
  startingMangaId,
  loadedChapters,
}: PosterProps & {
  provider: DiscoverProviderFeed;
  onOpenManga: (mangaId: MangaId) => void;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  const section = spotlightSection(provider.sections);
  if (section === undefined) return null;
  if (section.results.length === 0 && section.status === 'loading') {
    return <DiscoverPosterHeroSkeleton />;
  }
  if (section.results.length === 0 && section.error?.transient === true) {
    return (
      <div className={STILL_PLACEHOLDER_CLASSES}>
        <DiscoverPosterHeroSkeleton />
      </div>
    );
  }
  if (section.results.length === 0) return null;
  return (
    <DiscoverPosterHero
      key={`${provider.providerId}:${section.id}`}
      titles={section.results}
      sectionTitle={section.title}
      largeCoverUrl={largeCoverUrl}
      libraryMangaIds={libraryMangaIds}
      startingMangaId={startingMangaId}
      loadedChapters={loadedChapters}
      onOpenManga={onOpenManga}
      onStartReading={onStartReading}
      onResultAction={onResultAction}
    />
  );
}

interface PageSection {
  readonly id: string;
  /** Absent for the genre tiles, which no source lists as a section. */
  readonly section?: DiscoverSection;
}

/** What the page shows, in order: the shaped sections with the genres, then the rails. */
function pageSections(provider: DiscoverProviderFeed): readonly PageSection[] {
  const filled: PageSection[] = provider.sections
    .filter((section) => sectionStatus(section) !== 'empty')
    .map((section) => ({ id: section.id, section }));
  const hasGenres = filled.length > 0 && (provider.genres ?? []).length > 0;
  return sectionOrder(hasGenres ? [...filled, { id: GENRES_ID }] : filled);
}

/** The sections whose failure usually clears on its own, in page order. */
function quietSectionsOf(provider: DiscoverProviderFeed): readonly DiscoverSection[] {
  return sectionOrder(provider.sections).filter(
    (section) => section.status === 'error' && section.error?.transient === true,
  );
}

/** The healthy panel: the Spotlight over the page's sections. */
function DiscoverRailSections({
  provider,
  offline,
  onOpenManga,
  onResultAction,
  libraryMangaIds,
  onSeeAllSection,
  onLoadMoreRailSection,
  onRetryRailSection,
  onRetrySection,
  onCopyDetails,
  renderCheckConnection,
  largeCoverUrl,
  onStartReading,
  startingMangaId,
  loadedChapters,
  notices,
}: PosterPanelProps & {
  provider: DiscoverProviderFeed;
  offline: boolean;
  onOpenManga: (mangaId: MangaId) => void;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
  onSeeAllSection: (providerId: string, sectionId: string) => void;
  onLoadMoreRailSection: ((sectionId: string) => void) | undefined;
  onRetryRailSection: ((sectionId: string) => void) | undefined;
  onRetrySection: ((sectionId: string) => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const { t } = useLingui();
  const providerName = provider.providerName;
  const genres = provider.genres ?? [];
  const sections = pageSections(provider);
  const hasLoadingSection = provider.sections.some((section) => section.status === 'loading');
  const quietSections = quietSectionsOf(provider);
  const spotlightLeads = hasSpotlight(provider, false, offline);
  // Shown once every section has settled, pinned to a single top-of-Discover anchor so partial
  // recovery never moves the note or its Retry button between section slots.
  const firstQuiet = hasLoadingSection || offline ? undefined : quietSections[0];
  const quietNote =
    firstQuiet?.error === undefined ? null : (
      <QuietFailureNote
        message={firstQuiet.error.message}
        placement={spotlightLeads ? 'banner' : 'inline'}
        onRetry={
          onRetrySection === undefined
            ? undefined
            : () => {
                for (const quiet of quietSections) onRetrySection(quiet.id);
              }
        }
      />
    );
  return (
    <div className="relative flex flex-col">
      {hasLoadingSection && !offline ? (
        <output className="sr-only" data-testid="discover-loading-status">
          {t({
            id: 'discover.loadingStatus',
            comment: 'Polite status while Discover loads, followed by the provider name.',
            message: `Loading Discover from ${providerName}`,
          })}
        </output>
      ) : null}
      {quietNote}
      <div className={cn(SPOTLIGHT_SLOT, 'discover-spotlight-slot')}>
        <DiscoverSpotlightSlot
          provider={provider}
          largeCoverUrl={largeCoverUrl}
          onStartReading={onStartReading}
          startingMangaId={startingMangaId}
          loadedChapters={loadedChapters}
          onOpenManga={onOpenManga}
          {...(onResultAction === undefined ? {} : { onResultAction })}
          {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
        />
      </div>
      <DiscoverNotices>{notices}</DiscoverNotices>
      {/* A section with nothing to show has no heading either; an empty source says so once. */}
      {provider.sections.length > 0 && sections.length === 0 && !offline ? (
        <p className="type-body text-muted-foreground" data-testid="discover-empty">
          {t({ id: 'discover.empty', message: 'Nothing here yet.' })}
        </p>
      ) : null}
      {sections.map(({ id, section }) =>
        section === undefined ? (
          <DiscoverGenres
            key={id}
            genres={genres}
            onOpenGenre={(genreId) => onSeeAllSection(provider.providerId, genreId)}
          />
        ) : (
          <DiscoverSectionPreview
            key={section.id}
            section={section}
            providerId={provider.providerId}
            providerName={provider.providerName}
            onOpenManga={onOpenManga}
            {...(onResultAction === undefined ? {} : { onResultAction })}
            {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
            onSeeAll={() => onSeeAllSection(provider.providerId, section.id)}
            onRetry={onRetrySection === undefined ? undefined : () => onRetrySection(section.id)}
            onLoadMore={
              onLoadMoreRailSection === undefined
                ? undefined
                : () => onLoadMoreRailSection(section.id)
            }
            onRetryNextPage={
              onRetryRailSection === undefined ? undefined : () => onRetryRailSection(section.id)
            }
            onCopyDetails={onCopyDetails}
            renderCheckConnection={renderCheckConnection}
          />
        ),
      )}
    </div>
  );
}

/**
 * The floating source switcher (DESIGN.md §7.4.2). It is the page's last block and sticks to the
 * bottom of the page column, so it floats over the titles and never covers the last row.
 */
function DiscoverSourceDock({
  providers,
  activeProviderId,
  homeProviderId,
  onSelectProvider,
  onSetHomeProvider,
  onBrowseProviders,
}: {
  readonly providers: readonly DiscoverProviderFeed[];
  readonly activeProviderId: string;
  readonly homeProviderId: string | null | undefined;
  readonly onSelectProvider: (providerId: string) => void;
  readonly onSetHomeProvider: ((providerId: string) => void) | undefined;
  readonly onBrowseProviders: (() => void) | undefined;
}) {
  const { t } = useLingui();
  return (
    <div
      data-discover-source=""
      className="pointer-events-none sticky bottom-0 z-20 mt-auto flex justify-center pt-2 pb-7 tablet:pb-6"
    >
      <DockPicker
        className="pointer-events-auto"
        value={activeProviderId}
        options={providers.map((provider) => ({
          value: provider.providerId,
          label: provider.providerName,
        }))}
        onValueChange={onSelectProvider}
        defaultOption={
          providers.length >= 2 && onSetHomeProvider !== undefined
            ? {
                value: homeProviderId ?? null,
                onSelect: onSetHomeProvider,
                label: (option, isDefault) =>
                  isDefault
                    ? t({
                        id: 'discover.homeSource.isHome',
                        comment: 'Accessible name of the filled house icon on the home source row.',
                        message: `${option.label} is your home shop`,
                      })
                    : t({
                        id: 'discover.homeSource.setHome',
                        comment: 'Accessible name of the outline house icon on another source row.',
                        message: `Set ${option.label} as home shop`,
                      }),
              }
            : undefined
        }
        labels={{
          name: t({
            id: 'discover.source',
            comment: 'Names the floating button that switches the source Discover shows.',
            message: 'Shop',
          }),
          search: t({ id: 'discover.searchSource', message: 'Search shops…' }),
          empty: t({ id: 'discover.noSource', message: 'No shop matches' }),
        }}
        action={
          onBrowseProviders === undefined
            ? undefined
            : {
                label: t({
                  id: 'discover.moreSources',
                  comment: 'Last row of the source list: opens the store of sources.',
                  message: 'More in the store',
                }),
                onSelect: onBrowseProviders,
              }
        }
      />
    </div>
  );
}

/** Every section failed (O3): the shared cause and a Retry that retries each failed section. */
function DiscoverAllSectionsFailurePanel({
  provider,
  failedSections,
  onRetrySection,
  onCopyDetails,
  renderCheckConnection,
}: {
  provider: DiscoverProviderFeed;
  failedSections: readonly DiscoverSection[];
  onRetrySection: ((sectionId: string) => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const retryAll =
    onRetrySection === undefined
      ? undefined
      : () => {
          for (const section of failedSections) onRetrySection(section.id);
        };
  const { t } = useLingui();
  return (
    <DiscoverAllSectionsFailure
      provider={provider}
      message={
        sharedSectionFailureValue(failedSections, (section) => section.error?.message) ??
        t({
          id: 'discover.allSectionsFailed',
          message: 'Every section from this shop failed to load. Try again.',
        })
      }
      details={sharedSectionFailureValue(failedSections, (section) => section.error?.details)}
      networkCause={sharedSectionFailureValue(
        failedSections,
        (section) => section.error?.networkCause,
      )}
      onRetry={retryAll}
      onCopyDetails={onCopyDetails}
      renderCheckConnection={renderCheckConnection}
    />
  );
}

/**
 * The sections when every one of them failed (O3); empty otherwise. A transient failure keeps
 * its placeholder instead, unless the page is offline and its own note already speaks.
 */
function failedSectionsOf(
  provider: DiscoverProviderFeed,
  isExpandedView: boolean,
  offline: boolean,
): readonly DiscoverSection[] {
  return !isExpandedView &&
    provider.sections.length > 0 &&
    provider.sections.every(
      (section) => section.status === 'error' && (offline || section.error?.transient !== true),
    )
    ? provider.sections
    : [];
}

/** The panel under the tabs: the expanded section, the all-fail page error, or the rails. */
// react-doctor-disable-next-line react-doctor/no-high-complexity-react-function -- ruling: discover-provider-panel: presentational choice among expanded, offline, all-failed and grid states with optional handler props.
function DiscoverProviderPanel({
  provider,
  isExpandedView,
  expandedSectionState,
  failedSections,
  onOpenManga,
  onResultAction,
  libraryMangaIds,
  onSeeAllSection,
  onBackFromSection,
  onLoadMoreSection,
  onLoadMoreRailSection,
  onRetryRailSection,
  onRetrySection,
  onRetryExpandedSection,
  onCopyDetails,
  renderCheckConnection,
  offline,
  largeCoverUrl,
  onStartReading,
  startingMangaId,
  loadedChapters,
  notices,
}: PosterPanelProps & {
  offline: boolean;
  provider: DiscoverProviderFeed;
  isExpandedView: boolean;
  expandedSectionState: DiscoverExpandedSectionState | undefined;
  failedSections: readonly DiscoverSection[];
  onOpenManga: (mangaId: MangaId) => void;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
  onSeeAllSection: (providerId: string, sectionId: string) => void;
  onBackFromSection: () => void;
  onLoadMoreSection: (() => void) | undefined;
  onLoadMoreRailSection: ((sectionId: string) => void) | undefined;
  onRetryRailSection: ((sectionId: string) => void) | undefined;
  onRetrySection: ((sectionId: string) => void) | undefined;
  onRetryExpandedSection: (() => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  if (isExpandedView && expandedSectionState !== undefined) {
    return (
      <DiscoverExpandedSectionView
        state={expandedSectionState}
        providerId={provider.providerId}
        providerName={provider.providerName}
        onOpenManga={onOpenManga}
        {...(onResultAction === undefined ? {} : { onResultAction })}
        {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
        onBackFromSection={onBackFromSection}
        onRetry={() => onRetryExpandedSection?.()}
        {...(onLoadMoreSection !== undefined ? { onLoadMoreSection } : {})}
        {...(onCopyDetails !== undefined ? { onCopyDetails } : {})}
        {...(renderCheckConnection !== undefined ? { renderCheckConnection } : {})}
      />
    );
  }
  if (failedSections.length > 0) {
    // Offline, every section failing is not an error: the page-level offline note already says so.
    if (offline) return null;
    return (
      <DiscoverAllSectionsFailurePanel
        provider={provider}
        failedSections={failedSections}
        onRetrySection={onRetrySection}
        onCopyDetails={onCopyDetails}
        renderCheckConnection={renderCheckConnection}
      />
    );
  }
  return (
    <DiscoverRailSections
      largeCoverUrl={largeCoverUrl}
      onStartReading={onStartReading}
      startingMangaId={startingMangaId}
      loadedChapters={loadedChapters}
      notices={notices}
      provider={provider}
      offline={offline}
      onOpenManga={onOpenManga}
      {...(onResultAction === undefined ? {} : { onResultAction })}
      {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
      onSeeAllSection={onSeeAllSection}
      onLoadMoreRailSection={onLoadMoreRailSection}
      onRetryRailSection={onRetryRailSection}
      onRetrySection={onRetrySection}
      onCopyDetails={onCopyDetails}
      renderCheckConnection={renderCheckConnection}
    />
  );
}

/**
 * The panel of the source the page shows. A provider-less install has
 * nothing to browse, so the whole region steps aside; a failed section keeps
 * its row and the rest of the page instead.
 */
function DiscoverProviderBrowser({
  browserRef,
  activeProvider,
  isExpandedView,
  expandedSectionState,
  onOpenManga,
  onResultAction,
  libraryMangaIds,
  onSeeAllSection,
  onBackFromSection,
  onLoadMoreSection,
  onLoadMoreRailSection,
  onRetryRailSection,
  onRetrySection,
  onRetryExpandedSection,
  onCopyDetails,
  renderCheckConnection,
  offline,
  largeCoverUrl,
  onStartReading,
  startingMangaId,
  loadedChapters,
  notices,
}: PosterPanelProps & {
  browserRef: Ref<HTMLDivElement>;
  /** Offline with every section failed: the page-level offline note speaks, not an error. */
  offline: boolean;
  activeProvider: DiscoverProviderFeed | undefined;
  isExpandedView: boolean;
  expandedSectionState: DiscoverExpandedSectionState | undefined;
  onOpenManga: (mangaId: MangaId) => void;
  /** Card overflow actions (add to library, open source); omitted leaves them inert. */
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  /** Library membership for result-card badges. */
  libraryMangaIds?: ReadonlySet<MangaId>;
  onSeeAllSection: (providerId: string, sectionId: string) => void;
  onBackFromSection: () => void;
  onLoadMoreSection: (() => void) | undefined;
  onLoadMoreRailSection: ((sectionId: string) => void) | undefined;
  onRetryRailSection: ((sectionId: string) => void) | undefined;
  onRetrySection: ((sectionId: string) => void) | undefined;
  onRetryExpandedSection: (() => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  if (activeProvider === undefined) return null;
  return (
    <div ref={browserRef} className={SECTION_STACK}>
      <DiscoverProviderPanel
        largeCoverUrl={largeCoverUrl}
        onStartReading={onStartReading}
        startingMangaId={startingMangaId}
        loadedChapters={loadedChapters}
        notices={notices}
        provider={activeProvider}
        isExpandedView={isExpandedView}
        expandedSectionState={expandedSectionState}
        failedSections={failedSectionsOf(activeProvider, isExpandedView, offline)}
        offline={offline}
        onOpenManga={onOpenManga}
        {...(onResultAction === undefined ? {} : { onResultAction })}
        {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
        onSeeAllSection={onSeeAllSection}
        onBackFromSection={onBackFromSection}
        onLoadMoreSection={onLoadMoreSection}
        onLoadMoreRailSection={onLoadMoreRailSection}
        onRetryRailSection={onRetryRailSection}
        onRetrySection={onRetrySection}
        onRetryExpandedSection={onRetryExpandedSection}
        onCopyDetails={onCopyDetails}
        renderCheckConnection={renderCheckConnection}
      />
    </div>
  );
}
