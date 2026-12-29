import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useId, useMemo } from 'react';
import { LocaleScope } from '@/i18n/LocaleScope';
import { Badge, Button, cn, ListRow, Rail, RailItem } from '@app/design-system';
import { CachedMangaCardCover } from '@/components/manga/CachedCoverImage.js';
import { createTouchTapGuard } from '@/lib/touch-tap-guard.js';
import { ResultCard } from '@/features/search/components/ResultCard.js';
import type { ChapterId, LibraryEntryId, MangaId, MangaIdentity } from '@app/shared';
import { humanizeProviderId, providerDisplayName } from '@app/shared';
import { RefreshCw } from 'lucide-react';
import type { LibraryOverviewData, LibraryOverviewItem } from '../fetch-library-overview.js';
import type { LibraryUpdateItem, LibraryUpdateReport } from '../update-queue.js';
import { checkedLabel, isProblem, summarize } from '../update-labels.js';
import { ContinueCard } from './ContinueCard.js';
import { TitlePress, type TitleAction } from './TitlePress.js';
import { ChooseAnotherSourceButton, NoAlternateSourceHint } from './SourceSwitchControls.js';

export interface ReadingShelfProps {
  readonly overview: LibraryOverviewData;
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onCardAction?: TitleAction | undefined;
  readonly onResume: (chapterId: ChapterId) => void;
  /** Opens a title's first unread chapter. */
  readonly onStart: (mangaId: MangaId) => void;
}

/**
 * The first shelf: the one title to read now. That is the last one read, under "Continue reading",
 * or else the newest unread one, whose button already says "Start reading". With neither there is
 * no shelf.
 */
export function ReadingShelf(props: ReadingShelfProps) {
  return (
    <LocaleScope>
      <LocalizedReadingShelf {...props} />
    </LocaleScope>
  );
}

function LocalizedReadingShelf({
  overview,
  onOpenManga,
  onCardAction,
  onResume,
  onStart,
}: ReadingShelfProps) {
  const { t } = useLingui();
  const [resumed] = overview.continueReading;
  const item = resumed ?? overview.startReading?.[0];
  if (item === undefined) return null;
  const heading =
    resumed === undefined
      ? t({
          id: 'library.startReading',
          comment: 'Button that opens the first unread chapter.',
          message: 'Start reading',
        })
      : t({
          id: 'library.continueReading',
          comment: 'Library shelf heading and button: the title in progress.',
          message: 'Continue reading',
        });
  return (
    <section aria-label={heading} className="flex w-full min-w-0 flex-col gap-3">
      {resumed === undefined ? null : <h2 className="type-shelf">{heading}</h2>}
      <ContinueCard
        item={item}
        onOpenManga={onOpenManga}
        onCardAction={onCardAction}
        {...(resumed === undefined ? { onStart } : { onResume })}
      />
    </section>
  );
}

/** New chapters shows this many titles until the page has room for two columns of them. */
const NARROW_ROWS = 3;

export interface NewChaptersShelfProps {
  readonly items: readonly LibraryOverviewItem[];
  readonly onOpenManga: (mangaId: MangaId) => void;
  /** Runs a row's menu actions; omitted (selection mode) leaves rows that only open. */
  readonly onCardAction?: TitleAction | undefined;
}

/**
 * Titles with chapters past the last read one, newest first, one row each. The title in Continue
 * reading is not repeated here.
 */
export function NewChaptersShelf(props: NewChaptersShelfProps) {
  return (
    <LocaleScope>
      <LocalizedNewChaptersShelf {...props} />
    </LocaleScope>
  );
}

function LocalizedNewChaptersShelf({ items, onOpenManga, onCardAction }: NewChaptersShelfProps) {
  const { t } = useLingui();
  if (items.length === 0) return null;
  const heading = t({ id: 'library.updates.newChaptersList', message: 'New chapters' });
  return (
    <section aria-label={heading} className="flex w-full min-w-0 flex-col gap-3">
      <h2 className="type-shelf">{heading}</h2>
      <ul className="grid grid-cols-1 gap-x-10 @min-[1400px]:grid-cols-2">
        {items.map(({ item, latestChapter, unreadCount: count }, index) => (
          <li
            key={item.entry.id}
            className={cn(
              'group relative border-border',
              index === Math.min(items.length, NARROW_ROWS) - 1
                ? 'border-b-0 @min-[1400px]:border-b'
                : 'border-b',
              index >= NARROW_ROWS && 'hidden @min-[1400px]:block',
            )}
          >
            <TitlePress
              manga={item.manga}
              entry={item.entry}
              onOpen={() => onOpenManga(item.manga.id)}
              onAction={onCardAction}
              className="flex w-full items-center gap-3 rounded-control px-1 py-2 transition-colors hover:bg-muted"
            >
              <span className="aspect-2/3 row-cover shrink-0 overflow-hidden rounded-control border border-border bg-muted">
                <CachedMangaCardCover manga={item.manga} className="size-full object-cover" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate type-news font-medium">{item.manga.canonicalTitle}</span>
                {latestChapter === undefined ? null : (
                  <span className="truncate type-meta text-muted-foreground">
                    {t({
                      id: 'releaseRadar.chapterFallback',
                      message: `Chapter ${latestChapter.index}`,
                    })}
                  </span>
                )}
              </span>
              <span className="type-count shrink-0 rounded-badge bg-primary px-1.75 py-0.5 text-primary-foreground">
                <span aria-hidden>+{count}</span>
                <span className="sr-only">
                  {t({ id: 'library.unreadCount', message: `${count} unread` })}
                </span>
              </span>
            </TitlePress>
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface SimilarShelfProps {
  readonly items: readonly MangaIdentity[];
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onCardAction?: ((manga: MangaIdentity, action: string) => void) | undefined;
  readonly onSeeAll: () => void;
}

/** Titles to try next, from the only saved one's source, so a library of one still leads somewhere. */
export function SimilarShelf(props: SimilarShelfProps) {
  return (
    <LocaleScope>
      <LocalizedSimilarShelf {...props} />
    </LocaleScope>
  );
}

function LocalizedSimilarShelf({ items, onOpenManga, onCardAction, onSeeAll }: SimilarShelfProps) {
  const { t } = useLingui();
  const headingId = useId();
  if (items.length === 0) return null;
  const heading = t({
    id: 'library.similar',
    comment: 'Library shelf heading: titles to try while only one is saved.',
    message: 'You might like',
  });
  return (
    <section aria-label={heading} className="flex flex-col gap-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 id={headingId} className="type-shelf min-w-0 truncate">
          {heading}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-me-3 shrink-0"
          onClick={onSeeAll}
        >
          {t({ id: 'discover.seeAll', message: 'See all' })}
        </Button>
      </div>
      <Rail labelledBy={headingId} size="cover-sm">
        {items.map((manga) => (
          <RailItem key={manga.id}>
            <ResultCard
              manga={manga}
              density="rail"
              onOpen={() => onOpenManga(manga.id)}
              {...(onCardAction === undefined
                ? {}
                : { onAction: (action: string) => onCardAction(manga, action) })}
            />
          </RailItem>
        ))}
      </Rail>
    </section>
  );
}

export interface LibraryUpdatesControl {
  readonly status: 'idle' | 'running';
  readonly report: LibraryUpdateReport | undefined;
  readonly onCheck: () => void;
  readonly onCancel: () => void;
  /** Runs the check again for the given titles only. */
  readonly onRetry: (entryIds: readonly LibraryEntryId[]) => void;
  /** Drops the last report from the settings row and the panel. */
  readonly onClearReport: () => void;
  /** Opens the durable updates inbox when the host route provides one. */
  readonly onOpenUpdates?: (() => void) | undefined;
}

/** The latest unread chapter per entry, for the digest's "Read Ch. …" actions. */
interface DigestChapterRef {
  readonly chapterId: ChapterId;
  readonly chapterTitle: string;
}

export interface UpdateDigestProps {
  readonly updates: LibraryUpdatesControl;
  /** A check needs the database. */
  readonly disabled?: boolean;
  /** Registered provider names keyed by provider id, for the failure rows. */
  readonly providerLabels?: Readonly<Record<string, string>>;
  /** Opens a digest title's page from its row. */
  readonly onOpenManga?: ((mangaId: MangaId) => void) | undefined;
  /** Resumes a digest title's latest chapter from its row action. */
  readonly onOpenChapter?: ((chapterId: ChapterId) => void) | undefined;
  /** Latest unread chapter per entry, keyed by library entry id. */
  readonly digestChapters?: ReadonlyMap<LibraryEntryId, DigestChapterRef> | undefined;
  /** Hands a failing title to the migration flow with its source provider preselected. */
  readonly onChooseAnotherSource?: ((item: LibraryUpdateItem) => void) | undefined;
  /** Whether another installed, enabled provider can receive a failing title. */
  readonly canChooseAnotherSource?:
    | ((providerId: LibraryUpdateItem['providerId']) => boolean)
    | undefined;
  /** Opens Extensions so the user can install or enable another provider. */
  readonly onManageProviders?: (() => void) | undefined;
}

/** A failure row names the provider it asked, never its raw id. */
function failureSource(
  providerId: string | undefined,
  providerLabels: Readonly<Record<string, string>> | undefined,
  i18n: I18n,
): string {
  if (providerId === undefined) {
    return i18n._(msg({ id: 'library.updates.noProviderSource', message: 'No shop linked' }));
  }
  return providerDisplayName(providerId, providerLabels) ?? humanizeProviderId(providerId);
}

function DigestFailuresList({
  problems,
  running,
  providerLabels,
  onRetry,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: {
  readonly problems: readonly LibraryUpdateItem[];
  readonly running: boolean;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly onRetry: LibraryUpdatesControl['onRetry'];
  readonly onChooseAnotherSource?: ((item: LibraryUpdateItem) => void) | undefined;
  readonly canChooseAnotherSource?:
    | ((providerId: LibraryUpdateItem['providerId']) => boolean)
    | undefined;
  readonly onManageProviders?: (() => void) | undefined;
}) {
  const { t, i18n: active } = useLingui();
  const noAlternateId = useId();
  const canSwitch = (item: LibraryUpdateItem): boolean =>
    item.providerId !== undefined &&
    (canChooseAnotherSource === undefined || canChooseAnotherSource(item.providerId));
  const showsChooseAction =
    onChooseAnotherSource !== undefined && problems.some((item) => item.providerId !== undefined);
  const needsAlternateHint =
    showsChooseAction && problems.some((item) => item.providerId !== undefined && !canSwitch(item));

  return (
    <>
      <ul
        aria-label={t({ id: 'library.updates.failuresList', message: 'Update failures' })}
        className="flex flex-col gap-2"
      >
        {problems.map((item) => (
          <ListRow
            as="li"
            key={item.entryId}
            tone="muted"
            padding="row"
            className="flex flex-wrap items-start justify-between gap-2"
          >
            <div className="min-w-0 flex-1 basis-56">
              <p className="truncate text-sm font-medium">{item.title}</p>
              <p className="text-xs break-words text-muted-foreground">
                {failureSource(item.providerId, providerLabels, active)} ·{' '}
                {item.status === 'skipped'
                  ? t({ id: 'library.updates.skipped', message: 'Skipped' })
                  : t({ id: 'library.updates.failed', message: 'Failed' })}
                {item.reason === undefined ? '' : `: ${item.reason}`}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {item.status === 'failed' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={running}
                  onClick={() => onRetry([item.entryId])}
                >
                  {t({ id: 'sync.retry', message: 'Retry' })}
                </Button>
              ) : null}
              {onChooseAnotherSource !== undefined && item.providerId !== undefined ? (
                <ChooseAnotherSourceButton
                  title={item.title}
                  disabled={running || !canSwitch(item)}
                  ariaDescribedBy={canSwitch(item) ? undefined : noAlternateId}
                  onChoose={() => onChooseAnotherSource(item)}
                />
              ) : null}
            </div>
          </ListRow>
        ))}
      </ul>
      {needsAlternateHint ? (
        <NoAlternateSourceHint id={noAlternateId} onManageProviders={onManageProviders} />
      ) : null}
    </>
  );
}

/** The digest itself: status line, new-chapter titles, failures and the check actions. */
export function DigestBody({
  updates,
  disabled = false,
  providerLabels,
  onOpenManga,
  onOpenChapter,
  digestChapters,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: UpdateDigestProps) {
  const { t, i18n: active } = useLingui();
  const tapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const { report, status, onCheck, onCancel, onRetry, onClearReport, onOpenUpdates } = updates;
  const running = status === 'running';
  const problems = (report?.items ?? []).filter(isProblem);
  const failed = problems.filter((item) => item.status === 'failed');
  const fresh = (report?.items ?? []).filter((item) => item.newChapterCount > 0);
  const checked = checkedLabel(report, running, active);

  return (
    <>
      <div className="flex flex-col gap-1">
        <output aria-live="polite" className="block text-sm text-muted-foreground">
          {summarize(report, running, active)}
          {checked === undefined ? null : ` · ${checked}`}
        </output>
      </div>

      {fresh.length > 0 ? (
        <ul
          aria-label={t({ id: 'library.updates.newChaptersList', message: 'New chapters' })}
          className="flex flex-col divide-y divide-border"
        >
          {fresh.map((item) => {
            const chapter = digestChapters?.get(item.entryId);
            return (
              <li key={item.entryId} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  {onOpenManga === undefined ? (
                    <p className="truncate type-label">{item.title}</p>
                  ) : (
                    <button
                      type="button"
                      className="touch-manipulation w-full truncate text-left type-label focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                      {...tapGuard.handlers}
                      onClick={(event) => {
                        if (!tapGuard.shouldSuppressClick(event)) onOpenManga(item.mangaId);
                      }}
                    >
                      {item.title}
                    </button>
                  )}
                  <p className="truncate type-meta text-muted-foreground">
                    {chapter?.chapterTitle ??
                      t({
                        id: 'library.updates.newChaptersCount',
                        message: plural(item.newChapterCount, {
                          one: '# new chapter',
                          other: '# new chapters',
                        }),
                      })}
                  </p>
                </div>
                <Badge as="span">
                  {t({
                    id: 'library.updates.newBadge',
                    comment: 'Badge on a new-chapter digest row.',
                    message: `${item.newChapterCount} new`,
                  })}
                </Badge>
                {chapter !== undefined && onOpenChapter !== undefined ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    aria-label={t({
                      id: 'library.updates.readChapterAria',
                      comment: 'Read button accessible name; chapter title then manga title.',
                      message: `Read ${chapter.chapterTitle} of ${item.title}`,
                    })}
                    onClick={() => onOpenChapter(chapter.chapterId)}
                  >
                    {t({
                      id: 'library.updates.readChapter',
                      comment: 'Read button label; chapter title follows.',
                      message: `Read ${chapter.chapterTitle}`,
                    })}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {problems.length > 0 ? (
        <DigestFailuresList
          problems={problems}
          running={running}
          providerLabels={providerLabels}
          onRetry={onRetry}
          onChooseAnotherSource={onChooseAnotherSource}
          canChooseAnotherSource={canChooseAnotherSource}
          onManageProviders={onManageProviders}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {onOpenUpdates === undefined ? null : (
          <Button type="button" size="sm" variant="outline" onClick={onOpenUpdates}>
            {t({ id: 'releaseRadar.openInbox', message: 'Open updates' })}
          </Button>
        )}
        {running ? (
          <Button type="button" size="sm" variant="outline" onClick={onCancel}>
            {t({ id: 'library.updates.cancel', message: 'Cancel updates' })}
          </Button>
        ) : null}
        {!running && failed.length > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onRetry(failed.map((item) => item.entryId))}
          >
            {t({ id: 'library.updates.retryFailed', message: 'Retry failed' })}
          </Button>
        ) : null}
        {!running && report !== undefined ? (
          <Button type="button" size="sm" variant="ghost" onClick={onClearReport}>
            {t({ id: 'library.updates.clearReport', message: 'Clear report' })}
          </Button>
        ) : null}
        <Button type="button" size="sm" onClick={onCheck} disabled={running || disabled}>
          <RefreshCw aria-hidden className="size-4" />
          {t({ id: 'library.updates.check', message: 'Check for updates' })}
        </Button>
      </div>
    </>
  );
}

/** The last check in full: what is new, what failed and what to do about it. */
export function UpdateDigest(props: UpdateDigestProps) {
  return (
    <LocaleScope>
      <DigestBody {...props} />
    </LocaleScope>
  );
}
