import { useRef, type ComponentProps, type ReactNode, type Ref } from 'react';
import { useLingui } from '@lingui/react/macro';
import { AlertTriangle, CloudOff } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardTitle,
  Badge,
  ListRow,
  LoadingState,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  PageContainer,
  PageHeader,
  Rail,
  RailItem,
  SectionHeader,
  SectionHeaderSkeleton,
  Skeleton,
  cn,
  Tabs,
  TabsContent,
  TabsTrigger,
  useRailController,
} from '@app/design-system';
import { RailControls, TabsList } from '@/components/LocalizedChrome';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { useSkeletonReveal } from '@app/design-system/motion';
import { MangaCardSkeleton } from '@/components/manga/manga-card.js';
import { useLibraryMembership } from '@/stores/useLibraryMembershipStore.js';
import { ResultCard } from './ResultCard.js';
import { useCopyDetails } from '@/lib/copy-details.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { CachedCoverImage } from '@/components/manga/CachedCoverImage.js';
import { getMangaCoverUrl } from '@app/shared';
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
  POSTER_HERO_QUERY,
} from '../discover-sizes.js';
import { useInfiniteScrollSentinel } from '../hooks/use-infinite-scroll-sentinel.js';
import type { ProviderSessionFailure } from '../session-state.js';
import { SignInPrompt } from './SignInPrompt.js';
import { VirtualSearchGrid } from './VirtualSearchGrid.js';
import { DiscoverPosterHero, DiscoverPosterHeroSkeleton } from './DiscoverPosterHero.js';
import {
  DiscoverGenres,
  DiscoverPhoneHeading,
  DiscoverPhoneHeadingSkeleton,
  DiscoverPhoneSection,
  DiscoverPhoneSectionSkeleton,
  type DiscoverGenre,
} from './DiscoverPhoneSections.js';
import {
  DEFAULT_PHONE_SECTION_IDS,
  DEFAULT_WIDE_SECTION_IDS,
  discoverShape,
  GENRES_ID,
  phoneOrder,
  phoneSpace,
} from './discover-shapes.js';
import { useMinWidth } from '@/features/library/hooks/use-min-width.js';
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
  /** Genres the source can list; the phone shows them as tiles. */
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
  onOpenManga: (mangaId: MangaId) => void;
  onOpenChapter?: (chapterId: ChapterId) => void;
  /** Card overflow actions (add to library, open source); omitted leaves them inert. */
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  /** A sharper cover for the phone's poster, when the title's source offers one. */
  largeCoverUrl?: (manga: MangaIdentity) => string | undefined;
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

/** The calm note over a placeholder. It is overlaid, so the slot keeps its exact size. */
function QuietFailureNote({
  message,
  onRetry,
}: {
  message: string;
  onRetry: (() => void) | undefined;
}) {
  const { t } = useLingui();
  return (
    <output className="absolute inset-x-0 top-16 flex justify-center px-4">
      <ListRow
        tone="card"
        padding="row"
        data-testid="discover-quiet-note"
        className="flex max-w-full items-center gap-3"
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
  phone,
  section,
  controller,
  onSeeAll,
}: {
  readonly phone: boolean;
  readonly section: DiscoverSection;
  readonly controller: ReturnType<typeof useRailController>;
  readonly onSeeAll: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const shape = phone ? discoverShape(section.id) : 'rail';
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
      <DiscoverPhoneHeading
        sectionId={section.id}
        onSeeAll={onSeeAll}
        // The text, not the button's padding, lines up with the rows under it.
        action={shape === 'news' ? <div className="-me-2 flex shrink-0">{seeAll}</div> : null}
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
  phone,
  section,
  providerId,
  providerName,
  onOpenManga,
  onSeeAll,
  onRetry,
  quietNote,
  onLoadMore,
  onRetryNextPage,
  onCopyDetails,
  renderCheckConnection,
  onResultAction,
  libraryMangaIds,
}: {
  phone: boolean;
  section: DiscoverSection;
  providerId: string;
  providerName: string;
  onOpenManga: (mangaId: MangaId) => void;
  onSeeAll: () => void;
  onRetry: (() => void) | undefined;
  /** The page's one calm note, on the first section whose transient failure outlived its retries. */
  quietNote: ReactNode;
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
      className={cn('flex flex-col', phone ? phoneSpace(section.id) : 'gap-3')}
    >
      <DiscoverSectionHeading
        phone={phone}
        section={section}
        controller={railController}
        onSeeAll={status === 'ok' ? onSeeAll : undefined}
      />

      {status === 'loading' ? (
        <div aria-busy="true">
          <DiscoverSectionSkeleton sectionId={section.id} phone={phone} />
        </div>
      ) : null}

      {status === 'error' && section.error?.transient === true ? (
        <div className={`relative ${STILL_PLACEHOLDER_CLASSES}`}>
          <DiscoverSectionSkeleton sectionId={section.id} phone={phone} />
          {quietNote}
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
          <AlertTriangle aria-hidden className="size-4 shrink-0 text-warning" />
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
          phone={phone}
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

/** The loaded titles: the section's own shape on a phone, a paged rail everywhere else. */
function DiscoverSectionTitles({
  phone,
  ...rail
}: ComponentProps<typeof DiscoverSectionRail> & { readonly phone: boolean }) {
  const { section } = rail;
  if (!phone || discoverShape(section.id) === 'rail') return <DiscoverSectionRail {...rail} />;
  return (
    <div data-testid={`discover-section-${section.id}`} data-discover-section-rail="">
      <DiscoverPhoneSection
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
function DiscoverSectionSkeleton({
  sectionId,
  phone,
}: {
  readonly sectionId: string;
  readonly phone: boolean;
}) {
  return (
    <div data-testid="discover-grid-skeleton" aria-hidden="true">
      {phone && discoverShape(sectionId) !== 'rail' ? (
        <DiscoverPhoneSectionSkeleton sectionId={sectionId} />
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

function DiscoverSpotlight({
  manga,
  sectionTitle,
  onOpenManga,
  onResultAction,
  inLibrary: saved,
}: {
  manga: MangaIdentity;
  sectionTitle: string;
  onOpenManga: (mangaId: MangaId) => void;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  inLibrary: boolean;
}) {
  const { t } = useLingui();
  const inLibrary = useLibraryMembership(manga.id, saved);
  const coverUrl = getMangaCoverUrl(manga);
  const synopsis = manga.description?.trim();
  return (
    <Card data-testid="discover-spotlight" className="relative overflow-hidden">
      {/* Proposal §3.5: the hero texture sits in the card's top band only, never under text
          (the cover and copy start below it: pt-4 plus mt-3 clears the 28px band). */}
      <div aria-hidden="true" className="texture-hero absolute inset-x-0 top-0 h-7" />
      <CardContent className="relative flex min-h-56 items-start gap-3 pt-4">
        <div className="mt-3 aspect-2/3 w-30 shrink-0 overflow-hidden rounded-control bg-muted">
          {coverUrl !== undefined ? (
            <CachedCoverImage
              providerId={
                manga.providerMappings.find(
                  (mapping) => mapping.id === manga.defaultProviderMappingId,
                )?.providerId ??
                manga.providerMappings[0]?.providerId ??
                'unknown'
              }
              mangaId={manga.id}
              remoteUrl={coverUrl}
              alt={manga.canonicalTitle}
              className="size-full object-cover"
            />
          ) : (
            <div className="texture-cover size-full" aria-hidden="true" />
          )}
        </div>
        <div className="mt-3 flex min-w-0 flex-1 flex-col gap-2 self-stretch">
          <span className="type-meta text-muted-foreground">
            {t({
              id: 'discover.spotlight',
              comment: 'Spotlight label followed by the section it draws from.',
              message: `Spotlight · ${sectionTitle}`,
            })}
          </span>
          <CardTitle level={2} className="break-words" title={manga.canonicalTitle}>
            {/* The padding keeps a display face's descenders inside the clamp; the margin takes it
                back, so the card stays as tall as its skeleton. */}
            <span className="-mb-1 line-clamp-3 pb-1">{manga.canonicalTitle}</span>
          </CardTitle>
          {synopsis === undefined || synopsis === '' ? null : (
            <p className="line-clamp-3 type-body text-muted-foreground">{synopsis}</p>
          )}
          {manga.tags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {manga.tags.slice(0, 3).map((tag) => (
                <Badge key={tag.label} as="span" variant="secondary" size="meta">
                  {tag.label}
                </Badge>
              ))}
            </div>
          ) : null}
          <div className="mt-auto flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" onClick={() => onOpenManga(manga.id)}>
              {t({ id: 'discover.open', message: 'Open' })}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={inLibrary}
              onClick={() => onResultAction?.(manga, 'add-to-library')}
            >
              {inLibrary
                ? t({ id: 'discover.inLibrary', message: 'In library' })
                : t({ id: 'discover.addToLibrary', message: 'Add to library' })}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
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
      message: 'Every section from this provider failed to load. Try again.',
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
  const { t } = useLingui();
  const hasInitialFailure =
    state.error !== undefined && state.error.transient !== true && state.results.length === 0;

  return (
    <div className="flex flex-col gap-4" data-testid="discover-expanded-section">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="ghost" size="sm" onClick={onBackFromSection}>
          {t({ id: 'discover.backToDiscover', message: 'Back to discover' })}
        </Button>
        <h2 className="type-heading min-w-0 break-words text-foreground">{state.title}</h2>
      </div>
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

  return (
    <>
      <VirtualSearchGrid
        results={state.results}
        onOpenManga={onOpenManga}
        density="rail"
        lateNumbers={state.lateNumbers === true}
        roving
        gridProps={{
          role: 'grid',
          'aria-label': t({
            id: 'discover.sectionGrid',
            comment: 'Accessible name of one section title grid.',
            message: `${sectionTitle} titles`,
          }),
        }}
        {...(onResultAction === undefined ? {} : { onResultAction })}
        {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
      />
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
      <AlertTriangle aria-hidden className="size-4 shrink-0 text-warning" />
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

/**
 * The Spotlight's loading frame: same card, cover and text rhythm it will replace, or on a phone
 * the poster's. Both are in the DOM and CSS picks one, so the first paint needs no screen read.
 */
function DiscoverSpotlightSkeleton({ poster = true }: { readonly poster?: boolean }) {
  return (
    <div aria-hidden="true" data-testid="discover-spotlight-skeleton">
      {poster ? <DiscoverPosterHeroSkeleton /> : null}
      <DiscoverSpotlightCardSkeleton hiddenOnPhones={poster} />
    </div>
  );
}

function DiscoverSpotlightCardSkeleton({ hiddenOnPhones }: { readonly hiddenOnPhones: boolean }) {
  return (
    <Card className={cn('relative overflow-hidden', hiddenOnPhones && 'max-tablet:hidden')}>
      <div className="texture-hero absolute inset-x-0 top-0 h-7" />
      <CardContent className="relative flex min-h-56 items-start gap-3 pt-4">
        <Skeleton className="mt-3 aspect-2/3 w-30 shrink-0" />
        <div className="mt-3 flex min-w-0 flex-1 flex-col gap-2 self-stretch">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="mt-auto h-9 w-40" />
        </div>
      </CardContent>
    </Card>
  );
}

/** 24px between sections, 12px inside one; on a phone each section sets the room after it. */
const SECTION_STACK = 'flex flex-col gap-6 max-tablet:gap-0';
const SPOTLIGHT_SLOT = 'max-tablet:pb-4 empty:hidden';

/** The page's notes under the poster; nothing, not even a gap, when there are none. */
function DiscoverNotices({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-col gap-4 pb-9 empty:hidden">{children}</div>;
}

/**
 * The provider tab strip, the Spotlight card and rail-shaped sections: each skeleton holds the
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
  /** A phone's page opens with the poster; a "See all" page does not. */
  readonly poster: boolean;
  readonly notices: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div
      className={cn('flex flex-col gap-4', poster && 'max-tablet:gap-2')}
      aria-busy="true"
      data-discover-loading
    >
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
      <Skeleton className="h-11 w-48 max-w-full" />
      <div className={SECTION_STACK}>
        <div className={SPOTLIGHT_SLOT}>
          <DiscoverSpotlightSkeleton poster={poster} />
        </div>
        <DiscoverNotices>{notices}</DiscoverNotices>
        {/* Both orders are in the DOM and CSS picks one, so the first paint needs no screen read. */}
        <div className="flex flex-col tablet:hidden" aria-hidden="true">
          {DEFAULT_PHONE_SECTION_IDS.map((sectionId) => (
            <div key={sectionId} className={cn('flex flex-col', phoneSpace(sectionId))}>
              {discoverShape(sectionId) === 'rail' ? (
                <SectionHeaderSkeleton action />
              ) : (
                <DiscoverPhoneHeadingSkeleton sectionId={sectionId} />
              )}
              <DiscoverSectionSkeleton sectionId={sectionId} phone />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-6 max-tablet:hidden" aria-hidden="true">
          {DEFAULT_WIDE_SECTION_IDS.map((sectionId) => (
            <div key={sectionId} className="flex flex-col gap-3">
              <SectionHeaderSkeleton action />
              <DiscoverSectionSkeleton sectionId={sectionId} phone={false} />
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
  onOpenManga,
  onOpenChapter,
  onResultAction,
  largeCoverUrl,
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
    expandedSection.providerId === activeProviderId;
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

  // On a phone the poster is the top of the page, behind the title and the tabs (DESIGN.md
  // §7.4.1), so the page's notes go under it instead of pushing it down.
  const phone = useMinWidth(POSTER_HERO_QUERY);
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
  const noticesUnderPoster = phone && posterLeads;

  return (
    <LibraryEntriesProvider entries={libraryEntries}>
      <PageContainer>
        <div className="flex items-start gap-6">
          <section
            aria-label={t({ id: 'discover.title', message: 'Discover' })}
            className="flex min-w-0 flex-1 flex-col gap-4"
          >
            <PageHeader
              overArt={posterLeads}
              title={t({ id: 'discover.title', message: 'Discover' })}
              description={t({
                id: 'discover.description',
                message: 'Browse trending, popular, latest and more from your enabled providers.',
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
            {sessionGated ? (
              <SignInPrompt reason={sessionPrompt} onSignIn={onSignIn} />
            ) : sessionPending ? (
              <DiscoverLoading
                providerName={activeProvider?.providerName}
                offline={offline}
                poster={loadingPoster}
                notices={null}
              />
            ) : (
              <>
                <DiscoverLoadingSurface
                  isLoading={isLoading}
                  isExpandedView={isExpandedView}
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
                  providers={providers}
                  activeProvider={activeProvider}
                  isExpandedView={isExpandedView}
                  expandedSectionState={expandedSectionState}
                  onSelectProvider={onSelectProvider}
                  onOpenManga={onOpenManga}
                  {...(onResultAction === undefined ? {} : { onResultAction })}
                  phone={phone}
                  notices={noticesUnderPoster && !isLoading ? notices : null}
                  largeCoverUrl={largeCoverUrl}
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
    </LibraryEntriesProvider>
  );
}

function DiscoverLoadingSurface({
  isLoading,
  isExpandedView,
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
  failure: DiscoverPageFailure | undefined;
  providerName: string | undefined;
  offline: boolean;
}) {
  if (!isLoading || isExpandedView || failure !== undefined) return null;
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
  const { t } = useLingui();
  if (failure !== undefined || !showProviderHint) return null;
  return (
    <EmptyState
      type="no-results"
      {...(onBrowseProviders !== undefined
        ? {
            action: {
              label: t({ id: 'discover.browseProviders', message: 'Browse providers' }),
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
  providers,
  activeProvider,
  isExpandedView,
  expandedSectionState,
  onSelectProvider,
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
  phone,
  largeCoverUrl,
  notices,
}: PosterPanelProps & {
  browserRef: Ref<HTMLDivElement>;
  offline: boolean;
  failure: DiscoverPageFailure | undefined;
  providers: readonly DiscoverProviderFeed[];
  activeProvider: DiscoverProviderFeed | undefined;
  isExpandedView: boolean;
  expandedSectionState: DiscoverExpandedSectionState | undefined;
  onSelectProvider: (providerId: string) => void;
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
      phone={phone}
      largeCoverUrl={largeCoverUrl}
      notices={notices}
      browserRef={browserRef}
      offline={offline}
      providers={providers}
      activeProvider={activeProvider}
      isExpandedView={isExpandedView}
      expandedSectionState={expandedSectionState}
      onSelectProvider={onSelectProvider}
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

/**
 * The section the Spotlight draws from: Trending, or for a source without one the first section
 * in page order that is loading or has titles. Waiting for an earlier section that is still
 * loading keeps the Spotlight from changing title once shown; `undefined` when every section
 * settled without titles, so the skeleton always ends.
 */
function spotlightSection(sections: readonly DiscoverSection[]): DiscoverSection | undefined {
  return (
    sections.find((section) => section.id === 'trending') ??
    sections.find((section) => section.status === 'loading' || section.results.length > 0)
  );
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

/** What only the phone's poster needs, passed from the page to the Spotlight slot. */
interface PosterProps {
  readonly phone: boolean;
  readonly largeCoverUrl: DiscoverPageProps['largeCoverUrl'] | undefined;
}

interface PosterPanelProps extends PosterProps {
  /** The page's notes, when they belong under the poster. */
  readonly notices: ReactNode;
}

/** The Spotlight slot: a loading frame while its section settles, then the real Spotlight. */
function DiscoverSpotlightSlot({
  provider,
  onOpenManga,
  onResultAction,
  libraryMangaIds,
  phone,
  largeCoverUrl,
  quietNote,
}: PosterProps & {
  /** The calm note, when the empty poster frame carries it. */
  quietNote: ReactNode;
  provider: DiscoverProviderFeed;
  onOpenManga: (mangaId: MangaId) => void;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  const section = spotlightSection(provider.sections);
  const spotlightManga = section?.results[0];
  if (section === undefined) return null;
  if (spotlightManga === undefined && section.status === 'loading') {
    return <DiscoverSpotlightSkeleton />;
  }
  if (spotlightManga === undefined && section.error?.transient === true) {
    return (
      <div className={cn('relative', STILL_PLACEHOLDER_CLASSES)}>
        <DiscoverSpotlightSkeleton />
        {quietNote}
      </div>
    );
  }
  if (spotlightManga === undefined) return null;
  if (phone) {
    return (
      <DiscoverPosterHero
        key={`${provider.providerId}:${section.id}`}
        titles={section.results}
        sectionTitle={section.title}
        largeCoverUrl={largeCoverUrl}
        libraryMangaIds={libraryMangaIds}
        onOpenManga={onOpenManga}
        onResultAction={onResultAction}
      />
    );
  }
  return (
    <DiscoverSpotlight
      manga={spotlightManga}
      sectionTitle={section.title}
      onOpenManga={onOpenManga}
      {...(onResultAction === undefined ? {} : { onResultAction })}
      inLibrary={libraryMangaIds?.has(spotlightManga.id) ?? false}
    />
  );
}

interface PageSection {
  readonly id: string;
  /** Absent for the genre tiles, which no source lists as a section. */
  readonly section?: DiscoverSection;
}

/** What the page shows, in order: a phone leads with its shaped sections and adds the genres. */
function pageSections(provider: DiscoverProviderFeed, phone: boolean): readonly PageSection[] {
  const filled: PageSection[] = provider.sections
    .filter((section) => sectionStatus(section) !== 'empty')
    .map((section) => ({ id: section.id, section }));
  if (!phone) return filled;
  const hasGenres = filled.length > 0 && (provider.genres ?? []).length > 0;
  return phoneOrder(hasGenres ? [...filled, { id: GENRES_ID }] : filled);
}

/** The sections whose failure usually clears on its own, in page order. */
function quietSectionsOf(
  provider: DiscoverProviderFeed,
  phone: boolean,
): readonly DiscoverSection[] {
  const ordered = phone ? phoneOrder(provider.sections) : provider.sections;
  return ordered.filter(
    (section) => section.status === 'error' && section.error?.transient === true,
  );
}

/** The healthy panel: the Spotlight over one rail per section. */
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
  phone,
  largeCoverUrl,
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
  const sections = pageSections(provider, phone);
  const hasLoadingSection = provider.sections.some((section) => section.status === 'loading');
  const quietSections = quietSectionsOf(provider, phone);
  // Placed once every section has settled, so the note never jumps from one slot to another.
  const firstQuiet = hasLoadingSection || offline ? undefined : quietSections[0];
  const quietNote =
    firstQuiet?.error === undefined ? null : (
      <QuietFailureNote
        message={firstQuiet.error.message}
        onRetry={
          onRetrySection === undefined
            ? undefined
            : () => {
                for (const quiet of quietSections) onRetrySection(quiet.id);
              }
        }
      />
    );
  // A phone's empty poster fills the first screen: the note goes over it, not under the fold.
  const noteOnPoster = phone && spotlightSection(provider.sections)?.results.length === 0;
  return (
    <>
      {hasLoadingSection && !offline ? (
        <output className="sr-only" data-testid="discover-loading-status">
          {t({
            id: 'discover.loadingStatus',
            comment: 'Polite status while Discover loads, followed by the provider name.',
            message: `Loading Discover from ${providerName}`,
          })}
        </output>
      ) : null}
      <div className={SPOTLIGHT_SLOT}>
        <DiscoverSpotlightSlot
          provider={provider}
          phone={phone}
          largeCoverUrl={largeCoverUrl}
          quietNote={noteOnPoster ? quietNote : null}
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
            phone={phone}
            section={section}
            providerId={provider.providerId}
            providerName={provider.providerName}
            onOpenManga={onOpenManga}
            {...(onResultAction === undefined ? {} : { onResultAction })}
            {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
            onSeeAll={() => onSeeAllSection(provider.providerId, section.id)}
            onRetry={onRetrySection === undefined ? undefined : () => onRetrySection(section.id)}
            quietNote={section === firstQuiet && !noteOnPoster ? quietNote : null}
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
    </>
  );
}

/** The ScrollTabs provider strip: one line that scrolls, with the "N more" Menu overflow. */
function DiscoverProviderTabs({
  providers,
  onSelectProvider,
}: {
  providers: readonly DiscoverProviderFeed[];
  onSelectProvider: (providerId: string) => void;
}) {
  const { t } = useLingui();
  return (
    <TabsList
      aria-label={t({ id: 'discover.providers', message: 'Discover providers' })}
      overflow="scroll"
      className="h-11"
      renderOverflow={({ buttonProps }) => (
        <Menu>
          <MenuTrigger {...buttonProps} />
          <MenuContent
            align="end"
            aria-label={t({ id: 'discover.allProviders', message: 'All providers' })}
          >
            {providers.map((provider) => (
              <MenuItem
                key={provider.providerId}
                value={provider.providerId}
                onSelect={() => onSelectProvider(provider.providerId)}
              >
                {provider.providerName}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      )}
    >
      {providers.map((provider) => (
        <TabsTrigger
          key={provider.providerId}
          value={provider.providerId}
          className="pointer-coarse:min-h-11"
        >
          {provider.providerName}
        </TabsTrigger>
      ))}
    </TabsList>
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
          message: 'Every section from this provider failed to load. Try again.',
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
  phone,
  largeCoverUrl,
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
      phone={phone}
      largeCoverUrl={largeCoverUrl}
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
 * The provider tabs and the panel they select. A provider-less install has
 * nothing to browse, so the whole region steps aside; a failed section keeps
 * its row and the rest of the page instead.
 */
function DiscoverProviderBrowser({
  browserRef,
  providers,
  activeProvider,
  isExpandedView,
  expandedSectionState,
  onSelectProvider,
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
  phone,
  largeCoverUrl,
  notices,
}: PosterPanelProps & {
  browserRef: Ref<HTMLDivElement>;
  /** Offline with every section failed: the page-level offline note speaks, not an error. */
  offline: boolean;
  providers: readonly DiscoverProviderFeed[];
  activeProvider: DiscoverProviderFeed | undefined;
  isExpandedView: boolean;
  expandedSectionState: DiscoverExpandedSectionState | undefined;
  onSelectProvider: (providerId: string) => void;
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
  if (providers.length === 0 || activeProvider === undefined) return null;
  const posterLeads = hasSpotlight(activeProvider, isExpandedView, offline);
  return (
    <div ref={browserRef} className="flex flex-col gap-4">
      <Tabs value={activeProvider.providerId} onValueChange={onSelectProvider}>
        {/* Over the phone's poster the strip hugs its tabs, on a solid plate of the page. */}
        <div
          className={cn(
            posterLeads &&
              'max-tablet:relative max-tablet:z-10 max-tablet:w-fit max-tablet:max-w-full max-tablet:rounded-control max-tablet:bg-background',
          )}
        >
          <DiscoverProviderTabs providers={providers} onSelectProvider={onSelectProvider} />
        </div>

        <TabsContent value={activeProvider.providerId}>
          <div className={SECTION_STACK}>
            <DiscoverProviderPanel
              phone={phone}
              largeCoverUrl={largeCoverUrl}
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
        </TabsContent>
      </Tabs>
    </div>
  );
}
