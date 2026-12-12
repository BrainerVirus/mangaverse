import { compareCategories } from '@/i18n/formatters';
import { formatters } from '@/i18n/formatters';
import { useId, useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  CoverGlow,
  EmptyState,
  ExpandableText,
  ErrorState,
  LoadingState,
  Skeleton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  PageContainer,
  PageHeader,
} from '@app/design-system';
import { ArrowLeft } from 'lucide-react';
import { useSkeletonReveal } from '@app/design-system/motion';
import { CachedCoverImage } from '@/components/manga/CachedCoverImage.js';
import { getDefaultProviderId, useCoverObjectUrl } from '@app/cache';
import {
  LIBRARY_STATUS_OPTIONS,
  getMangaCoverUrl,
  libraryStatusLabel,
  mangaStatusLabel,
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
  type ProviderMappingId,
  type TrackingLink,
} from '@app/shared';
import {
  ArrowRightLeft,
  ExternalLink,
  Heart,
  Image,
  Library,
  Play,
  Settings,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { chaptersForMapping } from '../chapter-list.js';
import { userFailureMessage } from '../failure-message.js';
import type { MangaDetailData } from '../types.js';
import type {
  ChapterDownloadState,
  DownloadCommand,
  DownloadProgress,
} from '@/features/downloads/types.js';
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

/** Stored enums (`ongoing`, `suggestive`) read as sentence labels, not raw data. */
function sentenceLabel(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** One fact: the label and its value on one line, wrapping under it when the value is long. */
function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <dt className="font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function formatPeople(names: readonly { name: string }[]): string | undefined {
  if (names.length === 0) return undefined;
  return names.map((person) => person.name).join(', ');
}

interface LibraryActionProps {
  libraryEntry: MangaDetailData['libraryEntry'];
  mangaTitle: string;
  onAddToLibrary: (() => void) | undefined;
  onRemoveFromLibrary: (() => void) | undefined;
  onToggleFavorite: (() => void) | undefined;
  isLibraryActionPending: boolean;
}

function LibraryActions({
  libraryEntry,
  mangaTitle,
  onAddToLibrary,
  onRemoveFromLibrary,
  onToggleFavorite,
  isLibraryActionPending,
}: LibraryActionProps) {
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const inLibrary = libraryEntry !== undefined;
  const isFavorite = libraryEntry?.favorite === true;

  return (
    <div className="flex flex-wrap gap-3">
      {!inLibrary && onAddToLibrary !== undefined ? (
        <Button
          type="button"
          variant="outline"
          disabled={isLibraryActionPending}
          onClick={onAddToLibrary}
        >
          <Library aria-hidden className="size-4" />
          Add to library
        </Button>
      ) : null}

      {inLibrary && onToggleFavorite !== undefined ? (
        <Button
          type="button"
          variant="outline"
          disabled={isLibraryActionPending}
          onClick={onToggleFavorite}
          aria-pressed={isFavorite}
        >
          <Heart aria-hidden className={`size-4 ${isFavorite ? 'fill-current' : ''}`} />
          {isFavorite ? 'Favorited' : 'Favorite'}
        </Button>
      ) : null}

      {inLibrary && onRemoveFromLibrary !== undefined ? (
        <>
          <Button
            type="button"
            variant="ghost"
            disabled={isLibraryActionPending}
            onClick={() => setConfirmingRemove(true)}
          >
            <Trash2 aria-hidden className="size-4" />
            Remove from library
          </Button>
          <ConfirmRemoveFromLibraryDialog
            open={confirmingRemove}
            mangaTitle={mangaTitle}
            isRemoving={isLibraryActionPending}
            onOpenChange={setConfirmingRemove}
            onConfirm={() => {
              setConfirmingRemove(false);
              onRemoveFromLibrary();
            }}
          />
        </>
      ) : null}
    </div>
  );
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
  const [error, setError] = useState<string | undefined>();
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
      setError(userFailureMessage(caught, 'Could not update categories.'));
    });
  }

  return (
    <fieldset className="flex flex-col gap-2" aria-label="Categories">
      <legend className="text-sm font-medium text-muted-foreground">Categories</legend>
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
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-muted-foreground">Reading status</span>
      <Select
        value={status}
        onValueChange={(value) => {
          const next = LIBRARY_STATUS_OPTIONS.find((option) => option.value === value);
          if (next !== undefined) onChange(next.value);
        }}
      >
        <SelectTrigger className="h-9 w-40" aria-label="Reading status" disabled={disabled}>
          <SelectValue placeholder={libraryStatusLabel(status)} />
        </SelectTrigger>
        <SelectContent>
          {LIBRARY_STATUS_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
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
}

function latestChapter(chapters: readonly Chapter[]): Chapter | undefined {
  return chapters.reduce<Chapter | undefined>(
    (best, chapter) => (best === undefined || chapter.index > best.index ? chapter : best),
    undefined,
  );
}

/**
 * Per-title progress facts. The updated stamp prefers the provider's release
 * date and falls back to the row's `createdAt`: a provider re-check bumps
 * `updatedAt` on unchanged chapters too, so that column would claim a new
 * chapter every check.
 */
function ReadingFacts({ entry, chapters }: ReadingFactsProps) {
  const lastRead = chapters.find((chapter) => chapter.id === entry.lastReadChapterId);
  const newest = latestChapter(chapters);
  const updatedAt = newest?.publishedAt ?? newest?.createdAt;

  return (
    <dl className="grid gap-1.5 text-sm tabular-nums">
      <Fact label="Unread">
        {entry.unreadCount === 1 ? '1 chapter' : `${entry.unreadCount} chapters`}
      </Fact>
      <Fact label="Last read">{lastRead?.title ?? 'Not started'}</Fact>
      {updatedAt !== undefined ? (
        <Fact label="Last updated">
          <time dateTime={updatedAt}>{formatDate(updatedAt)}</time>
        </Fact>
      ) : null}
    </dl>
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
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="font-medium text-muted-foreground">Tracking</dt>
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
                    synced <time dateTime={link.lastSyncedAt}>{formatDate(link.lastSyncedAt)}</time>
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

function MangaSummaryHeader({
  manga,
  inLibrary,
  onBack,
  actions,
}: {
  manga: MangaIdentity;
  inLibrary: boolean;
  onBack: (() => void) | undefined;
  actions: ReactNode;
}) {
  // `unknown` is the absence of a provider status, so it gets no badge.
  const statusLabel = mangaStatusLabel(manga.status);

  return (
    <PageHeader
      title={manga.canonicalTitle}
      {...(manga.alternativeTitles.length === 0
        ? {}
        : { description: manga.alternativeTitles.map((title) => title.value).join(' · ') })}
      {...(onBack === undefined ? {} : { back: { label: 'Back', onClick: onBack } })}
      meta={
        <>
          {statusLabel !== undefined ? (
            <Badge variant="secondary">{sentenceLabel(statusLabel)}</Badge>
          ) : null}
          {manga.contentRating !== 'safe' && manga.contentRating !== 'unknown' ? (
            <Badge variant="destructive">{sentenceLabel(manga.contentRating)}</Badge>
          ) : null}
          {inLibrary ? <Badge variant="outline">In library</Badge> : null}
        </>
      }
      actions={actions}
    />
  );
}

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
      <dl className="grid gap-1.5 text-sm">
        {authors !== undefined ? <Fact label="Author">{authors}</Fact> : null}
        {artists !== undefined ? <Fact label="Artist">{artists}</Fact> : null}
        {sourceName !== undefined ? <Fact label="Source">{sourceName}</Fact> : null}
        {manga.trackingLinks !== undefined && manga.trackingLinks.length > 0 ? (
          <TrackingLinks links={manga.trackingLinks} />
        ) : null}
      </dl>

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

/** A title with no mapping has nothing for the migration page to bind, so it is not a no-op. */
const MIGRATION_UNAVAILABLE_REASON = 'This title has no provider mapping to migrate from.';

function ShortcutActions({
  activeProviderId,
  hasCustomCover,
  onSetCustomCover,
  onOpenMigration,
  onOpenProviderSettings,
  onOpenReaderSettings,
  isCoverActionPending,
}: {
  activeProviderId: string | undefined;
  hasCustomCover: boolean;
  onSetCustomCover: (() => void) | undefined;
  onOpenMigration: ((providerId: string) => void) | undefined;
  onOpenProviderSettings: ((providerId: string) => void) | undefined;
  onOpenReaderSettings: (() => void) | undefined;
  isCoverActionPending: boolean;
}) {
  const migrationReasonId = useId();
  const migrationUnavailable = onOpenMigration !== undefined && activeProviderId === undefined;

  if (
    onSetCustomCover === undefined &&
    onOpenMigration === undefined &&
    onOpenProviderSettings === undefined &&
    onOpenReaderSettings === undefined
  ) {
    return null;
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <fieldset
        aria-label="Title actions"
        className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0"
      >
        {onOpenMigration !== undefined ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={migrationUnavailable}
            {...(migrationUnavailable
              ? { title: MIGRATION_UNAVAILABLE_REASON, 'aria-describedby': migrationReasonId }
              : {})}
            onClick={() => {
              if (activeProviderId !== undefined) onOpenMigration(activeProviderId);
            }}
          >
            <ArrowRightLeft aria-hidden className="size-4" />
            Migrate
          </Button>
        ) : null}
        {onOpenProviderSettings !== undefined && activeProviderId !== undefined ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onOpenProviderSettings(activeProviderId)}
          >
            <Settings aria-hidden className="size-4" />
            Provider settings
          </Button>
        ) : null}
        {onOpenReaderSettings !== undefined ? (
          <Button type="button" size="sm" variant="outline" onClick={onOpenReaderSettings}>
            <SlidersHorizontal aria-hidden className="size-4" />
            Reader settings
          </Button>
        ) : null}
        {onSetCustomCover !== undefined ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isCoverActionPending}
            onClick={onSetCustomCover}
          >
            <Image aria-hidden className="size-4" />
            {hasCustomCover ? 'Change cover' : 'Custom cover'}
          </Button>
        ) : null}
      </fieldset>
      {migrationUnavailable ? (
        <p id={migrationReasonId} className="text-sm text-muted-foreground">
          {MIGRATION_UNAVAILABLE_REASON}
        </p>
      ) : null}
    </div>
  );
}

function ReadingAction({
  chapter,
  isContinue,
  onOpenChapter,
}: {
  chapter: MangaDetailData['chapters'][number] | undefined;
  isContinue: boolean;
  onOpenChapter: (chapterId: ChapterId) => void;
}) {
  if (chapter === undefined) return null;
  return (
    <div className="flex flex-wrap gap-3">
      <Button type="button" data-detail-reading-action="" onClick={() => onOpenChapter(chapter.id)}>
        <Play aria-hidden className="size-4" />
        {isContinue ? 'Continue reading' : 'Start reading'}
      </Button>
    </div>
  );
}

interface SummaryProps {
  data: MangaDetailData;
  activeMapping: MangaProviderMapping | undefined;
  providerLabels: Readonly<Record<string, string>> | undefined;
  continueChapter: MangaDetailData['chapters'][number] | undefined;
  hasLastReadChapter: boolean;
  onOpenChapter: (chapterId: ChapterId) => void;
  onAddToLibrary: (() => void) | undefined;
  onRemoveFromLibrary: (() => void) | undefined;
  onToggleFavorite: (() => void) | undefined;
  onCategoriesChange: ((categoryIds: readonly CategoryId[]) => Promise<void> | void) | undefined;
  onStatusChange: ((status: LibraryStatus) => void) | undefined;
  isLibraryActionPending: boolean;
  onOpenMigration: ((providerId: string) => void) | undefined;
  onOpenProviderSettings: ((providerId: string) => void) | undefined;
  onOpenReaderSettings: (() => void) | undefined;
  onSetCustomCover: (() => void) | undefined;
  hasCustomCover: boolean;
  isCoverActionPending: boolean;
  onBack: (() => void) | undefined;
}

function MangaSummary({
  data,
  activeMapping,
  providerLabels,
  continueChapter,
  hasLastReadChapter,
  onOpenChapter,
  onAddToLibrary,
  onRemoveFromLibrary,
  onToggleFavorite,
  onCategoriesChange,
  onStatusChange,
  isLibraryActionPending,
  onOpenMigration,
  onOpenProviderSettings,
  onOpenReaderSettings,
  onSetCustomCover,
  hasCustomCover,
  isCoverActionPending,
  onBack,
}: SummaryProps) {
  const { manga, libraryEntry, chapters } = data;
  const headerActions = (
    <div data-detail-actions="" className="flex flex-col gap-3">
      <ReadingAction
        chapter={continueChapter}
        isContinue={hasLastReadChapter}
        onOpenChapter={onOpenChapter}
      />
      <LibraryActions
        libraryEntry={libraryEntry}
        mangaTitle={manga.canonicalTitle}
        onAddToLibrary={onAddToLibrary}
        onRemoveFromLibrary={onRemoveFromLibrary}
        onToggleFavorite={onToggleFavorite}
        isLibraryActionPending={isLibraryActionPending}
      />
    </div>
  );

  return (
    <div data-detail-summary="" className="relative isolate flex min-w-0 flex-1 flex-col gap-4">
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
        inLibrary={libraryEntry !== undefined}
        onBack={onBack}
        actions={headerActions}
      />
      <MangaFacts manga={manga} activeMapping={activeMapping} providerLabels={providerLabels} />
      {libraryEntry !== undefined ? (
        <ReadingFacts entry={libraryEntry} chapters={chapters} />
      ) : null}

      {libraryEntry !== undefined && onStatusChange !== undefined ? (
        <LibraryStatusPicker
          status={libraryEntry.status}
          disabled={isLibraryActionPending}
          onChange={onStatusChange}
        />
      ) : null}

      <ShortcutActions
        activeProviderId={activeMapping === undefined ? undefined : activeMapping.providerId}
        hasCustomCover={hasCustomCover}
        onSetCustomCover={onSetCustomCover}
        onOpenMigration={onOpenMigration}
        onOpenProviderSettings={onOpenProviderSettings}
        onOpenReaderSettings={onOpenReaderSettings}
        isCoverActionPending={isCoverActionPending}
      />

      {libraryEntry !== undefined && onCategoriesChange !== undefined ? (
        <CategoryEditor
          categories={data.categories ?? []}
          selectedCategoryIds={libraryEntry.categoryIds}
          disabled={isLibraryActionPending}
          onChange={onCategoriesChange}
        />
      ) : null}
    </div>
  );
}
interface MangaDetailView {
  readonly data: MangaDetailData;
  readonly activeMapping?: MangaProviderMapping;
  readonly activeMappingId?: ProviderMappingId;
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
): MangaDetailView {
  const { manga, chapters, libraryEntry } = data;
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
  const lastReadInActive = activeChapters.find(
    (chapter) => chapter.id === libraryEntry?.lastReadChapterId,
  );
  // A migrated mapping may have no local chapters yet; the stored last read
  // still has to open, exactly as it did before the mapping split.
  const lastReadChapter = chapters.find(
    (chapter) => chapter.id === libraryEntry?.lastReadChapterId,
  );
  const continueChapter = lastReadInActive ?? activeChapters[0] ?? lastReadChapter;
  const customCoverUrl = manga.userOverrides?.coverImageUrl;
  const coverUrl = getMangaCoverUrl(manga);

  return {
    data,
    activeChapters,
    ...(activeMapping === undefined ? {} : { activeMapping }),
    ...(activeMappingId === undefined ? {} : { activeMappingId }),
    ...(continueChapter === undefined ? {} : { continueChapter }),
    ...(lastReadChapter === undefined ? {} : { lastReadChapter }),
    ...(customCoverUrl === undefined ? {} : { customCoverUrl }),
    ...(coverUrl === undefined ? {} : { coverUrl }),
  };
}

interface MangaDetailHeaderProps {
  readonly view: MangaDetailView;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly isLibraryActionPending: boolean;
  readonly isCoverActionPending: boolean;
  onBack: (() => void) | undefined;
  onOpenChapter: (chapterId: ChapterId) => void;
  onAddToLibrary: (() => void) | undefined;
  onRemoveFromLibrary: (() => void) | undefined;
  onToggleFavorite: (() => void) | undefined;
  onCategoriesChange: ((categoryIds: readonly CategoryId[]) => Promise<void> | void) | undefined;
  onStatusChange: ((status: LibraryStatus) => void) | undefined;
  onOpenMigration: ((providerId: string) => void) | undefined;
  onOpenProviderSettings: ((providerId: string) => void) | undefined;
  onOpenReaderSettings: (() => void) | undefined;
  onOpenCover: (() => void) | undefined;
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

function MangaDetailHeader({
  view,
  providerLabels,
  isLibraryActionPending,
  isCoverActionPending,
  onBack,
  onOpenChapter,
  onAddToLibrary,
  onRemoveFromLibrary,
  onToggleFavorite,
  onCategoriesChange,
  onStatusChange,
  onOpenMigration,
  onOpenProviderSettings,
  onOpenReaderSettings,
  onOpenCover,
}: MangaDetailHeaderProps) {
  const { data, activeMapping, continueChapter, lastReadChapter, customCoverUrl, coverUrl } = view;
  const coverIsCustom = customCoverUrl !== undefined && customCoverUrl === coverUrl;

  return (
    // Sized by the content column, not the viewport, because the sidebar takes
    // a different share at each width. Back is its own row until the column
    // fits a Back column beside the cover and summary; the cover sits beside
    // the summary only once the summary keeps a readable width. `items-start`
    // keeps the cover from stretching to the summary's height (that stretch
    // painted an empty box under it).
    <div
      data-detail-header
      className="relative isolate flex flex-col gap-4 @5xl:flex-row @5xl:items-start @5xl:gap-6"
    >
      <div className="relative flex min-w-0 flex-1 flex-col gap-6 @2xl:flex-row @2xl:items-start">
        {coverUrl !== undefined ? (
          <div className="relative mx-auto w-40 shrink-0 self-start isolate @2xl:mx-0 @2xl:w-48">
            <MangaCoverGlow
              manga={data.manga}
              remoteUrl={coverUrl}
              {...(coverIsCustom ? { userProvided: true } : {})}
            />
            <div
              data-detail-cover=""
              className="relative overflow-hidden rounded-box bg-muted shadow-xl ring-1 ring-glass-specular ring-inset"
            >
              <CachedCoverImage
                providerId={getDefaultProviderId(data.manga)}
                mangaId={data.manga.id}
                remoteUrl={coverUrl}
                alt={data.manga.canonicalTitle}
                className="aspect-3/4 w-full object-cover"
                {...(coverIsCustom ? { userProvided: true } : {})}
              />
            </div>
          </div>
        ) : null}

        <MangaSummary
          data={data}
          onBack={onBack}
          activeMapping={activeMapping}
          providerLabels={providerLabels}
          continueChapter={continueChapter}
          hasLastReadChapter={lastReadChapter !== undefined}
          onOpenChapter={onOpenChapter}
          onAddToLibrary={onAddToLibrary}
          onRemoveFromLibrary={onRemoveFromLibrary}
          onToggleFavorite={onToggleFavorite}
          onCategoriesChange={onCategoriesChange}
          onStatusChange={onStatusChange}
          isLibraryActionPending={isLibraryActionPending}
          onOpenMigration={onOpenMigration}
          onOpenProviderSettings={onOpenProviderSettings}
          onOpenReaderSettings={onOpenReaderSettings}
          onSetCustomCover={onOpenCover}
          hasCustomCover={customCoverUrl !== undefined}
          isCoverActionPending={isCoverActionPending}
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

  return (
    <MangaChapterList
      chapters={data.chapters}
      {...(data.readStates === undefined ? {} : { readStates: data.readStates })}
      {...(downloads === undefined ? {} : { downloads })}
      {...(downloadProgress === undefined ? {} : { downloadProgress })}
      {...(activeMappingId === undefined ? {} : { mappingId: activeMappingId })}
      {...(lastReadChapterId === undefined ? {} : { lastReadChapterId })}
      isPending={isPending}
      isLoading={isLoading}
      isDownloadPending={isDownloadPending}
      {...(loadError === undefined ? {} : { loadError })}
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
        <MangaRelatedTitles
          heading="Recommendations"
          {...recommendations}
          onOpenManga={openManga}
        />
      )}
      {relatedTitles === undefined ? null : (
        <MangaRelatedTitles heading="Related titles" {...relatedTitles} onOpenManga={openManga} />
      )}
    </>
  );
}

interface DetailHostProps {
  readonly props: MangaDetailPageProps;
  readonly view: MangaDetailView;
}

function MangaHeaderHost({
  props,
  view,
  canSetCover,
  onOpenCover,
}: DetailHostProps & { readonly canSetCover: boolean; onOpenCover: () => void }) {
  return (
    <MangaDetailHeader
      view={view}
      providerLabels={props.providerLabels}
      isLibraryActionPending={props.isLibraryActionPending ?? false}
      isCoverActionPending={props.isCoverActionPending ?? false}
      onBack={props.onBack}
      onOpenChapter={props.onOpenChapter}
      onAddToLibrary={props.onAddToLibrary}
      onRemoveFromLibrary={props.onRemoveFromLibrary}
      onToggleFavorite={props.onToggleFavorite}
      onCategoriesChange={props.onCategoriesChange}
      onStatusChange={props.onStatusChange}
      onOpenMigration={props.onOpenMigration}
      onOpenProviderSettings={props.onOpenProviderSettings}
      onOpenReaderSettings={props.onOpenReaderSettings}
      onOpenCover={canSetCover ? onOpenCover : undefined}
    />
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
      onSelectProvider={props.onSelectProvider === undefined ? undefined : selectProvider}
      onSetDefaultProvider={props.onSetDefaultProvider}
      onSetPreferredChapterSource={props.onSetPreferredChapterSource}
      onRequestUnmerge={canUnmerge ? onRequestUnmerge : undefined}
    />
  );
}

function MangaChaptersHost({ props, view }: DetailHostProps) {
  return (
    <MangaChaptersSection
      view={view}
      isPending={props.isChapterActionPending ?? false}
      isLoading={props.isChaptersLoading ?? false}
      loadError={props.chaptersError}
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

function MangaDuplicatesHost({ props }: { readonly props: MangaDetailPageProps }) {
  return (
    <MangaDuplicatesSection
      currentMangaId={props.mangaId}
      {...(props.providerLabels === undefined ? {} : { providerLabels: props.providerLabels })}
      {...(props.duplicates === undefined ? {} : { state: props.duplicates })}
      isPending={props.isMergePending ?? false}
      {...(props.loadMergePreview === undefined ? {} : { loadPreview: props.loadMergePreview })}
      {...(props.onMerge === undefined ? {} : { onMerge: props.onMerge })}
      {...(props.onMerged === undefined ? {} : { onMerged: props.onMerged })}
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

function MangaDetailContent(props: MangaDetailPageProps & { readonly data: MangaDetailData }) {
  const [viewedMappingId, setViewedMappingId] = useState<ProviderMappingId | null>(null);
  // The optimistic view must not outlive the snapshot it was clicked against:
  // otherwise a later action that changes the active mapping (e.g. "Use for
  // chapters") keeps painting the old one. Reset during render on a new snapshot.
  const [viewedData, setViewedData] = useState(props.data);
  if (viewedData !== props.data) {
    setViewedData(props.data);
    setViewedMappingId(null);
  }
  const [coverDialogOpen, setCoverDialogOpen] = useState(false);
  const unmerge = useUnmergeRequest({
    ...(props.loadUnmergePreview === undefined ? {} : { loadPreview: props.loadUnmergePreview }),
    ...(props.onUnmerge === undefined ? {} : { onUnmerge: props.onUnmerge }),
  });
  const view = buildMangaDetailView(props.data, viewedMappingId);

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

  return (
    <section aria-label="Manga details" className="@container flex flex-col gap-8">
      <MangaHeaderHost
        props={props}
        view={view}
        canSetCover={props.onSetCoverImageUrl !== undefined}
        onOpenCover={() => setCoverDialogOpen(true)}
      />
      <MangaProvidersHost
        props={props}
        view={view}
        selectProvider={selectProvider}
        canUnmerge={canUnmerge}
        onRequestUnmerge={(mappingId) => void unmerge.open(mappingId)}
      />
      <MangaChaptersHost props={props} view={view} />
      <MangaDuplicatesHost props={props} />
      <MangaRelatedSections
        recommendations={props.recommendations}
        relatedTitles={props.relatedTitles}
        onOpenRelatedManga={props.onOpenRelatedManga}
      />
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
 * header: the cover, then the summary column whose `PageHeader` row carries Back over the title
 * on the left and the reading and library actions on the right. Back is never its own cell:
 * that put it somewhere else until the title arrived.
 */
function MangaDetailLoading({ onBack }: { readonly onBack: (() => void) | undefined }) {
  return (
    <section aria-label="Manga details" aria-busy="true" className="@container flex flex-col gap-8">
      <div
        data-detail-header
        className="flex flex-col gap-4 @5xl:flex-row @5xl:items-start @5xl:gap-6"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-6 @2xl:flex-row @2xl:items-start">
          <div className="mx-auto w-40 shrink-0 self-start overflow-hidden rounded-box border border-border bg-muted @2xl:mx-0 @2xl:w-48">
            <Skeleton className="aspect-3/4 w-full" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div data-page-header className="@container">
              <div className="flex flex-col gap-4 @xl:flex-row @xl:flex-wrap @xl:items-end @xl:justify-between">
                <div className="flex min-w-0 flex-col gap-2">
                  {onBack !== undefined ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="-ms-2 w-fit"
                      onClick={onBack}
                    >
                      <ArrowLeft aria-hidden />
                      Back
                    </Button>
                  ) : null}
                  <div className="type-display-lg">
                    <Skeleton className="h-lh w-64 max-w-full" />
                  </div>
                  <Skeleton className="h-5.5 w-24" />
                </div>
                <div className="flex flex-col gap-3 @xl:flex-row @xl:flex-wrap @xl:items-center">
                  <div data-detail-actions="" className="flex flex-col gap-3">
                    <Skeleton data-detail-reading-placeholder="" className="h-10 w-30" />
                    <Skeleton className="h-10 w-36" />
                  </div>
                </div>
              </div>
            </div>
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-full max-w-xl" />
            <div className="flex flex-wrap gap-2">
              <Skeleton className="h-8 w-24" />
              <Skeleton className="h-8 w-36" />
              <Skeleton className="h-8 w-36" />
              <Skeleton className="h-8 w-32" />
            </div>
          </div>
        </div>
      </div>
      <LoadingState type="list" count={4} />
    </section>
  );
}

/** The page's states before there is a title to show: a failure, or not found. */
function MangaDetailStatus({ props }: { readonly props: MangaDetailPageProps }) {
  if (props.isError) {
    return (
      <ErrorState
        title="Could not load manga"
        message="Local data failed to load. Try again in a moment."
        {...(props.onRetry === undefined ? {} : { onRetry: props.onRetry })}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      />
    );
  }

  // Nothing is saved locally and the source failed: retryable, unlike a missing title.
  if (props.sourceError !== undefined) {
    return (
      <ErrorState
        title="Could not load this title"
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
        : { action: { label: 'Go Back', onClick: props.onBack } })}
    />
  );
}

export function MangaDetailPage(props: MangaDetailPageProps) {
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
        <section aria-label="Manga details">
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
