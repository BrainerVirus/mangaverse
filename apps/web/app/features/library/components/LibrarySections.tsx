import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useCallback, useId, useSyncExternalStore } from 'react';
import { formatters } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Badge,
  Button,
  Card,
  ListRow,
  Rail,
  RailItem,
  SectionHeader,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useRailController,
  useStateReducer,
} from '@app/design-system';
import { RailControls, SheetContent } from '@/components/LocalizedChrome';
import { CachedMangaCard } from '@/components/manga/CachedMangaCard.js';
import { buildCardMenuItems } from '@/features/card-actions/card-menu.js';
import type { ChapterId, LibraryEntry, LibraryEntryId, MangaId, MangaIdentity } from '@app/shared';
import { humanizeProviderId, providerDisplayName } from '@app/shared';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';
import { ChevronRight, RefreshCw } from 'lucide-react';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';
import type { LibraryUpdateItem, LibraryUpdateReport } from '../update-queue.js';
import { ContinueCard } from './ContinueCard.js';
import { ChooseAnotherSourceButton, NoAlternateSourceHint } from './SourceSwitchControls.js';

/** A shelf's heading; the loading placeholder shows the same one, so its line box is shared. */
export function ShelfHeading({ children }: { readonly children: string }) {
  return <h2 className="type-heading">{children}</h2>;
}

export interface ContinueReadingSectionProps {
  readonly items: readonly LibraryOverviewItem[];
  readonly offlineByManga?: ReadonlyMap<MangaId, OfflineSummary>;
  readonly onResume: (chapterId: ChapterId) => void;
  /** Render the empty message; hidden silently under an active filter. */
  readonly showEmpty?: boolean;
}

/**
 * "Up next" (proposal §3.5): the resume queue as one rail of ContinueCards, ordered by the
 * last accepted read event. One row tall, so the collection's first cover row stays visible
 * on a phone even with every shelf populated.
 */
export function ContinueReadingSection(props: ContinueReadingSectionProps) {
  return (
    <LocaleScope>
      <LocalizedContinueReadingSection {...props} />
    </LocaleScope>
  );
}

function LocalizedContinueReadingSection({
  items,
  offlineByManga,
  onResume,
  showEmpty = false,
}: ContinueReadingSectionProps) {
  const { t } = useLingui();
  const headingId = useId();
  const controller = useRailController();
  if (items.length === 0 && !showEmpty) return null;
  const heading = t({ id: 'library.upNext', message: 'Up next' });

  return (
    <section aria-label={heading} className="flex flex-col gap-3">
      <SectionHeader
        title={heading}
        id={headingId}
        action={
          <RailControls
            controller={controller}
            previousLabel={t({
              id: 'library.upNext.previous',
              comment: 'Rail control label; moves to the previous Up next card.',
              message: 'Previous up next title',
            })}
            nextLabel={t({
              id: 'library.upNext.next',
              comment: 'Rail control label; moves to the next Up next card.',
              message: 'Next up next title',
            })}
          />
        }
      />
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t({
            id: 'library.upNext.empty',
            message: 'Nothing in progress yet. Open a chapter from your library to start.',
          })}
        </p>
      ) : (
        <Rail labelledBy={headingId} size="card" controller={controller}>
          {items.map((item) => (
            <RailItem key={item.item.entry.id}>
              <ContinueCard
                item={item}
                offline={offlineByManga?.get(item.item.manga.id)}
                onResume={onResume}
              />
            </RailItem>
          ))}
        </Rail>
      )}
    </section>
  );
}

export interface RecentlyUpdatedSectionProps {
  readonly items: readonly LibraryOverviewItem[];
  readonly offlineByManga?: ReadonlyMap<MangaId, OfflineSummary> | undefined;
  readonly onOpenManga: (mangaId: MangaId) => void;
  /** Runs a card's heart and menu actions; omitted (selection mode) shows covers that only open. */
  readonly onCardAction?:
    | ((manga: MangaIdentity, action: string, entry?: LibraryEntry) => void)
    | undefined;
}

/**
 * Titles with chapters past the last read one, newest persisted chapter first, as a rail of
 * cover cards. The per-title backlog detail lives on the title page and in the update digest.
 */
export function RecentlyUpdatedSection(props: RecentlyUpdatedSectionProps) {
  return (
    <LocaleScope>
      <LocalizedRecentlyUpdatedSection {...props} />
    </LocaleScope>
  );
}

function LocalizedRecentlyUpdatedSection({
  items,
  offlineByManga,
  onOpenManga,
  onCardAction,
}: RecentlyUpdatedSectionProps) {
  const { t, i18n } = useLingui();
  const headingId = useId();
  const controller = useRailController();
  if (items.length === 0) return null;
  const heading = t({ id: 'library.recentlyUpdated', message: 'Recently updated' });

  return (
    <section aria-label={heading} className="flex flex-col gap-3">
      <SectionHeader
        title={heading}
        id={headingId}
        action={
          <RailControls
            controller={controller}
            previousLabel={t({
              id: 'library.recentlyUpdated.previous',
              comment: 'Rail control label; moves to the previous Recently updated card.',
              message: 'Previous recently updated title',
            })}
            nextLabel={t({
              id: 'library.recentlyUpdated.next',
              comment: 'Rail control label; moves to the next Recently updated card.',
              message: 'Next recently updated title',
            })}
          />
        }
      />
      <Rail labelledBy={headingId} size="cover-md" controller={controller}>
        {items.map((item) => {
          const offline = offlineByManga?.get(item.item.manga.id);
          return (
            <RailItem key={item.item.entry.id}>
              <CachedMangaCard
                manga={item.item.manga}
                variant="rail"
                showOverflow={onCardAction !== undefined}
                libraryItem
                menuItems={buildCardMenuItems(i18n, { entry: item.item.entry })}
                {...(onCardAction === undefined
                  ? {}
                  : {
                      onAction: (action: string) =>
                        onCardAction(item.item.manga, action, item.item.entry),
                    })}
                {...(item.unreadCount > 0 ? { unreadCount: item.unreadCount } : {})}
                {...(offline === undefined ? {} : { offline })}
                onClick={() => onOpenManga(item.item.manga.id)}
              />
            </RailItem>
          );
        })}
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

export interface LibraryUpdatePanelProps {
  readonly updates: LibraryUpdatesControl;
  /** The panel is static chrome and shows while the library loads; a check needs the database. */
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
): string | undefined {
  if (running || report?.finishedAt === undefined) return undefined;
  const finished = new Date(report.finishedAt);
  if (Number.isNaN(finished.getTime())) return undefined;
  const diffMinutes = Math.round((finished.getTime() - Date.now()) / 60_000);
  const relative = formatters().relative;
  const formatted =
    diffMinutes <= -1440
      ? relative.format(Math.round(diffMinutes / 1440), 'day')
      : diffMinutes <= -60
        ? relative.format(Math.round(diffMinutes / 60), 'hour')
        : relative.format(diffMinutes, 'minute');
  return i18n._(msg({ id: 'library.updates.checkedLabel', message: `Checked ${formatted}` }));
}

/** Below the `sm` breakpoint the digest collapses to one line; Tailwind's `sm` is 640px. */
const PHONE_QUERY = '(max-width: 639.98px)';

function usePhonePresentation(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    if (typeof window.matchMedia !== 'function') return () => {};
    const query = window.matchMedia(PHONE_QUERY);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  const read = useCallback(
    () =>
      typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_QUERY).matches : false,
    [],
  );
  return useSyncExternalStore(subscribe, read, () => false);
}

interface DigestBodyProps {
  readonly updates: LibraryUpdatesControl;
  readonly disabled: boolean;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly onOpenManga: ((mangaId: MangaId) => void) | undefined;
  readonly onOpenChapter: ((chapterId: ChapterId) => void) | undefined;
  readonly digestChapters: ReadonlyMap<LibraryEntryId, DigestChapterRef> | undefined;
  readonly onChooseAnotherSource?: ((item: LibraryUpdateItem) => void) | undefined;
  readonly canChooseAnotherSource?:
    | ((providerId: LibraryUpdateItem['providerId']) => boolean)
    | undefined;
  readonly onManageProviders?: (() => void) | undefined;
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
  disabled,
  providerLabels,
  onOpenManga,
  onOpenChapter,
  digestChapters,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: DigestBodyProps) {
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

/**
 * The update digest (proposal §3.5): one card on tablet and up; on a phone a single line
 * ("3 new chapters · checked 2h ago · Review") that opens the same digest in a sheet, so the
 * collection's first cover row stays in the first viewport.
 */
export function LibraryUpdatePanel(props: LibraryUpdatePanelProps) {
  return (
    <LocaleScope>
      <LocalizedLibraryUpdatePanel {...props} />
    </LocaleScope>
  );
}

function LocalizedLibraryUpdatePanel({
  updates,
  disabled = false,
  providerLabels,
  onOpenManga,
  onOpenChapter,
  digestChapters,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: LibraryUpdatePanelProps) {
  const { t, i18n: active } = useLingui();
  const [reviewOpen, setReviewOpen] = useStateReducer(
    (_open: boolean, next: boolean) => next,
    false,
  );
  const phone = usePhonePresentation();
  const { report, status } = updates;
  const running = status === 'running';
  const checked = checkedLabel(report, running, active);
  const updatesLabel = t({ id: 'library.updates.title', message: 'Updates' });
  const body = (
    <DigestBody
      updates={updates}
      disabled={disabled}
      providerLabels={providerLabels}
      onOpenManga={onOpenManga}
      onOpenChapter={onOpenChapter}
      digestChapters={digestChapters}
      onChooseAnotherSource={onChooseAnotherSource}
      canChooseAnotherSource={canChooseAnotherSource}
      onManageProviders={onManageProviders}
    />
  );

  if (!phone) {
    return (
      <Card>
        <section
          aria-label={t({ id: 'library.updates.region', message: 'Library updates' })}
          className="flex flex-col gap-4 p-4"
        >
          <h2 className="type-heading">{updatesLabel}</h2>
          {body}
        </section>
      </Card>
    );
  }

  return (
    <section aria-label={t({ id: 'library.updates.region', message: 'Library updates' })}>
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-control px-1 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        onClick={() => setReviewOpen(true)}
      >
        <span className="min-w-0 flex-1 truncate type-meta text-muted-foreground">
          {summarize(report, running, active)}
          {checked === undefined ? null : ` · ${checked}`}
        </span>
        <span className="flex shrink-0 items-center gap-1 type-label">
          {t({ id: 'library.updates.review', message: 'Review' })}
          <ChevronRight aria-hidden className="size-4 rtl:-scale-x-100" />
        </span>
      </button>
      <Sheet open={reviewOpen} onOpenChange={setReviewOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>{updatesLabel}</SheetTitle>
            <SheetDescription>
              {summarize(report, running, active)}
              {checked === undefined ? null : ` · ${checked}`}
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4">{body}</div>
        </SheetContent>
      </Sheet>
    </section>
  );
}
