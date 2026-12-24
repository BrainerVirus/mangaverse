import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useId } from 'react';
import { formatters } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Badge,
  Button,
  DividedList,
  ListRow,
  Rail,
  RailItem,
  SectionHeader,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import { SheetContent } from '@/components/LocalizedChrome';
import { CachedMangaCardCover } from '@/components/manga/CachedCoverImage.js';
import { ResultCard } from '@/features/search/components/ResultCard.js';
import type { ChapterId, LibraryEntryId, MangaId, MangaIdentity } from '@app/shared';
import { humanizeProviderId, providerDisplayName } from '@app/shared';
import { ChevronRight, RefreshCw, RotateCw, TriangleAlert } from 'lucide-react';
import type { LibraryOverviewData, LibraryOverviewItem } from '../fetch-library-overview.js';
import type { LibraryUpdateItem, LibraryUpdateReport } from '../update-queue.js';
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
    <section aria-label={heading} className="flex w-full max-w-4xl flex-col gap-3">
      {resumed === undefined ? null : <h2 className="type-heading">{heading}</h2>}
      <ContinueCard
        item={item}
        onOpenManga={onOpenManga}
        onCardAction={onCardAction}
        {...(resumed === undefined ? { onStart } : { onResume })}
      />
    </section>
  );
}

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
    <section aria-label={heading} className="flex w-full max-w-4xl flex-col gap-3">
      <h2 className="type-heading">{heading}</h2>
      <DividedList>
        {items.map(({ item, latestChapter, unreadCount: count }) => (
          <li key={item.entry.id} className="group relative">
            <TitlePress
              manga={item.manga}
              entry={item.entry}
              onOpen={() => onOpenManga(item.manga.id)}
              onAction={onCardAction}
              className="flex w-full items-center gap-3 rounded-control px-1 py-2 transition-colors hover:bg-muted"
            >
              <span className="aspect-2/3 w-11 shrink-0 overflow-hidden rounded-control edge bg-muted shadow-sm">
                <CachedMangaCardCover manga={item.manga} className="size-full object-cover" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate type-label">{item.manga.canonicalTitle}</span>
                {latestChapter === undefined ? null : (
                  <span className="truncate type-meta text-muted-foreground">
                    {t({
                      id: 'releaseRadar.chapterFallback',
                      message: `Chapter ${latestChapter.index}`,
                    })}
                  </span>
                )}
              </span>
              <Badge as="span" size="meta" className="shrink-0">
                <span aria-hidden>+{count}</span>
                <span className="sr-only">
                  {t({ id: 'library.unreadCount', message: `${count} unread` })}
                </span>
              </Badge>
            </TitlePress>
          </li>
        ))}
      </DividedList>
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
    <section aria-label={heading} className="flex flex-col gap-1">
      <SectionHeader
        title={heading}
        id={headingId}
        action={
          <Button type="button" variant="ghost" size="sm" className="-me-3" onClick={onSeeAll}>
            {t({ id: 'discover.seeAll', message: 'See all' })}
          </Button>
        }
      />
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
    return i18n._(msg({ id: 'library.updates.noProviderSource', message: 'No provider source' }));
  }
  return providerDisplayName(providerId, providerLabels) ?? humanizeProviderId(providerId);
}

function updateStatusCount(
  i18n: I18n,
  status: 'queued' | 'running' | 'done' | 'failed' | 'skipped' | 'cancelled',
  count: number,
): string {
  switch (status) {
    case 'queued':
      return i18n._(msg({ id: 'library.updates.count.queued', message: `${count} queued` }));
    case 'running':
      return i18n._(msg({ id: 'library.updates.count.running', message: `${count} running` }));
    case 'done':
      return i18n._(
        msg({
          id: 'library.updates.count.done',
          message: plural(count, { one: '# done', other: '# done' }),
        }),
      );
    case 'failed':
      return i18n._(
        msg({
          id: 'library.updates.count.failed',
          message: plural(count, { one: '# failed', other: '# failed' }),
        }),
      );
    case 'skipped':
      return i18n._(
        msg({
          id: 'library.updates.count.skipped',
          message: plural(count, { one: '# skipped', other: '# skipped' }),
        }),
      );
    case 'cancelled':
      return i18n._(
        msg({
          id: 'library.updates.count.cancelled',
          message: plural(count, { one: '# cancelled', other: '# cancelled' }),
        }),
      );
  }
}

function isProblem(item: LibraryUpdateItem): boolean {
  return item.status === 'failed' || item.status === 'skipped';
}

function summarize(report: LibraryUpdateReport | undefined, running: boolean, i18n: I18n): string {
  if (running) {
    const items = report?.items ?? [];
    const counts = ['queued', 'running', 'done', 'failed', 'skipped', 'cancelled'] as const;
    const parts = counts
      .map((status) => ({
        status,
        count: items.filter((item) => item.status === status).length,
      }))
      .filter((entry) => entry.count > 0)
      .map((entry) => updateStatusCount(i18n, entry.status, entry.count));
    const summary =
      parts.length === 0
        ? i18n._(msg({ id: 'library.updates.starting', message: 'starting' }))
        : parts.join(' · ');
    return i18n._(
      msg({ id: 'library.updates.checking', message: `Checking for updates… ${summary}.` }),
    );
  }
  if (report === undefined) {
    return i18n._(
      msg({
        id: 'library.updates.hint',
        message: 'Check your providers for new chapters.',
      }),
    );
  }

  const checked = report.items.filter((item) => item.status === 'done').length;
  const newChapters = report.items.reduce((sum, item) => sum + item.newChapterCount, 0);
  const updatedChapters = report.items.reduce((sum, item) => sum + item.updatedChapterCount, 0);
  const failed = report.items.filter((item) => item.status === 'failed').length;
  const skipped = report.items.filter((item) => item.status === 'skipped').length;
  const parts = [
    i18n._(
      msg({
        id: 'library.updates.checked',
        message: plural(checked, { one: '# checked', other: '# checked' }),
      }),
    ),
    i18n._(
      msg({
        id: 'library.updates.newChapters',
        message: plural(newChapters, { one: '# new chapter', other: '# new chapters' }),
      }),
    ),
  ];
  if (updatedChapters > 0) {
    parts.push(
      i18n._(
        msg({
          id: 'library.updates.updatedChapters',
          message: plural(updatedChapters, {
            one: '# updated chapter',
            other: '# updated chapters',
          }),
        }),
      ),
    );
  }
  if (failed > 0) {
    parts.push(
      i18n._(
        msg({
          id: 'library.updates.failedCount',
          message: plural(failed, { one: '# failed', other: '# failed' }),
        }),
      ),
    );
  }
  if (skipped > 0) {
    parts.push(
      i18n._(
        msg({
          id: 'library.updates.skippedCount',
          message: plural(skipped, { one: '# skipped', other: '# skipped' }),
        }),
      ),
    );
  }
  const summary = parts.join(' · ');
  return report.status === 'cancelled'
    ? `${i18n._(msg({ id: 'library.updates.cancelledLabel', message: 'Cancelled' }))} · ${summary}`
    : summary;
}

/** "checked 2 hours ago" from the report's finish time; absent on a running or dateless report. */
function checkedLabel(
  report: LibraryUpdateReport | undefined,
  running: boolean,
  i18n: I18n,
  short = false,
): string | undefined {
  if (running || report?.finishedAt === undefined) return undefined;
  const finished = new Date(report.finishedAt);
  if (Number.isNaN(finished.getTime())) return undefined;
  const diffMinutes = Math.round((finished.getTime() - Date.now()) / 60_000);
  const relative = short ? formatters().relativeShort : formatters().relative;
  const formatted =
    diffMinutes <= -1440
      ? relative.format(Math.round(diffMinutes / 1440), 'day')
      : diffMinutes <= -60
        ? relative.format(Math.round(diffMinutes / 60), 'hour')
        : short && diffMinutes > -1
          ? relative.format(0, 'second')
          : relative.format(diffMinutes, 'minute');
  return i18n._(msg({ id: 'library.updates.checkedLabel', message: `Checked ${formatted}` }));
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
function DigestBody({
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
                      className="w-full truncate text-left type-label focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                      onClick={() => onOpenManga(item.mangaId)}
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

/** What the refresh button says: progress while it runs, else when it last ran, else its action. */
function refreshLabel(updates: LibraryUpdatesControl, i18n: I18n): string {
  const { report, status } = updates;
  const items = report?.items ?? [];
  if (status === 'running') {
    const total = items.length;
    const done = items.filter(
      (item) => item.status !== 'queued' && item.status !== 'running',
    ).length;
    return i18n._(
      msg({
        id: 'library.updates.progress',
        comment: 'Update check progress on a narrow row; titles checked, then all titles.',
        message: `Checking ${done} of ${total}`,
      }),
    );
  }
  return (
    checkedLabel(report, false, i18n, true) ??
    i18n._(msg({ id: 'library.updates.check', message: 'Check for updates' }))
  );
}

/** True from the first run this row sees, so a stored report is not announced on every visit. */
function useSawRun(running: boolean): boolean {
  const [saw, see] = useStateReducer((_saw: boolean, next: true) => next, false);
  if (running && !saw) see(true);
  return saw || running;
}

/**
 * One quiet row of fixed height, whatever the report says and whenever it arrives. "Checked 2 h ago"
 * is also the refresh button. A second button opens the digest, and is there only while a check runs
 * or when the last one left something to fix.
 */
export function LibraryUpdateRow(props: UpdateDigestProps) {
  return (
    <LocaleScope>
      <LocalizedLibraryUpdateRow {...props} />
    </LocaleScope>
  );
}

function LocalizedLibraryUpdateRow(props: UpdateDigestProps) {
  const { t, i18n: active } = useLingui();
  const [reviewOpen, setReviewOpen] = useStateReducer(
    (_open: boolean, next: boolean) => next,
    false,
  );
  const { updates, disabled = false } = props;
  const { report, status, onCheck } = updates;
  const running = status === 'running';
  const announce = useSawRun(running);
  const label = refreshLabel(updates, active);
  const action = t({ id: 'library.updates.check', message: 'Check for updates' });
  const review = t({ id: 'library.updates.review', message: 'Review' });
  const problems = (report?.items ?? []).filter(isProblem);
  const failed = problems.filter((item) => item.status === 'failed').length;
  const busy = running || disabled;

  return (
    <section
      aria-label={t({ id: 'library.updates.region', message: 'Library updates' })}
      className="flex h-11 min-w-0 items-center justify-between"
    >
      {/* Focus stays on the button while a check runs, so it is aria-disabled, not disabled. */}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ms-2 min-w-0"
        aria-disabled={busy || undefined}
        onClick={() => {
          if (!busy) onCheck();
        }}
      >
        <RotateCw
          aria-hidden
          className={
            running ? 'text-muted-foreground motion-safe:animate-spin' : 'text-muted-foreground'
          }
        />
        <span className="truncate type-meta text-muted-foreground">{label}</span>
        {label === action ? null : <span className="sr-only">. {action}</span>}
      </Button>
      {problems.length === 0 && !running ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0"
          onClick={() => setReviewOpen(true)}
        >
          {failed > 0 && !running ? (
            <>
              <TriangleAlert aria-hidden className="text-destructive" />
              <span aria-hidden className="type-meta tabular-nums">
                {failed}
              </span>
              <span className="sr-only">
                {t({
                  id: 'library.updates.failedCount',
                  message: plural(failed, { one: '# failed', other: '# failed' }),
                })}
                . {review}
              </span>
            </>
          ) : (
            <span className="type-meta">{review}</span>
          )}
          <ChevronRight aria-hidden className="rtl:-scale-x-100" />
        </Button>
      )}
      <output aria-live="polite" className="sr-only">
        {announce && !reviewOpen ? summarize(report, running, active) : null}
      </output>
      <Sheet open={reviewOpen} onOpenChange={setReviewOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>{t({ id: 'library.updates.title', message: 'Updates' })}</SheetTitle>
            <SheetDescription>
              {t({
                id: 'library.updates.hint',
                message: 'Check your providers for new chapters.',
              })}
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4">
            <DigestBody {...props} />
          </div>
        </SheetContent>
      </Sheet>
    </section>
  );
}
