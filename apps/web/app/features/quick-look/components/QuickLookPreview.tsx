import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  Badge,
  Button,
  Fact,
  FactList,
  Progress,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from '@app/design-system';
import { Select } from '@/components/LocalizedChrome';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { CachedMangaCardCover } from '@/components/manga/CachedCoverImage.js';
import {
  contentSelectionLanguages,
  humanizeProviderId,
  providerDisplayName,
  releaseLanguageOrder,
  type ChapterId,
  type LibraryEntry,
  type LibraryStatus,
  type MangaIdentity,
  type MangaStatus,
} from '@app/shared';
import { Check, Download, Heart, Play } from '@app/design-system/icons';
import type { ChapterDownloadState } from '@/features/downloads/types.js';
import type { MangaDetailData } from '@/features/library/types.js';
import { chaptersForMapping, chaptersInLanguages } from '@/features/library/chapter-list.js';
import {
  chapterRows,
  firstChapterRow,
  summarizeOfflineRows,
  type ChapterRow,
} from '@/features/library/chapter-rows.js';
import { LIBRARY_STATUS_ENTRIES, localizeLibraryStatus } from '@/features/library/status-labels.js';

export type QuickLookDetailsState = 'loading' | 'error' | 'ready';

export interface QuickLookPreviewProps {
  readonly manga: MangaIdentity | undefined;
  readonly detail: MangaDetailData | null;
  readonly detailsState: QuickLookDetailsState;
  readonly downloads: readonly ChapterDownloadState[] | undefined;
  readonly downloadsError: boolean;
  readonly sourceLabels?: Readonly<Record<string, string>> | undefined;
  readonly isAddPending: boolean;
  readonly isStatusPending: boolean;
  readonly onStatusChange: (status: LibraryStatus) => void;
  readonly onAddToLibrary: () => void;
  readonly onOpenChapter?: ((chapterId: ChapterId) => void) | undefined;
  readonly onOpenDetails: () => void;
  readonly onRetry: () => void;
}

function publicationStatus(status: MangaStatus, i18n: I18n): string | undefined {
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

function readingMappingId(manga: MangaIdentity, detail: MangaDetailData | null) {
  return (
    detail?.libraryEntry?.activeProviderMappingId ??
    manga.preferredChapterSourceId ??
    manga.defaultProviderMappingId
  );
}

/** The title's chapters as its own page lists them: its source and languages, one per number. */
function quickLookRows(
  detail: MangaDetailData | null,
  downloads: readonly ChapterDownloadState[] | undefined,
  languageOrder: readonly string[],
): readonly ChapterRow[] {
  if (detail === null) return [];
  const { manga } = detail;
  const languages =
    manga.chapterSelection === undefined
      ? undefined
      : contentSelectionLanguages(manga.chapterSelection);
  const listed = chaptersInLanguages(
    chaptersForMapping(detail.chapters, readingMappingId(manga, detail)),
    languages,
  );
  return chapterRows(listed.length > 0 ? listed : detail.chapters, {
    savedChapters: detail.chapters,
    languages: languageOrder,
    readStates: detail.readStates,
    downloads,
  });
}

function sourceNameFor(
  manga: MangaIdentity,
  detail: MangaDetailData | null,
  sourceLabels: Readonly<Record<string, string>> | undefined,
): string | undefined {
  const mappingId = readingMappingId(manga, detail);
  const mapping =
    manga.providerMappings.find((candidate) => candidate.id === mappingId) ??
    manga.providerMappings[0];
  if (mapping === undefined) return undefined;
  return (
    providerDisplayName(mapping.providerId, sourceLabels) ?? humanizeProviderId(mapping.providerId)
  );
}

function latestRows(rows: readonly ChapterRow[]): readonly ChapterRow[] {
  return [...rows]
    .sort(
      ({ chapter: left }, { chapter: right }) =>
        right.index - left.index || right.id.localeCompare(left.id),
    )
    .slice(0, 3);
}

function progressPercentOf(
  detail: MangaDetailData | null,
  rows: readonly ChapterRow[],
): number | undefined {
  if (detail === null) return undefined;
  const entry = detail.libraryEntry;
  if (entry?.progressPercent !== undefined) {
    return Math.round(Math.min(100, Math.max(0, entry.progressPercent)));
  }
  const completed = rows.filter((row) => row.isRead).length;
  if (entry === undefined && completed === 0) return undefined;
  if (rows.length === 0) return 0;
  return Math.round((completed / rows.length) * 100);
}

function formatPeople(people: readonly { readonly name: string }[]): string | undefined {
  if (people.length === 0) return undefined;
  return people.map((person) => person.name).join(', ');
}

function QuickLookLoading() {
  return (
    <div aria-busy="true" data-testid="quick-look-loading" className="flex flex-col gap-4">
      <div className="flex gap-3">
        <Skeleton className="aspect-2/3 w-24 shrink-0" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}

function QuickLookFacts({
  manga,
  detail,
  sourceLabels,
}: {
  readonly manga: MangaIdentity;
  readonly detail: MangaDetailData | null;
  readonly sourceLabels: Readonly<Record<string, string>> | undefined;
}) {
  const { t, i18n } = useLingui();
  const authors = formatPeople(manga.authors);
  const publication = publicationStatus(manga.status, i18n);
  const source = sourceNameFor(manga, detail, sourceLabels);
  const hasFacts = authors !== undefined || publication !== undefined || source !== undefined;
  return (
    <div className="flex items-start gap-3">
      <div className="aspect-2/3 w-24 shrink-0 overflow-hidden rounded-control bg-muted">
        <CachedMangaCardCover manga={manga} className="size-full object-cover" />
      </div>
      {/* Wrapping row, not the two-column grid: beside the cover the facts column is narrow in
          the phone side sheet, where a grid splits values such as "MangaDex" mid-word. */}
      {hasFacts ? (
        <FactList
          layout="row"
          aria-label={t({ id: 'detail.factsLabel', message: 'Manga facts' })}
          className="min-w-0 flex-1"
        >
          {authors !== undefined ? (
            <Fact term={t({ id: 'detail.fact.author', message: 'Author' })}>{authors}</Fact>
          ) : null}
          {publication !== undefined ? (
            <Fact term={t({ id: 'library.statusLabel', message: 'Status' })}>{publication}</Fact>
          ) : null}
          {source !== undefined ? (
            <Fact term={t({ id: 'detail.fact.source', message: 'Shop' })}>{source}</Fact>
          ) : null}
        </FactList>
      ) : null}
    </div>
  );
}

function QuickLookStatusSelect({
  status,
  disabled,
  onStatusChange,
}: {
  readonly status: LibraryStatus;
  readonly disabled: boolean;
  readonly onStatusChange: (status: LibraryStatus) => void;
}) {
  const { t, i18n } = useLingui();
  const label = t({ id: 'detail.readingStatus', message: 'Reading status' });
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="type-label text-muted-foreground">{label}</span>
      <Select
        value={status}
        onValueChange={(value) => {
          const next = LIBRARY_STATUS_ENTRIES.find((option) => option.value === value);
          if (next !== undefined) onStatusChange(next.value);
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

function QuickLookProgress({
  manga,
  entry,
  progressValue,
  count,
}: {
  readonly manga: MangaIdentity;
  readonly entry: LibraryEntry | undefined;
  readonly progressValue: number;
  readonly count: number;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 type-meta text-muted-foreground">
        <span>{t({ id: 'library.percentRead', message: `${progressValue}% read` })}</span>
        {entry !== undefined && count > 0 ? (
          <span>{t({ id: 'library.unreadCount', message: `${count} unread` })}</span>
        ) : null}
      </div>
      <Progress
        size="xs"
        tone="primary"
        value={progressValue}
        aria-label={t({
          id: 'mangaCard.readingProgress',
          message: `${manga.canonicalTitle} reading progress`,
        })}
      />
    </div>
  );
}

interface OfflineStatusProps {
  readonly rows: readonly ChapterRow[];
  readonly isPending: boolean;
  readonly downloadsError: boolean;
}

function OfflineStatus({ rows, isPending, downloadsError }: OfflineStatusProps) {
  const { t } = useLingui();
  if (downloadsError) {
    return (
      <p role="alert" className="type-meta text-destructive">
        {t({ id: 'quickLook.offline.error', message: 'Couldn’t check offline status.' })}
      </p>
    );
  }
  // No local chapters yet: offline availability is unknown, not "not offline".
  if (rows.length === 0) return null;
  if (isPending) return <Skeleton className="h-4 w-28" />;
  const summary = summarizeOfflineRows(rows);
  const offlineChapters = summary.offlineChapters;
  const totalChapters = summary.totalChapters;
  const failedChapters = summary.failedChapters;
  const complete = summary.state === 'complete';
  const partial = summary.state === 'partial';
  const badgeLabel = complete
    ? t({ id: 'mangaCard.offline', message: 'Offline' })
    : partial
      ? t({ id: 'quickLook.offline.partial', message: 'Partially offline' })
      : t({ id: 'quickLook.offline.none', message: 'Not offline' });
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          as="span"
          variant={complete || partial ? 'secondary' : 'outline'}
          {...(complete || partial ? { icon: <Download aria-hidden="true" /> } : {})}
        >
          {badgeLabel}
        </Badge>
        {complete || partial ? (
          <span className="type-meta tabular-nums text-muted-foreground">
            {t({
              id: 'quickLook.offline.progress',
              comment: 'Offline chapters over the title chapter total.',
              message: plural(totalChapters, {
                one: `${offlineChapters} of # chapter offline`,
                other: `${offlineChapters} of # chapters offline`,
              }),
            })}
          </span>
        ) : null}
      </div>
      {failedChapters > 0 ? (
        <p className="type-meta text-destructive">
          {t({
            id: 'quickLook.offline.failed',
            comment: 'Failed chapter downloads; the count leads the phrase.',
            message: plural(failedChapters, {
              one: '# chapter failed to download',
              other: '# chapters failed to download',
            }),
          })}
        </p>
      ) : null}
    </div>
  );
}

function QuickLookActions({
  entry,
  continueChapterId,
  isContinue,
  isAddPending,
  onOpenChapter,
  onAddToLibrary,
  onOpenDetails,
}: {
  readonly entry: LibraryEntry | undefined;
  readonly continueChapterId: ChapterId | undefined;
  readonly isContinue: boolean;
  readonly isAddPending: boolean;
  readonly onOpenChapter: ((chapterId: ChapterId) => void) | undefined;
  readonly onAddToLibrary: () => void;
  readonly onOpenDetails: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2">
      {continueChapterId !== undefined ? (
        <Button
          type="button"
          className="w-full"
          disabled={onOpenChapter === undefined}
          onClick={() => onOpenChapter?.(continueChapterId)}
        >
          <Play aria-hidden="true" />
          {isContinue
            ? t({ id: 'library.continue.action', message: 'Continue' })
            : t({ id: 'detail.startReading', message: 'Start reading' })}
        </Button>
      ) : null}
      {entry === undefined ? (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={isAddPending}
          onClick={onAddToLibrary}
        >
          <Heart aria-hidden="true" />
          {isAddPending
            ? t({ id: 'quickLook.adding', message: 'Adding…' })
            : t({ id: 'discover.addToLibrary', message: 'Add to library' })}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={onOpenDetails}
      >
        {t({ id: 'quickLook.openDetails', message: 'Open details' })}
      </Button>
    </div>
  );
}

function LatestChapters({
  rows,
  onOpenChapter,
}: {
  readonly rows: readonly ChapterRow[];
  readonly onOpenChapter: ((chapterId: ChapterId) => void) | undefined;
}) {
  const { t } = useLingui();
  const latest = latestRows(rows);
  const heading = t({ id: 'quickLook.latestChapters', message: 'Latest chapters' });
  return (
    <section aria-label={heading} className="flex flex-col gap-2">
      <h3 className="type-label text-muted-foreground">{heading}</h3>
      {latest.length === 0 ? (
        <p className="type-body text-muted-foreground">
          {t({ id: 'quickLook.noChaptersYet', message: 'No chapters saved yet.' })}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {latest.map(({ chapter, isRead: read }) => {
            return (
              <li key={chapter.id} className="min-w-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-9 w-full justify-between gap-2 py-1.5 text-start"
                  disabled={onOpenChapter === undefined}
                  aria-label={t({ id: 'chapters.open', message: `Open ${chapter.title}` })}
                  onClick={() => onOpenChapter?.(chapter.id)}
                >
                  <span className="min-w-0 truncate type-label">{chapter.title}</span>
                  <Badge
                    as="span"
                    size="meta"
                    variant={read ? 'secondary' : 'outline'}
                    {...(read ? { icon: <Check aria-hidden="true" /> } : {})}
                  >
                    {read
                      ? t({ id: 'chapters.read', message: 'Read' })
                      : t({ id: 'chapters.unread', message: 'Unread' })}
                  </Badge>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

interface QuickLookDetailsProps {
  readonly manga: MangaIdentity;
  readonly detail: MangaDetailData | null;
  readonly downloads: readonly ChapterDownloadState[] | undefined;
  readonly downloadsError: boolean;
  readonly sourceLabels?: Readonly<Record<string, string>> | undefined;
  readonly isAddPending: boolean;
  readonly isStatusPending: boolean;
  readonly onStatusChange: (status: LibraryStatus) => void;
  readonly onAddToLibrary: () => void;
  readonly onOpenChapter?: ((chapterId: ChapterId) => void) | undefined;
  readonly onOpenDetails: () => void;
}

function QuickLookDetails({
  manga,
  detail,
  downloads,
  downloadsError,
  sourceLabels,
  isAddPending,
  isStatusPending,
  onStatusChange,
  onAddToLibrary,
  onOpenChapter,
  onOpenDetails,
}: QuickLookDetailsProps) {
  const { t, i18n } = useLingui();
  const entry = detail?.libraryEntry;
  const languageOrder = releaseLanguageOrder(detail?.chosenLanguages, i18n.locale);
  const rows = quickLookRows(detail, downloads, languageOrder);
  const progressValue = progressPercentOf(detail, rows);
  const count = entry?.unreadCount ?? 0;
  const continueChapterId =
    entry?.lastReadChapterId ?? firstChapterRow(rows, languageOrder)?.chapter.id;
  return (
    <div className="flex flex-col gap-4">
      <QuickLookFacts manga={manga} detail={detail} sourceLabels={sourceLabels} />
      {detail === null ? (
        <p className="type-body text-muted-foreground">
          {t({
            id: 'quickLook.localDataAfterAdd',
            message: 'Chapters, progress and offline availability appear after you add this title.',
          })}
        </p>
      ) : (
        <>
          {entry !== undefined ? (
            <QuickLookStatusSelect
              status={entry.status}
              disabled={isStatusPending}
              onStatusChange={onStatusChange}
            />
          ) : null}
          {progressValue !== undefined ? (
            <QuickLookProgress
              manga={manga}
              entry={entry}
              progressValue={progressValue}
              count={count}
            />
          ) : null}
          <OfflineStatus
            rows={rows}
            isPending={downloads === undefined}
            downloadsError={downloadsError}
          />
        </>
      )}
      <QuickLookActions
        entry={entry}
        continueChapterId={continueChapterId}
        isContinue={entry?.lastReadChapterId !== undefined}
        isAddPending={isAddPending}
        onOpenChapter={onOpenChapter}
        onAddToLibrary={onAddToLibrary}
        onOpenDetails={onOpenDetails}
      />
      {detail !== null ? <LatestChapters rows={rows} onOpenChapter={onOpenChapter} /> : null}
    </div>
  );
}

/**
 * The preview body shared by the docked pane and the below-1280 sheet: cover, facts,
 * library status, progress, offline state, actions and the three latest chapters.
 */
export function QuickLookPreview({
  manga,
  detail,
  detailsState,
  downloads,
  downloadsError,
  sourceLabels,
  isAddPending,
  isStatusPending,
  onStatusChange,
  onAddToLibrary,
  onOpenChapter,
  onOpenDetails,
  onRetry,
}: QuickLookPreviewProps) {
  const { t } = useLingui();
  if (detailsState === 'loading') return <QuickLookLoading />;
  if (detailsState === 'error') {
    return (
      <ErrorState
        title={t({ id: 'quickLook.loadError', message: 'Couldn’t load preview' })}
        message={t({
          id: 'quickLook.loadErrorMessage',
          message: 'Local data for this title failed to load. Try again.',
        })}
        onRetry={onRetry}
      />
    );
  }
  if (manga === undefined) return <EmptyState type="manga-not-found" />;
  return (
    <QuickLookDetails
      manga={manga}
      detail={detail}
      downloads={downloads}
      downloadsError={downloadsError}
      sourceLabels={sourceLabels}
      isAddPending={isAddPending}
      isStatusPending={isStatusPending}
      onStatusChange={onStatusChange}
      onAddToLibrary={onAddToLibrary}
      onOpenChapter={onOpenChapter}
      onOpenDetails={onOpenDetails}
    />
  );
}
