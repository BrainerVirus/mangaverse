import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { compareCategories } from '@/i18n/formatters';
import { formatters } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { ReactNode } from 'react';
import {
  ActionBar,
  ActionBarButton,
  ActionBarGroup,
  ActionMenu,
  type ActionMenuEntry,
  Badge,
  Button,
  CoverGlow,
  FactList,
  Fact as DesignFact,
  LoadingState,
  Skeleton,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  PageContainer,
  Tabs,
  TabsContent,
  TabsTrigger,
  cn,
  useStateReducer,
} from '@app/design-system';
import { ExpandableText, TabsList, Select } from '@/components/LocalizedChrome';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { useGSAP } from '@gsap/react';
import { useCoverMorph, useSkeletonReveal } from '@app/design-system/motion';
import {
  ArrowLeft,
  ArrowRightLeft,
  Check,
  Download,
  ExternalLink,
  EyeOff,
  Heart,
  Image,
  Library,
  MoreHorizontal,
  Play,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { CachedCoverImage } from '@/components/manga/CachedCoverImage.js';
import { OfflineBadge } from '@/components/manga/OfflineBadge.js';
import { getDefaultProviderId, useCoverObjectUrl } from '@app/cache';
import {
  getMangaCoverUrl,
  normalizeChapterLanguage,
  normalizeContentLanguages,
  providerDisplayName,
  toReadableDescription,
  type CategoryId,
  type Chapter,
  type ChapterId,
  type LibraryCategory,
  type LibraryEntry,
  type LibraryStatus,
  type MangaId,
  type MangaIdentity,
  type MangaProviderMapping,
  type MangaStatus,
  type ProviderMappingId,
  type TrackingLink,
} from '@app/shared';
import { chaptersForMapping } from '../chapter-list.js';
import { userFailureMessage } from '../failure-message.js';
import { LIBRARY_STATUS_ENTRIES, localizeLibraryStatus } from '../status-labels.js';
import type { ChapterWindowProps, MangaDetailData } from '../types.js';
import type {
  ChapterDownloadState,
  DownloadCommand,
  DownloadProgress,
} from '@/features/downloads/types.js';
import { summarizeOffline, type OfflineSummary } from '@/features/downloads/offline-summary.js';
import type { MergePreview, UnmergeMappingPreview } from '@/data/manga-detail-repository';
import { ConfirmRemoveFromLibraryDialog } from './ConfirmRemoveFromLibraryDialog.js';
import { MangaChapterList } from './MangaChapterList.js';
import { MangaCustomCoverDialog } from './MangaCustomCoverDialog.js';
import {
  MangaDuplicatesSection,
  MangaUnmergeDialog,
  type DuplicateCandidatesState,
  type MergeDuplicateInput,
} from './MangaIdentityMerge.js';
import { MangaProviderSwitcher } from './MangaProviderSwitcher.js';
import { MangaRelatedTitles } from './MangaRelatedTitles.js';
import { useUnmergeRequest } from './use-unmerge-request.js';

export interface MangaDetailRelatedState {
  readonly items?: readonly MangaIdentity[];
  readonly isLoading?: boolean;
  readonly error?: string;
  onRetry?: () => void;
}

export interface MangaDetailPageProps {
  mangaId: MangaId;
  data: MangaDetailData | null | undefined;
  isLoading: boolean;
  /** The local read failed. */
  isError: boolean;
  /** Re-runs the local read after `isError`. */
  onRetry?: () => void;
  /** User-safe text when nothing is saved locally and the source load failed. */
  sourceError?: string;
  onRetrySource?: () => void;
  onBack?: () => void;
  onOpenChapter: (chapterId: ChapterId) => void;
  onAddToLibrary?: () => void;
  onRemoveFromLibrary?: () => void;
  onToggleFavorite?: () => void;
  onCategoriesChange?: (categoryIds: readonly CategoryId[]) => Promise<void> | void;
  onStatusChange?: (status: LibraryStatus) => void;
  isLibraryActionPending?: boolean;
  /** Provider names keyed by provider id; falls back to the raw id. */
  providerLabels?: Readonly<Record<string, string>>;
  isProviderActionPending?: boolean;
  onSelectProvider?: (mappingId: ProviderMappingId) => Promise<void> | void;
  onSetDefaultProvider?: (mappingId: ProviderMappingId) => Promise<void> | void;
  onSetPreferredChapterSource?: (mappingId: ProviderMappingId) => Promise<void> | void;
  isChapterActionPending?: boolean;
  isChaptersLoading?: boolean;
  chaptersError?: string;
  /** The live windowed chapter list for the active mapping and content selection. */
  chapterWindow?: ChapterWindowProps | undefined;
  onRetryChapters?: () => void;
  downloads?: readonly ChapterDownloadState[];
  downloadProgress?: DownloadProgress | null;
  isDownloadPending?: boolean;
  onDownloadCommand?: (chapterId: ChapterId, command: DownloadCommand) => void;
  onSetChapterRead?: (chapterId: ChapterId, read: boolean) => Promise<void> | void;
  onMarkPreviousChaptersRead?: (chapterId: ChapterId) => Promise<void> | void;
  isCoverActionPending?: boolean;
  onSetCoverImageUrl?: (url: string | undefined) => Promise<void> | void;
  /** Receives the provider the title is currently read from, so the hand-off binds it. */
  onOpenMigration?: (providerId: string) => void;
  onOpenProviderSettings?: (providerId: string) => void;
  onOpenReaderSettings?: () => void;
  recommendations?: MangaDetailRelatedState;
  relatedTitles?: MangaDetailRelatedState;
  onOpenRelatedManga?: (mangaId: MangaId) => void;
  /** Local duplicate review; omitted when the caller does not run detection. */
  duplicates?: DuplicateCandidatesState;
  isMergePending?: boolean;
  loadMergePreview?: (targetId: MangaId, sourceId: MangaId) => Promise<MergePreview>;
  onMerge?: (input: MergeDuplicateInput) => Promise<void>;
  onMerged?: (targetId: MangaId) => void;
  isUnmergePending?: boolean;
  loadUnmergePreview?: (mappingId: ProviderMappingId) => Promise<UnmergeMappingPreview | undefined>;
  onUnmerge?: (mappingId: ProviderMappingId) => Promise<void>;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : formatters().date.format(date);
}

/** Localized provider-status badge copy keyed by the stored enum, never its label text. */
function mangaStatusDisplay(status: MangaStatus, i18n: I18n): string | undefined {
  switch (status) {
    case 'ongoing':
      return i18n._(msg({ id: 'detail.status.ongoing', message: 'Ongoing' }));
    case 'completed':
      return i18n._(msg({ id: 'detail.status.completed', message: 'Completed' }));
    case 'hiatus':
      return i18n._(msg({ id: 'detail.status.hiatus', message: 'Hiatus' }));
    case 'cancelled':
      return i18n._(msg({ id: 'detail.status.cancelled', message: 'Cancelled' }));
    default:
      return undefined;
  }
}

interface DetailRating {
  readonly label: string;
  readonly explicit: boolean;
}

/** Localized content-rating copy keyed by the stored rating, never its label text. */
function detailRating(rating: string, i18n: I18n): DetailRating | undefined {
  switch (rating) {
    case 'suggestive':
      return {
        label: i18n._(msg({ id: 'mangaCard.rating.suggestive', message: 'Suggestive' })),
        explicit: false,
      };
    case 'mature':
      return {
        label: i18n._(msg({ id: 'mangaCard.rating.mature', message: 'Mature' })),
        explicit: false,
      };
    case 'explicit':
      return {
        label: i18n._(msg({ id: 'mangaCard.rating.explicit', message: 'Explicit' })),
        explicit: true,
      };
    default:
      return undefined;
  }
}

function formatPeople(names: readonly { name: string }[]): string | undefined {
  if (names.length === 0) return undefined;
  return names.map((person) => person.name).join(', ');
}

interface CategoryEditorProps {
  categories: readonly LibraryCategory[];
  selectedCategoryIds: readonly CategoryId[];
  disabled: boolean;
  onChange: (categoryIds: readonly CategoryId[]) => Promise<void> | void;
}

function CategoryEditor({
  categories,
  selectedCategoryIds,
  disabled,
  onChange,
}: CategoryEditorProps) {
  const { t } = useLingui();
  const [error, setError] = useStateReducer<string | undefined, string | undefined>(
    (_, next) => next,
    undefined,
  );
  const ordered = [...categories].sort(compareCategories);
  const selectedSet = new Set(selectedCategoryIds);
  if (ordered.length === 0) return null;

  function toggle(categoryId: CategoryId): void {
    const next = selectedSet.has(categoryId)
      ? selectedCategoryIds.filter((id) => id !== categoryId)
      : [...selectedCategoryIds, categoryId];
    setError(undefined);
    // Keep the editor open and the current selection unchanged when the write fails.
    void Promise.resolve(onChange(next)).catch((caught: unknown) => {
      setError(
        userFailureMessage(
          caught,
          t({ id: 'detail.categoriesUpdateError', message: 'Could not update categories.' }),
        ),
      );
    });
  }

  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-label={t({ id: 'library.categories', message: 'Categories' })}
    >
      <legend className="text-sm font-medium text-muted-foreground">
        {t({ id: 'library.categories', message: 'Categories' })}
      </legend>
      <div className="flex flex-wrap gap-2">
        {ordered.map((category) => {
          const selected = selectedSet.has(category.id);
          return (
            <Button
              key={category.id}
              type="button"
              size="sm"
              variant={selected ? 'default' : 'outline'}
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => toggle(category.id)}
            >
              {category.name}
            </Button>
          );
        })}
      </div>
      {error !== undefined ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

interface LibraryStatusPickerProps {
  readonly status: LibraryStatus;
  readonly disabled: boolean;
  readonly onChange: (status: LibraryStatus) => void;
}

/** Quick status change on the title itself; the library grid also supports it in bulk. */
function LibraryStatusPicker({ status, disabled, onChange }: LibraryStatusPickerProps) {
  const { t, i18n } = useLingui();
  const label = t({ id: 'detail.readingStatus', message: 'Reading status' });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-muted-foreground">{label}</span>
      <Select
        value={status}
        onValueChange={(value) => {
          const next = LIBRARY_STATUS_ENTRIES.find((option) => option.value === value);
          if (next !== undefined) onChange(next.value);
        }}
      >
        <SelectTrigger className="h-9 w-40" aria-label={label} disabled={disabled}>
          <SelectValue placeholder={localizeLibraryStatus(i18n, status)} />
        </SelectTrigger>
        <SelectContent>
          {LIBRARY_STATUS_ENTRIES.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {i18n._(option.label)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

interface ReadingFactsProps {
  readonly entry: LibraryEntry;
  readonly chapters: readonly Chapter[];
  readonly offline?: OfflineSummary | undefined;
}

function latestChapter(chapters: readonly Chapter[]): Chapter | undefined {
  return chapters.reduce<Chapter | undefined>(
    (best, chapter) => (best === undefined || chapter.index > best.index ? chapter : best),
    undefined,
  );
}

/**
 * Per-title progress facts as one inline FactList row (proposal §3.5 hero). The updated
 * stamp prefers the provider's release date and falls back to the row's `createdAt`: a
 * provider re-check bumps `updatedAt` on unchanged chapters too.
 */
function ReadingFacts({ entry, chapters, offline }: ReadingFactsProps) {
  const { t, i18n } = useLingui();
  const lastRead = chapters.find((chapter) => chapter.id === entry.lastReadChapterId);
  const newest = latestChapter(chapters);
  const updatedAt = newest?.publishedAt ?? newest?.createdAt;
  const showOffline = offline?.state === 'complete' || offline?.state === 'partial';
  const offlineChapters = offline?.offlineChapters ?? 0;
  const totalChapters = offline?.totalChapters ?? 0;

  return (
    <FactList aria-label={t({ id: 'detail.readingProgress', message: 'Reading progress' })}>
      <DesignFact term={t({ id: 'detail.fact.unread', message: 'Unread' })}>
        {t({
          id: 'detail.chapterCount',
          comment: 'Unread chapter count in the title progress facts.',
          message: plural(entry.unreadCount, { one: '# chapter', other: '# chapters' }),
        })}
      </DesignFact>
      <DesignFact term={t({ id: 'detail.fact.lastRead', message: 'Last read' })}>
        {lastRead?.title ?? t({ id: 'detail.notStarted', message: 'Not started' })}
      </DesignFact>
      {updatedAt !== undefined ? (
        <DesignFact term={t({ id: 'detail.fact.lastUpdated', message: 'Last updated' })}>
          <time dateTime={updatedAt}>{formatDate(updatedAt)}</time>
        </DesignFact>
      ) : null}
      <DesignFact term={t({ id: 'library.statusLabel', message: 'Status' })}>
        {localizeLibraryStatus(i18n, entry.status)}
      </DesignFact>
      {showOffline && offline !== undefined ? (
        <DesignFact term={t({ id: 'mangaCard.offline', message: 'Offline' })}>
          {t({
            id: 'quickLook.offline.progress',
            message: plural(totalChapters, {
              one: `${offlineChapters} of # chapter offline`,
              other: `${offlineChapters} of # chapters offline`,
            }),
          })}
        </DesignFact>
      ) : null}
    </FactList>
  );
}

function httpUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function TrackingLinks({ links }: { links: readonly TrackingLink[] }) {
  const { t } = useLingui();
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="font-medium text-muted-foreground">
        {t({ id: 'detail.fact.tracking', message: 'Tracking' })}
      </dt>
      <dd className="min-w-0">
        <ul className="flex flex-col gap-1">
          {links.map((link) => {
            // Backup import can supply any string; only http(s) may become a link.
            const href = link.externalUrl === undefined ? undefined : httpUrl(link.externalUrl);
            return (
              <li
                key={`${link.service}:${link.externalId}`}
                className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5"
              >
                <span className="font-medium">{link.service}</span>
                {href !== undefined ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-w-0 items-center gap-1 rounded-control break-all text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    {link.externalId}
                    <ExternalLink aria-hidden className="size-3" />
                  </a>
                ) : (
                  <span className="min-w-0 break-all">{link.externalId}</span>
                )}
                {link.lastSyncedAt !== undefined ? (
                  <span className="text-xs text-muted-foreground">
                    {t({ id: 'detail.tracking.synced', message: 'synced' })}{' '}
                    <time dateTime={link.lastSyncedAt}>{formatDate(link.lastSyncedAt)}</time>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </dd>
    </div>
  );
}

/** The caution glyph per rating, keyed by the stored rating rather than its label text. */
function ratingIcon(explicit: boolean): ReactNode {
  return explicit ? <ShieldAlert aria-hidden="true" /> : <EyeOff aria-hidden="true" />;
}

function MangaSummaryHeader({
  manga,
  inLibrary,
  sourceName,
  offline,
  onBack,
}: {
  manga: MangaIdentity;
  inLibrary: boolean;
  sourceName: string | undefined;
  offline?: OfflineSummary | undefined;
  onBack: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  // `unknown` is the absence of a provider status, so it gets no text.
  const statusLabel = mangaStatusDisplay(manga.status, i18n);
  const sourceLine = [sourceName, statusLabel].filter(Boolean).join(' · ');
  const rating = detailRating(manga.contentRating, i18n);

  return (
    <div data-page-header className="flex min-w-0 flex-col gap-2">
      {onBack !== undefined ? (
        <Button type="button" variant="ghost" size="sm" className="self-start" onClick={onBack}>
          <ArrowLeft aria-hidden className="size-4" />
          {t({ id: 'setup.back', message: 'Back' })}
        </Button>
      ) : null}
      <h1 className="type-title break-words">{manga.canonicalTitle}</h1>
      {manga.alternativeTitles.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {manga.alternativeTitles.map((title) => title.value).join(' · ')}
        </p>
      ) : null}
      {sourceLine !== '' ? <p className="text-sm text-muted-foreground">{sourceLine}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {inLibrary ? (
          <Badge variant="outline">{t({ id: 'discover.inLibrary', message: 'In library' })}</Badge>
        ) : null}
        {rating !== undefined ? (
          <Badge variant="caution" icon={ratingIcon(rating.explicit)}>
            {rating.label}
          </Badge>
        ) : null}
        <OfflineBadge summary={offline} />
      </div>
    </div>
  );
}

function hasMangaFacts(
  manga: MangaIdentity,
  authors: string | undefined,
  artists: string | undefined,
  sourceName: string | undefined,
): boolean {
  return (
    authors !== undefined ||
    artists !== undefined ||
    sourceName !== undefined ||
    (manga.trackingLinks !== undefined && manga.trackingLinks.length > 0)
  );
}

/** The people/source/tracking fact rows of the About tab. */
function MangaFactRows({
  manga,
  authors,
  artists,
  sourceName,
}: {
  manga: MangaIdentity;
  authors: string | undefined;
  artists: string | undefined;
  sourceName: string | undefined;
}) {
  const { t } = useLingui();
  if (!hasMangaFacts(manga, authors, artists, sourceName)) return null;
  return (
    <FactList aria-label={t({ id: 'detail.factsLabel', message: 'Manga facts' })}>
      {authors !== undefined ? (
        <DesignFact term={t({ id: 'detail.fact.author', message: 'Author' })}>{authors}</DesignFact>
      ) : null}
      {artists !== undefined ? (
        <DesignFact term={t({ id: 'detail.fact.artist', message: 'Artist' })}>{artists}</DesignFact>
      ) : null}
      {sourceName !== undefined ? (
        <DesignFact term={t({ id: 'detail.fact.source', message: 'Source' })}>
          {sourceName}
        </DesignFact>
      ) : null}
      {manga.trackingLinks !== undefined && manga.trackingLinks.length > 0 ? (
        <TrackingLinks links={manga.trackingLinks} />
      ) : null}
    </FactList>
  );
}

/** The About tab's facts: people, source, tracking, then the full synopsis and tags. */
function MangaFacts({
  manga,
  activeMapping,
  providerLabels,
}: {
  manga: MangaIdentity;
  activeMapping: MangaProviderMapping | undefined;
  providerLabels: Readonly<Record<string, string>> | undefined;
}) {
  const authors = formatPeople(manga.authors);
  const artists = formatPeople(manga.artists);
  const sourceName =
    activeMapping === undefined
      ? undefined
      : providerDisplayName(activeMapping.providerId, providerLabels);
  const description =
    manga.description === undefined ? '' : toReadableDescription(manga.description);

  return (
    <>
      <MangaFactRows manga={manga} authors={authors} artists={artists} sourceName={sourceName} />

      {description.length > 0 ? (
        <ExpandableText>
          <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        </ExpandableText>
      ) : null}

      {manga.tags.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {manga.tags.map((tag) => (
            <Badge key={tag.id ?? tag.label} variant="outline">
              {tag.label}
            </Badge>
          ))}
        </div>
      ) : null}
    </>
  );
}

interface MangaDetailView {
  readonly data: MangaDetailData;
  readonly activeMapping?: MangaProviderMapping;
  readonly activeMappingId?: ProviderMappingId;
  readonly chapters: readonly Chapter[];
  readonly allChapters: readonly Chapter[];
  readonly activeChapters: readonly Chapter[];
  readonly continueChapter?: Chapter;
  readonly lastReadChapter?: Chapter;
  readonly customCoverUrl?: string;
  readonly coverUrl?: string;
}

/** Derived display state for one viewed mapping, kept out of the render component. */
function buildMangaDetailView(
  data: MangaDetailData,
  viewedMappingId: ProviderMappingId | null,
  chaptersOverride?: readonly Chapter[],
): MangaDetailView {
  const { manga, libraryEntry } = data;
  const allChapters = data.chapters;
  const chapters = chaptersOverride ?? allChapters;
  const mappings = manga.providerMappings;
  const persistedMappingId =
    libraryEntry?.activeProviderMappingId ??
    manga.preferredChapterSourceId ??
    manga.defaultProviderMappingId;
  const activeMapping =
    mappings.find((mapping) => mapping.id === (viewedMappingId ?? persistedMappingId)) ??
    mappings.find((mapping) => mapping.id === manga.defaultProviderMappingId) ??
    mappings[0];
  const activeMappingId = activeMapping?.id;
  const activeChapters = chaptersForMapping(chapters, activeMappingId);
  // Continue pins the stored last-read chapter by exact id, independent of the
  // active mapping or the language-filtered window. Only a profile with no
  // stored last read falls back to the first eligible chapter in the window.
  const lastReadId = libraryEntry?.lastReadChapterId;
  const lastReadChapter =
    lastReadId === undefined
      ? undefined
      : (allChapters.find((chapter) => chapter.id === lastReadId) ??
        chapters.find((chapter) => chapter.id === lastReadId));
  const continueChapter =
    lastReadChapter ?? (lastReadId === undefined ? activeChapters[0] : undefined);
  const customCoverUrl = manga.userOverrides?.coverImageUrl;
  const coverUrl = getMangaCoverUrl(manga);

  return {
    data,
    chapters,
    allChapters,
    activeChapters,
    ...(activeMapping === undefined ? {} : { activeMapping }),
    ...(activeMappingId === undefined ? {} : { activeMappingId }),
    ...(continueChapter === undefined ? {} : { continueChapter }),
    ...(lastReadChapter === undefined ? {} : { lastReadChapter }),
    ...(customCoverUrl === undefined ? {} : { customCoverUrl }),
    ...(coverUrl === undefined ? {} : { coverUrl }),
  };
}

/**
 * Resolves the same cached cover the header paints and hands it to the shared `CoverGlow`.
 * It is a separate component so the cache hook only runs when a cover URL exists.
 */
function MangaCoverGlow({
  manga,
  remoteUrl,
  userProvided,
}: {
  readonly manga: MangaIdentity;
  readonly remoteUrl: string;
  readonly userProvided?: boolean;
}) {
  const { src } = useCoverObjectUrl({
    providerId: getDefaultProviderId(manga),
    mangaId: manga.id,
    remoteUrl,
    ...(userProvided === true ? { userProvided: true } : {}),
  });

  return <CoverGlow src={src} className="-inset-16 -z-10" />;
}

/**
 * The hero (proposal §3.5): cover and title side by side at every width — the cover is
 * 112px on a phone, growing with the container — instead of a centered cover pushing the
 * title a screen down. The cover carries the card's `data-flip-id` for the morph (m7).
 */
function MangaDetailHeader({
  view,
  providerLabels,
  downloads,
  onBack,
}: {
  readonly view: MangaDetailView;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly downloads: readonly ChapterDownloadState[] | undefined;
  onBack: (() => void) | undefined;
}) {
  const { data, activeMapping, customCoverUrl, coverUrl } = view;
  const { manga } = data;
  const coverIsCustom = customCoverUrl !== undefined && customCoverUrl === coverUrl;
  const sourceName =
    activeMapping === undefined
      ? undefined
      : providerDisplayName(activeMapping.providerId, providerLabels);
  const offline = summarizeOffline(data.chapters, downloads);

  return (
    <div data-detail-header className="relative isolate flex flex-row items-start gap-3 @2xl:gap-6">
      {coverUrl !== undefined ? (
        <div className="relative w-28 shrink-0 self-start isolate @2xl:w-48">
          <MangaCoverGlow
            manga={manga}
            remoteUrl={coverUrl}
            {...(coverIsCustom ? { userProvided: true } : {})}
          />
          <div
            data-detail-cover=""
            data-flip-id={manga.id}
            className="relative overflow-hidden rounded-box bg-muted shadow-md ring-1 ring-glass-specular ring-inset"
          >
            <CachedCoverImage
              providerId={getDefaultProviderId(manga)}
              mangaId={manga.id}
              remoteUrl={coverUrl}
              alt={manga.canonicalTitle}
              className="aspect-3/4 w-full object-cover"
              {...(coverIsCustom ? { userProvided: true } : {})}
            />
          </div>
        </div>
      ) : null}

      <div
        data-detail-summary=""
        data-cover-morph-follow=""
        className="relative isolate flex min-w-0 flex-1 flex-col gap-3"
      >
        {/* The glow is atmosphere, not a reading surface: this solid plate keeps the title,
          metadata and badges on the token background so their contrast cannot drift with a
          bright or dark cover. */}
        <span
          aria-hidden="true"
          data-detail-summary-plate=""
          className="pointer-events-none absolute -inset-3 -z-10 rounded-box bg-background"
        />
        <MangaSummaryHeader
          manga={manga}
          inLibrary={data.libraryEntry !== undefined}
          sourceName={sourceName}
          offline={offline}
          onBack={onBack}
        />
      </div>
    </div>
  );
}

function MangaProvidersSection({
  view,
  providerLabels,
  isPending,
  onSelectProvider,
  onSetDefaultProvider,
  onSetPreferredChapterSource,
  onRequestUnmerge,
}: {
  readonly view: MangaDetailView;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly isPending: boolean;
  onSelectProvider: ((mappingId: ProviderMappingId) => Promise<void> | void) | undefined;
  onSetDefaultProvider: ((mappingId: ProviderMappingId) => Promise<void> | void) | undefined;
  onSetPreferredChapterSource: ((mappingId: ProviderMappingId) => Promise<void> | void) | undefined;
  onRequestUnmerge: ((mappingId: ProviderMappingId) => void) | undefined;
}) {
  const { data, activeMappingId } = view;
  const { manga } = data;

  return (
    <MangaProviderSwitcher
      mappings={manga.providerMappings}
      defaultMappingId={manga.defaultProviderMappingId}
      activeMappingId={activeMappingId ?? manga.defaultProviderMappingId}
      {...(manga.preferredChapterSourceId === undefined
        ? {}
        : { preferredMappingId: manga.preferredChapterSourceId })}
      {...(providerLabels === undefined ? {} : { providerLabels })}
      isPending={isPending}
      {...(onSelectProvider === undefined ? {} : { onSelectMapping: onSelectProvider })}
      {...(onSetDefaultProvider === undefined ? {} : { onSetDefault: onSetDefaultProvider })}
      {...(onSetPreferredChapterSource === undefined
        ? {}
        : { onSetPreferred: onSetPreferredChapterSource })}
      {...(onRequestUnmerge === undefined ? {} : { onUnmergeMapping: onRequestUnmerge })}
    />
  );
}

function MangaChaptersSection({
  view,
  isPending,
  isLoading,
  loadError,
  contentNoMatch,
  availableLanguages,
  filteredByLanguage,
  onOpenChapter,
  onRetryLoad,
  onSetChapterRead,
  onMarkPreviousChaptersRead,
  downloads,
  downloadProgress,
  isDownloadPending,
  onDownloadCommand,
}: {
  readonly view: MangaDetailView;
  readonly isPending: boolean;
  readonly isLoading: boolean;
  readonly loadError: string | undefined;
  readonly contentNoMatch: { readonly available: readonly string[] } | undefined;
  readonly availableLanguages: readonly string[] | undefined;
  readonly filteredByLanguage: boolean;
  onOpenChapter: (chapterId: ChapterId) => void;
  onRetryLoad: (() => void) | undefined;
  onSetChapterRead: ((chapterId: ChapterId, read: boolean) => Promise<void> | void) | undefined;
  onMarkPreviousChaptersRead: ((chapterId: ChapterId) => Promise<void> | void) | undefined;
  downloads: readonly ChapterDownloadState[] | undefined;
  downloadProgress: DownloadProgress | null | undefined;
  isDownloadPending: boolean;
  onDownloadCommand: ((chapterId: ChapterId, command: DownloadCommand) => void) | undefined;
}) {
  const { data, activeMappingId } = view;
  const lastReadChapterId = data.libraryEntry?.lastReadChapterId;
  const localChapters =
    activeMappingId === undefined
      ? view.allChapters
      : view.allChapters.filter((chapter) => chapter.providerMappingId === activeMappingId);
  const chapterLanguages = localChapters.map((chapter) =>
    normalizeChapterLanguage(chapter.language),
  );
  const localLanguages = normalizeContentLanguages(chapterLanguages);
  const unknownLanguageCount = chapterLanguages.filter((language) => language === 'und').length;
  const mergedAvailable = normalizeContentLanguages([
    ...(availableLanguages ?? []),
    ...localLanguages,
  ]);
  const localChapterCount = localChapters.length;

  return (
    <MangaChapterList
      chapters={view.chapters}
      {...(data.readStates === undefined ? {} : { readStates: data.readStates })}
      {...(downloads === undefined ? {} : { downloads })}
      {...(downloadProgress === undefined ? {} : { downloadProgress })}
      {...(activeMappingId === undefined ? {} : { mappingId: activeMappingId })}
      {...(lastReadChapterId === undefined ? {} : { lastReadChapterId })}
      isPending={isPending}
      isLoading={isLoading}
      isDownloadPending={isDownloadPending}
      {...(loadError === undefined ? {} : { loadError })}
      {...(contentNoMatch === undefined ? {} : { contentNoMatch })}
      availableLanguages={mergedAvailable}
      unknownLanguageCount={unknownLanguageCount}
      localChapterCount={localChapterCount}
      filteredByLanguage={filteredByLanguage}
      onOpenChapter={onOpenChapter}
      {...(onRetryLoad === undefined ? {} : { onRetryLoad })}
      {...(onSetChapterRead === undefined ? {} : { onSetChapterRead })}
      {...(onMarkPreviousChaptersRead === undefined
        ? {}
        : { onMarkPreviousRead: onMarkPreviousChaptersRead })}
      {...(onDownloadCommand === undefined ? {} : { onDownloadCommand })}
    />
  );
}

function MangaRelatedSections({
  recommendations,
  relatedTitles,
  onOpenRelatedManga,
}: {
  readonly recommendations: MangaDetailRelatedState | undefined;
  readonly relatedTitles: MangaDetailRelatedState | undefined;
  onOpenRelatedManga: ((mangaId: MangaId) => void) | undefined;
}) {
  const openManga = onOpenRelatedManga ?? (() => {});
  return (
    <>
      {recommendations === undefined ? null : (
        <MangaRelatedTitles kind="recommendations" {...recommendations} onOpenManga={openManga} />
      )}
      {relatedTitles === undefined ? null : (
        <MangaRelatedTitles kind="related" {...relatedTitles} onOpenManga={openManga} />
      )}
    </>
  );
}

interface DetailHostProps {
  readonly props: MangaDetailPageProps;
  readonly view: MangaDetailView;
}

/**
 * Chapters / About / Sources / Related (proposal §3.5 order), the tab bar sticky when stuck.
 * The chapters panel is the chapter list's own solid card; Sources also holds the duplicate
 * review, which belongs with the provider mappings it merges.
 */
function DetailTabs({
  props,
  view,
  selectProvider,
  canUnmerge,
  onRequestUnmerge,
}: DetailHostProps & {
  readonly selectProvider: (mappingId: ProviderMappingId) => Promise<void>;
  readonly canUnmerge: boolean;
  onRequestUnmerge: (mappingId: ProviderMappingId) => void;
}) {
  const { t } = useLingui();
  return (
    <Tabs defaultValue="chapters" className="flex min-w-0 flex-col">
      <div className="sticky top-0 z-20 bg-background py-2">
        <TabsList
          aria-label={t({ id: 'detail.label', message: 'Manga details' })}
          overflow="scroll"
        >
          <TabsTrigger value="chapters">
            {t({ id: 'chapters.title', message: 'Chapters' })}
          </TabsTrigger>
          <TabsTrigger value="about">{t({ id: 'detail.tab.about', message: 'About' })}</TabsTrigger>
          <TabsTrigger value="sources">
            {t({ id: 'detail.tab.sources', message: 'Sources' })}
          </TabsTrigger>
          <TabsTrigger value="related">
            {t({ id: 'detail.tab.related', message: 'Related' })}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="chapters" className="min-w-0">
        <MangaChaptersHost props={props} view={view} />
      </TabsContent>
      <TabsContent value="about" className="min-w-0">
        <AboutPanel props={props} view={view} />
      </TabsContent>
      <TabsContent value="sources" className="min-w-0">
        <SourcesPanel
          props={props}
          view={view}
          selectProvider={selectProvider}
          canUnmerge={canUnmerge}
          onRequestUnmerge={onRequestUnmerge}
        />
      </TabsContent>
      <TabsContent value="related" className="min-w-0">
        <div className="flex flex-col gap-6">
          <MangaRelatedSections
            recommendations={props.recommendations}
            relatedTitles={props.relatedTitles}
            onOpenRelatedManga={props.onOpenRelatedManga}
          />
        </div>
      </TabsContent>
    </Tabs>
  );
}

function AboutPanel({ props, view }: DetailHostProps) {
  const entry = view.data.libraryEntry;
  return (
    <div className="flex flex-col gap-6">
      <MangaFacts
        manga={view.data.manga}
        activeMapping={view.activeMapping}
        providerLabels={props.providerLabels}
      />
      {entry !== undefined && props.onStatusChange !== undefined ? (
        <LibraryStatusPicker
          status={entry.status}
          disabled={props.isLibraryActionPending ?? false}
          onChange={props.onStatusChange}
        />
      ) : null}
      {entry !== undefined && props.onCategoriesChange !== undefined ? (
        <CategoryEditor
          categories={view.data.categories ?? []}
          selectedCategoryIds={entry.categoryIds}
          disabled={props.isLibraryActionPending ?? false}
          onChange={props.onCategoriesChange}
        />
      ) : null}
    </div>
  );
}

function DuplicatesHost({ props }: { readonly props: MangaDetailPageProps }) {
  if (props.duplicates === undefined) return null;
  return (
    <MangaDuplicatesSection
      currentMangaId={props.mangaId}
      {...(props.providerLabels === undefined ? {} : { providerLabels: props.providerLabels })}
      state={props.duplicates}
      isPending={props.isMergePending ?? false}
      {...(props.loadMergePreview === undefined ? {} : { loadPreview: props.loadMergePreview })}
      {...(props.onMerge === undefined ? {} : { onMerge: props.onMerge })}
      {...(props.onMerged === undefined ? {} : { onMerged: props.onMerged })}
    />
  );
}

function SourcesPanel({
  props,
  view,
  selectProvider,
  canUnmerge,
  onRequestUnmerge,
}: DetailHostProps & {
  readonly selectProvider: (mappingId: ProviderMappingId) => Promise<void>;
  readonly canUnmerge: boolean;
  onRequestUnmerge: (mappingId: ProviderMappingId) => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <MangaProvidersHost
        props={props}
        view={view}
        selectProvider={selectProvider}
        canUnmerge={canUnmerge}
        onRequestUnmerge={onRequestUnmerge}
      />
      <DuplicatesHost props={props} />
    </div>
  );
}

function MangaProvidersHost({
  props,
  view,
  selectProvider,
  canUnmerge,
  onRequestUnmerge,
}: DetailHostProps & {
  selectProvider: (mappingId: ProviderMappingId) => Promise<void>;
  readonly canUnmerge: boolean;
  onRequestUnmerge: (mappingId: ProviderMappingId) => void;
}) {
  return (
    <MangaProvidersSection
      view={view}
      providerLabels={props.providerLabels}
      isPending={props.isProviderActionPending ?? false}
      onSetDefaultProvider={props.onSetDefaultProvider}
      onSetPreferredChapterSource={props.onSetPreferredChapterSource}
      onSelectProvider={props.onSelectProvider === undefined ? undefined : selectProvider}
      onRequestUnmerge={canUnmerge ? onRequestUnmerge : undefined}
    />
  );
}

function MangaChaptersHost({ props, view }: DetailHostProps) {
  const windowState = props.chapterWindow;
  const loadError = windowState?.error ?? props.chaptersError;
  return (
    <MangaChaptersSection
      view={view}
      isPending={props.isChapterActionPending ?? false}
      isLoading={(props.isChaptersLoading ?? false) || windowState?.isLoading === true}
      loadError={loadError}
      contentNoMatch={windowState?.noMatch}
      availableLanguages={windowState?.availableLanguages}
      filteredByLanguage={windowState?.filteredByLanguage === true}
      onOpenChapter={props.onOpenChapter}
      onRetryLoad={props.onRetryChapters}
      onSetChapterRead={props.onSetChapterRead}
      onMarkPreviousChaptersRead={props.onMarkPreviousChaptersRead}
      downloads={props.downloads}
      downloadProgress={props.downloadProgress}
      isDownloadPending={props.isDownloadPending ?? false}
      onDownloadCommand={props.onDownloadCommand}
    />
  );
}

function MangaDialogsHost({
  props,
  view,
  unmerge,
  coverDialogOpen,
  setCoverDialogOpen,
}: DetailHostProps & {
  unmerge: ReturnType<typeof useUnmergeRequest>;
  readonly coverDialogOpen: boolean;
  setCoverDialogOpen: (open: boolean) => void;
}) {
  const customCoverUrl = view.customCoverUrl;
  return (
    <>
      {props.onUnmerge === undefined ? null : (
        <MangaUnmergeDialog
          open={unmerge.openMappingId !== undefined}
          {...(unmerge.preview === undefined ? {} : { preview: unmerge.preview })}
          isLoading={unmerge.isLoading}
          {...(unmerge.error === undefined ? {} : { error: unmerge.error })}
          isPending={props.isUnmergePending ?? false}
          {...(props.providerLabels === undefined ? {} : { providerLabels: props.providerLabels })}
          onOpenChange={(open) => {
            if (!open) unmerge.reset();
          }}
          onConfirm={unmerge.confirm}
        />
      )}

      {props.onSetCoverImageUrl === undefined ? null : (
        <MangaCustomCoverDialog
          open={coverDialogOpen}
          {...(customCoverUrl === undefined ? {} : { initialUrl: customCoverUrl })}
          hasCustomCover={customCoverUrl !== undefined}
          isSaving={props.isCoverActionPending ?? false}
          onOpenChange={setCoverDialogOpen}
          onSave={async (url) => {
            await props.onSetCoverImageUrl?.(url);
            setCoverDialogOpen(false);
          }}
          onReset={async () => {
            await props.onSetCoverImageUrl?.(undefined);
            setCoverDialogOpen(false);
          }}
        />
      )}
    </>
  );
}

/** The sticky CTA's download companion: the continue chapter's download-state command. */
function stickyDownloadAction(
  chapter: Chapter,
  downloads: readonly ChapterDownloadState[] | undefined,
  onDownloadCommand: ((chapterId: ChapterId, command: DownloadCommand) => void) | undefined,
  isPending: boolean,
  i18n: I18n,
): ReactNode {
  if (onDownloadCommand === undefined) return null;
  const state = downloads?.find((entry) => entry.chapterId === chapter.id);
  const command: DownloadCommand =
    state?.status === 'complete'
      ? 'remove'
      : state?.status === 'queued' || state?.status === 'downloading'
        ? 'cancel'
        : 'download';
  const label =
    command === 'remove'
      ? i18n._(
          msg({
            id: 'detail.download.remove',
            comment:
              'Accessible name of the sticky download action that removes a stored chapter; chapter number follows.',
            message: `Remove download: chapter ${chapter.index}`,
          }),
        )
      : command === 'cancel'
        ? i18n._(
            msg({
              id: 'detail.download.cancel',
              comment:
                'Accessible name of the sticky download action that cancels a chapter download; chapter number follows.',
              message: `Cancel download: chapter ${chapter.index}`,
            }),
          )
        : i18n._(
            msg({
              id: 'detail.download.download',
              comment:
                'Accessible name of the sticky download action for a chapter; chapter number follows.',
              message: `Download chapter ${chapter.index}`,
            }),
          );
  const Icon = command === 'remove' ? Trash2 : command === 'cancel' ? X : Download;
  return (
    <ActionBarButton
      variant="outline"
      size="icon"
      disabled={isPending}
      aria-label={label}
      onClick={() => onDownloadCommand(chapter.id, command)}
    >
      <Icon aria-hidden className="size-4" />
    </ActionBarButton>
  );
}

/**
 * One overflow menu (proposal §3.5 exact set): Favorite, Reading status, Migrate, Provider
 * settings, Reader settings, Custom cover, Remove from library. Add to library (and
 * Favorite once in the library) stay visible beside Continue instead of hiding in here.
 */
function buildDetailMenuItems(
  props: MangaDetailPageProps,
  view: MangaDetailView,
  i18n: I18n,
): readonly ActionMenuEntry[] {
  const entry = view.data.libraryEntry;
  const isLibraryPending = props.isLibraryActionPending ?? false;
  const items: ActionMenuEntry[] = [];
  if (entry !== undefined && props.onToggleFavorite !== undefined) {
    items.push({
      value: 'favorite',
      label: entry.favorite
        ? i18n._(msg({ id: 'detail.removeFavorite', message: 'Remove favorite' }))
        : i18n._(msg({ id: 'library.favorite', message: 'Favorite' })),
      icon: <Heart className={`size-4 ${entry.favorite ? 'fill-current' : ''}`} />,
      disabled: isLibraryPending,
    });
  }
  if (entry !== undefined && props.onStatusChange !== undefined) {
    items.push({ type: 'separator' });
    for (const option of LIBRARY_STATUS_ENTRIES) {
      items.push({
        value: `status:${option.value}`,
        label: i18n._(option.label),
        ...(option.value === entry.status ? { icon: <Check className="size-4" /> } : {}),
        disabled: isLibraryPending,
      });
    }
  }
  if (props.onOpenMigration !== undefined) {
    items.push({
      value: 'migrate',
      label: i18n._(msg({ id: 'detail.menu.migrate', message: 'Migrate' })),
      icon: <ArrowRightLeft className="size-4" />,
      ...(view.activeMapping === undefined ? { disabled: true } : {}),
    });
  }
  if (view.activeMapping !== undefined && props.onOpenProviderSettings !== undefined) {
    items.push({
      value: 'provider-settings',
      label: i18n._(msg({ id: 'detail.menu.providerSettings', message: 'Provider settings' })),
      icon: <Settings className="size-4" />,
    });
  }
  if (props.onOpenReaderSettings !== undefined) {
    items.push({
      value: 'reader-settings',
      label: i18n._(msg({ id: 'detail.menu.readerSettings', message: 'Reader settings' })),
      icon: <SlidersHorizontal className="size-4" />,
    });
  }
  if (props.onSetCoverImageUrl !== undefined) {
    items.push({
      value: 'custom-cover',
      label:
        view.customCoverUrl === undefined
          ? i18n._(msg({ id: 'detail.customCover', message: 'Custom cover' }))
          : i18n._(msg({ id: 'detail.changeCover', message: 'Change cover' })),
      icon: <Image className="size-4" />,
      disabled: props.isCoverActionPending ?? false,
    });
  }
  if (entry !== undefined && props.onRemoveFromLibrary !== undefined) {
    items.push({ type: 'separator' });
    items.push({
      value: 'remove',
      label: i18n._(msg({ id: 'mangaCard.removeFromLibrary', message: 'Remove from library' })),
      icon: <Trash2 className="size-4" />,
      destructive: true,
      disabled: isLibraryPending,
    });
  }
  return items;
}

function runDetailMenuAction(
  action: string,
  deps: {
    readonly props: MangaDetailPageProps;
    readonly view: MangaDetailView;
    readonly onOpenCustomCover: () => void;
    readonly onRequestRemove: () => void;
  },
): void {
  const { props, view } = deps;
  if (action === 'favorite') props.onToggleFavorite?.();
  else if (action.startsWith('status:')) {
    props.onStatusChange?.(action.slice('status:'.length) as LibraryStatus);
  } else if (action === 'migrate') {
    if (view.activeMapping !== undefined) props.onOpenMigration?.(view.activeMapping.providerId);
  } else if (action === 'provider-settings') {
    if (view.activeMapping !== undefined)
      props.onOpenProviderSettings?.(view.activeMapping.providerId);
  } else if (action === 'reader-settings') props.onOpenReaderSettings?.();
  else if (action === 'custom-cover') deps.onOpenCustomCover();
  else if (action === 'remove') deps.onRequestRemove();
}

/** The hero reading action; its wrapper div is the sticky CTA's sentinel. */
function ContinueAction({
  chapter,
  isContinue,
  onOpenChapter,
  setNode,
}: {
  readonly chapter: Chapter | undefined;
  readonly isContinue: boolean;
  readonly onOpenChapter: (chapterId: ChapterId) => void;
  readonly setNode: (node: HTMLDivElement | null) => void;
}) {
  const { t } = useLingui();
  if (chapter === undefined) return null;
  return (
    <div ref={setNode} data-detail-reading-action="" className="flex min-w-0 flex-1 @2xl:flex-none">
      <Button
        type="button"
        className="w-full @2xl:w-auto"
        onClick={() => onOpenChapter(chapter.id)}
      >
        <Play aria-hidden className="size-4" />
        {isContinue
          ? t({
              id: 'detail.continueChapter',
              comment: 'Continue reading button; chapter number follows Ch.',
              message: `Continue Ch. ${chapter.index}`,
            })
          : t({ id: 'detail.startReading', message: 'Start reading' })}
      </Button>
    </div>
  );
}

/** Add to library before entry, the Favorite toggle after — always visible beside Continue. */
function LibraryToggleAction({
  entry,
  onAddToLibrary,
  onToggleFavorite,
  disabled,
}: {
  readonly entry: LibraryEntry | undefined;
  readonly onAddToLibrary: (() => void) | undefined;
  readonly onToggleFavorite: (() => void) | undefined;
  readonly disabled: boolean;
}) {
  const { t } = useLingui();
  if (entry === undefined) {
    if (onAddToLibrary === undefined) return null;
    return (
      <Button type="button" variant="outline" disabled={disabled} onClick={onAddToLibrary}>
        <Library aria-hidden className="size-4" />
        {t({ id: 'discover.addToLibrary', message: 'Add to library' })}
      </Button>
    );
  }
  if (onToggleFavorite === undefined) return null;
  return (
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      aria-pressed={entry.favorite}
      onClick={onToggleFavorite}
    >
      <Heart aria-hidden className={`size-4 ${entry.favorite ? 'fill-current' : ''}`} />
      {entry.favorite
        ? t({ id: 'detail.favorited', message: 'Favorited' })
        : t({ id: 'library.favorite', message: 'Favorite' })}
    </Button>
  );
}

function DetailOverflowMenu({
  items,
  title,
  onAction,
}: {
  readonly items: readonly ActionMenuEntry[];
  readonly title: string;
  readonly onAction: (action: string) => void;
}) {
  const { t } = useLingui();
  if (items.length === 0) return null;
  return (
    <ActionMenu
      items={items}
      label={t({
        id: 'detail.actionsFor',
        comment: 'Accessible name of the title actions menu; title follows.',
        message: `Actions for ${title}`,
      })}
      description={t({
        id: 'detail.manageTitle',
        comment: 'Title actions menu description; title follows.',
        message: `Manage ${title}.`,
      })}
      onAction={onAction}
      trigger={
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t({
            id: 'detail.moreActions',
            comment: 'More actions button accessible name; title follows.',
            message: `More actions for ${title}`,
          })}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      }
    />
  );
}

/** Continue + library toggle + overflow in one row; also the cover morph's following row. */
function DetailPrimaryActions({
  props,
  view,
  menuItems,
  onMenuAction,
  setHeroCtaNode,
}: {
  readonly props: MangaDetailPageProps;
  readonly view: MangaDetailView;
  readonly menuItems: readonly ActionMenuEntry[];
  readonly onMenuAction: (action: string) => void;
  readonly setHeroCtaNode: (node: HTMLDivElement | null) => void;
}) {
  const { t } = useLingui();
  return (
    <div
      data-detail-actions=""
      data-cover-morph-follow=""
      className="flex flex-wrap items-center gap-2"
    >
      <ContinueAction
        chapter={view.continueChapter}
        isContinue={view.lastReadChapter !== undefined}
        onOpenChapter={props.onOpenChapter}
        setNode={setHeroCtaNode}
      />
      <LibraryToggleAction
        entry={view.data.libraryEntry}
        onAddToLibrary={props.onAddToLibrary}
        onToggleFavorite={props.onToggleFavorite}
        disabled={props.isLibraryActionPending ?? false}
      />
      {props.onOpenMigration !== undefined && view.activeMapping === undefined ? (
        <p className="sr-only">
          {t({
            id: 'detail.migrationUnavailable',
            message: 'This title has no provider mapping to migrate from.',
          })}
        </p>
      ) : null}
      <DetailOverflowMenu
        items={menuItems}
        title={view.data.manga.canonicalTitle}
        onAction={onMenuAction}
      />
    </div>
  );
}

/**
 * The sticky continuation (m15): rises when the hero action scrolls off, inert while closed.
 * It mounts lazily on first show: mounted from page load, its fixed positioner is trapped by
 * the route outlet's enter transform (a transformed ancestor is the containing block for
 * fixed descendants), so it tracks the outlet's bottom as async content lands and registers
 * as a layout shift. Mounting on first show — after the outlet settles — avoids the trap.
 */
function StickyContinueCta({
  props,
  view,
  open,
}: {
  readonly props: MangaDetailPageProps;
  readonly view: MangaDetailView;
  readonly open: boolean;
}) {
  const { t, i18n } = useLingui();
  const [everOpened, setEverOpened] = useStateReducer<boolean, boolean>((_, next) => next, false);
  if (open && !everOpened) setEverOpened(true);
  const chapter = view.continueChapter;
  if (chapter === undefined || (!open && !everOpened)) return null;
  const isContinue = view.lastReadChapter !== undefined;
  const label = t({ id: 'detail.continueReading', message: 'Continue reading' });
  return (
    <ActionBar label={label} placement="bottom-floating" open={open} data-detail-sticky-cta>
      <ActionBarGroup label={label} className="flex-1">
        <ActionBarButton
          variant="default"
          className="flex-1"
          onClick={() => props.onOpenChapter(chapter.id)}
        >
          <Play aria-hidden className="size-4" />
          {isContinue
            ? t({
                id: 'detail.continueSticky',
                comment: 'Sticky continue button; chapter number follows Ch.',
                message: `Continue · Ch. ${chapter.index}`,
              })
            : t({
                id: 'detail.startSticky',
                comment: 'Sticky start-reading button; chapter number follows Ch.',
                message: `Start reading · Ch. ${chapter.index}`,
              })}
        </ActionBarButton>
        {stickyDownloadAction(
          chapter,
          props.downloads,
          props.onDownloadCommand,
          props.isDownloadPending ?? false,
          i18n,
        )}
      </ActionBarGroup>
    </ActionBar>
  );
}

function MangaDetailContent(props: MangaDetailPageProps & { readonly data: MangaDetailData }) {
  const { t, i18n } = useLingui();
  const [viewedMappingId, setViewedMappingId] = useStateReducer<
    ProviderMappingId | null,
    ProviderMappingId | null
  >((_, next) => next, null);
  // The optimistic view must not outlive the snapshot it was clicked against:
  // otherwise a later action that changes the active mapping (e.g. "Use for
  // chapters") keeps painting the old one. Reset during render on a new snapshot.
  const [viewedData, setViewedData] = useStateReducer<MangaDetailData, MangaDetailData>(
    (_, next) => next,
    props.data,
  );
  if (viewedData !== props.data) {
    setViewedData(props.data);
    setViewedMappingId(null);
  }
  const [coverDialogOpen, setCoverDialogOpen] = useStateReducer<boolean, boolean>(
    (_, next) => next,
    false,
  );
  const [confirmingDetailRemove, setConfirmingDetailRemove] = useStateReducer<boolean, boolean>(
    (_, next) => next,
    false,
  );
  const [showStickyCta, setShowStickyCta] = useStateReducer<boolean, boolean>(
    (_, next) => next,
    false,
  );
  const [heroCtaNode, setHeroCtaNode] = useStateReducer<
    HTMLDivElement | null,
    HTMLDivElement | null
  >((_, next) => next, null);
  const unmerge = useUnmergeRequest({
    ...(props.loadUnmergePreview === undefined ? {} : { loadPreview: props.loadUnmergePreview }),
    ...(props.onUnmerge === undefined ? {} : { onUnmerge: props.onUnmerge }),
  });
  const view = buildMangaDetailView(props.data, viewedMappingId, props.chapterWindow?.chapters);
  const { manga, libraryEntry } = view.data;
  const isLibraryPending = props.isLibraryActionPending ?? false;

  // The cover morph (m7): plays the press captured on the card into the hero cover.
  const morphRef = useCoverMorph<HTMLElement>(String(manga.id));

  const selectProvider = async (mappingId: ProviderMappingId): Promise<void> => {
    if (props.onSelectProvider === undefined) return;
    setViewedMappingId(mappingId);
    try {
      await props.onSelectProvider(mappingId);
    } catch (error) {
      setViewedMappingId(null);
      throw error;
    }
  };

  const canUnmerge = unmerge.isAvailable && view.data.manga.providerMappings.length > 1;

  // The sentinel is the hero's own reading action: when it scrolls out, the sticky CTA rises
  // (m15) in its place. The callback ref is the stable reducer dispatch; `useGSAP` owns the
  // observer's lifecycle (re-created only when the node or chapter changes, disconnected on
  // unmount) — no `useEffect`, and a re-render never tears it down.
  const continueChapterId = view.continueChapter?.id;
  useGSAP(
    () => {
      // No reset dispatch here: the observer's first callback reports the hero action's
      // current intersection at once, which lands the sticky bar in the right state.
      if (
        heroCtaNode === null ||
        continueChapterId === undefined ||
        typeof IntersectionObserver === 'undefined'
      ) {
        return;
      }
      const observer = new IntersectionObserver(([entry]) => {
        // A queued callback for a node that already unmounted must not latch the
        // sticky bar open at the top of the page.
        if (entry === undefined || !heroCtaNode.isConnected) return;
        setShowStickyCta(!entry.isIntersecting);
      });
      observer.observe(heroCtaNode);
      return () => observer.disconnect();
    },
    { dependencies: [heroCtaNode, continueChapterId] },
  );

  const menuItems = buildDetailMenuItems(props, view, i18n);
  const runMenuAction = (action: string): void =>
    runDetailMenuAction(action, {
      props,
      view,
      onOpenCustomCover: () => setCoverDialogOpen(true),
      onRequestRemove: () => setConfirmingDetailRemove(true),
    });

  const description =
    manga.description === undefined ? '' : toReadableDescription(manga.description);
  const continueChapter = view.continueChapter;
  const offlineSummary = summarizeOffline(view.allChapters, props.downloads);

  return (
    <section
      ref={morphRef}
      aria-label={t({ id: 'detail.label', message: 'Manga details' })}
      className={cn('@container flex flex-col gap-4', continueChapter !== undefined && 'pb-24')}
    >
      <MangaDetailHeader
        view={view}
        providerLabels={props.providerLabels}
        downloads={props.downloads}
        onBack={props.onBack}
      />

      <DetailPrimaryActions
        props={props}
        view={view}
        menuItems={menuItems}
        onMenuAction={runMenuAction}
        setHeroCtaNode={setHeroCtaNode}
      />

      {description.length > 0 ? (
        <ExpandableText collapsedRem={4.5}>
          <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        </ExpandableText>
      ) : null}

      {libraryEntry !== undefined ? (
        <ReadingFacts entry={libraryEntry} chapters={view.allChapters} offline={offlineSummary} />
      ) : null}

      <DetailTabs
        props={props}
        view={view}
        selectProvider={selectProvider}
        canUnmerge={canUnmerge}
        onRequestUnmerge={(mappingId) => void unmerge.open(mappingId)}
      />

      <ConfirmRemoveFromLibraryDialog
        open={confirmingDetailRemove}
        mangaTitle={manga.canonicalTitle}
        isRemoving={isLibraryPending}
        onOpenChange={setConfirmingDetailRemove}
        onConfirm={() => {
          setConfirmingDetailRemove(false);
          props.onRemoveFromLibrary?.();
        }}
      />

      <StickyContinueCta props={props} view={view} open={showStickyCta} />

      <MangaDialogsHost
        props={props}
        view={view}
        unmerge={unmerge}
        coverDialogOpen={coverDialogOpen}
        setCoverDialogOpen={setCoverDialogOpen}
      />
    </section>
  );
}

/**
 * The header's own boxes before there is a title, laid out by the same rules as the loaded
 * header: the side-by-side cover (112px on a phone, the container's larger size beyond),
 * Back over the title in the summary column, then the actions row. Back is a real button in
 * both states, so it never moves when the title arrives.
 */
function MangaDetailLoading({ onBack }: { readonly onBack: (() => void) | undefined }) {
  const { t } = useLingui();
  return (
    <section
      aria-label={t({ id: 'detail.label', message: 'Manga details' })}
      aria-busy="true"
      className="@container flex flex-col gap-4"
    >
      <div data-detail-header className="flex flex-row items-start gap-3 @2xl:gap-6">
        <div
          data-detail-cover=""
          className="w-28 shrink-0 self-start overflow-hidden rounded-box bg-muted @2xl:w-48"
        >
          <Skeleton className="aspect-3/4 w-full" />
        </div>
        <div data-page-header className="flex min-w-0 flex-1 flex-col gap-2">
          {onBack !== undefined ? (
            <Button type="button" variant="ghost" size="sm" className="self-start" onClick={onBack}>
              <ArrowLeft aria-hidden />
              {t({ id: 'setup.back', message: 'Back' })}
            </Button>
          ) : null}
          <div className="type-title">
            <Skeleton className="h-lh w-56 max-w-full" />
          </div>
          <Skeleton className="h-5 w-32" />
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-6 w-20" />
          </div>
        </div>
      </div>
      <div data-detail-actions="" className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-10 w-44" />
        <Skeleton className="h-10 w-36" />
        <Skeleton className="size-10" />
      </div>
      <LoadingState type="list" count={4} />
    </section>
  );
}

/** The page's states before there is a title to show: a failure, or not found. */
function MangaDetailStatus({ props }: { readonly props: MangaDetailPageProps }) {
  const { t } = useLingui();
  if (props.isError) {
    return (
      <ErrorState
        title={t({ id: 'detail.loadError', message: 'Could not load manga' })}
        message={t({
          id: 'library.localLoadError',
          message: 'Local data failed to load. Try again in a moment.',
        })}
        {...(props.onRetry === undefined ? {} : { onRetry: props.onRetry })}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      />
    );
  }

  // Nothing is saved locally and the source failed: retryable, unlike a missing title.
  if (props.sourceError !== undefined) {
    return (
      <ErrorState
        title={t({ id: 'detail.loadSourceError', message: 'Could not load this title' })}
        message={props.sourceError}
        {...(props.onRetrySource === undefined ? {} : { onRetry: props.onRetrySource })}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      />
    );
  }

  return (
    <EmptyState
      type="manga-not-found"
      {...(props.onBack === undefined
        ? {}
        : {
            action: {
              label: t({ id: 'detail.goBack', message: 'Go Back' }),
              onClick: props.onBack,
            },
          })}
    />
  );
}

export function MangaDetailPage(props: MangaDetailPageProps) {
  return (
    <LocaleScope>
      <MangaDetailPageContent {...props} />
    </LocaleScope>
  );
}

function MangaDetailPageContent(props: MangaDetailPageProps) {
  const { t } = useLingui();
  const { data } = props;
  // Every branch keeps the same container, so the content fades in where the skeleton was.
  const revealRef = useSkeletonReveal(props.isLoading);
  if (props.isLoading) {
    return (
      <PageContainer ref={revealRef}>
        <MangaDetailLoading onBack={props.onBack} />
      </PageContainer>
    );
  }
  if (props.isError || data === undefined || data === null) {
    return (
      <PageContainer ref={revealRef}>
        <section aria-label={t({ id: 'detail.label', message: 'Manga details' })}>
          <MangaDetailStatus props={props} />
        </section>
      </PageContainer>
    );
  }

  return (
    <PageContainer ref={revealRef}>
      <MangaDetailContent {...props} data={data} />
    </PageContainer>
  );
}
