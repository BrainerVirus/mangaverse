import { useCallback, useId, useSyncExternalStore } from 'react';
import { formatters } from '@/i18n/formatters';
import {
  Badge,
  Button,
  Card,
  ListRow,
  Rail,
  RailControls,
  RailItem,
  SectionHeader,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useRailController,
  useStateReducer,
} from '@app/design-system';
import { CachedMangaCard } from '@/components/manga/CachedMangaCard.js';
import type { ChapterId, LibraryEntryId, MangaId } from '@app/shared';
import { humanizeProviderId, providerDisplayName } from '@app/shared';
import { ChevronRight, RefreshCw } from 'lucide-react';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';
import type { LibraryUpdateItem, LibraryUpdateReport } from '../update-queue.js';
import { ContinueCard } from './ContinueCard.js';

/** A shelf's heading; the loading placeholder shows the same one, so its line box is shared. */
export function ShelfHeading({ children }: { readonly children: string }) {
  return <h2 className="type-heading">{children}</h2>;
}

export interface ContinueReadingSectionProps {
  readonly items: readonly LibraryOverviewItem[];
  readonly onResume: (chapterId: ChapterId) => void;
  /** Render the empty message; hidden silently under an active filter. */
  readonly showEmpty?: boolean;
}

/**
 * "Up next" (proposal §3.5): the resume queue as one rail of ContinueCards, ordered by the
 * last accepted read event. One row tall, so the collection's first cover row stays visible
 * on a phone even with every shelf populated.
 */
export function ContinueReadingSection({
  items,
  onResume,
  showEmpty = false,
}: ContinueReadingSectionProps) {
  const headingId = useId();
  const controller = useRailController();
  if (items.length === 0 && !showEmpty) return null;

  return (
    <section aria-label="Up next" className="flex flex-col gap-3">
      <SectionHeader
        title="Up next"
        id={headingId}
        action={
          <RailControls
            controller={controller}
            previousLabel="Previous up next title"
            nextLabel="Next up next title"
          />
        }
      />
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing in progress yet. Open a chapter from your library to start.
        </p>
      ) : (
        <Rail labelledBy={headingId} size="card" controller={controller}>
          {items.map((item) => (
            <RailItem key={item.item.entry.id}>
              <ContinueCard item={item} onResume={onResume} />
            </RailItem>
          ))}
        </Rail>
      )}
    </section>
  );
}

export interface RecentlyUpdatedSectionProps {
  readonly items: readonly LibraryOverviewItem[];
  readonly onOpenManga: (mangaId: MangaId) => void;
}

/**
 * Titles with chapters past the last read one, newest persisted chapter first, as a rail of
 * cover cards. The per-title backlog detail lives on the title page and in the update digest.
 */
export function RecentlyUpdatedSection({ items, onOpenManga }: RecentlyUpdatedSectionProps) {
  const headingId = useId();
  const controller = useRailController();
  if (items.length === 0) return null;

  return (
    <section aria-label="Recently updated" className="flex flex-col gap-3">
      <SectionHeader
        title="Recently updated"
        id={headingId}
        action={
          <RailControls
            controller={controller}
            previousLabel="Previous recently updated title"
            nextLabel="Next recently updated title"
          />
        }
      />
      <Rail labelledBy={headingId} size="cover-md" controller={controller}>
        {items.map((item) => (
          <RailItem key={item.item.entry.id}>
            <CachedMangaCard
              manga={item.item.manga}
              variant="rail"
              showOverflow={false}
              libraryItem
              {...(item.unreadCount > 0 ? { unreadCount: item.unreadCount } : {})}
              onClick={() => onOpenManga(item.item.manga.id)}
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
}

/** The latest unread chapter per entry, for the digest's "Read Ch. …" actions. */
export interface DigestChapterRef {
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
}

/** A failure row names the provider it asked, never its raw id. */
function failureSource(
  providerId: string | undefined,
  providerLabels: Readonly<Record<string, string>> | undefined,
): string {
  if (providerId === undefined) return 'No provider source';
  return providerDisplayName(providerId, providerLabels) ?? humanizeProviderId(providerId);
}

function isProblem(item: LibraryUpdateItem): boolean {
  return item.status === 'failed' || item.status === 'skipped';
}

function summarize(report: LibraryUpdateReport | undefined, running: boolean): string {
  if (running) {
    const items = report?.items ?? [];
    const counts = [
      ['queued', 'queued'],
      ['running', 'running'],
      ['done', 'done'],
      ['failed', 'failed'],
      ['skipped', 'skipped'],
      ['cancelled', 'cancelled'],
    ] as const;
    const parts = counts
      .map(([status, label]) => ({
        label,
        count: items.filter((item) => item.status === status).length,
      }))
      .filter((entry) => entry.count > 0)
      .map((entry) => `${entry.count} ${entry.label}`);
    return `Checking for updates… ${parts.length === 0 ? 'starting' : parts.join(' · ')}.`;
  }
  if (report === undefined) return 'Check your providers for new chapters.';

  const checked = report.items.filter((item) => item.status === 'done').length;
  const newChapters = report.items.reduce((sum, item) => sum + item.newChapterCount, 0);
  const updatedChapters = report.items.reduce((sum, item) => sum + item.updatedChapterCount, 0);
  const failed = report.items.filter((item) => item.status === 'failed').length;
  const skipped = report.items.filter((item) => item.status === 'skipped').length;
  const parts = [
    `${checked} checked`,
    newChapters === 1 ? '1 new chapter' : `${newChapters} new chapters`,
  ];
  if (updatedChapters > 0) {
    parts.push(updatedChapters === 1 ? '1 updated chapter' : `${updatedChapters} updated chapters`);
  }
  if (failed > 0) parts.push(`${failed} failed`);
  if (skipped > 0) parts.push(`${skipped} skipped`);
  return `${report.status === 'cancelled' ? 'Cancelled · ' : ''}${parts.join(' · ')}`;
}

/** "checked 2 hours ago" from the report's finish time; absent on a running or dateless report. */
function checkedLabel(
  report: LibraryUpdateReport | undefined,
  running: boolean,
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
  return `Checked ${formatted}`;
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
}

/** The digest itself: status line, new-chapter titles, failures and the check actions. */
function DigestBody({
  updates,
  disabled,
  providerLabels,
  onOpenManga,
  onOpenChapter,
  digestChapters,
}: DigestBodyProps) {
  const { report, status, onCheck, onCancel, onRetry, onClearReport } = updates;
  const running = status === 'running';
  const problems = (report?.items ?? []).filter(isProblem);
  const failed = problems.filter((item) => item.status === 'failed');
  const fresh = (report?.items ?? []).filter((item) => item.newChapterCount > 0);
  const checked = checkedLabel(report, running);

  return (
    <>
      <div className="flex flex-col gap-1">
        <output aria-live="polite" className="block text-sm text-muted-foreground">
          {summarize(report, running)}
          {checked === undefined ? null : ` · ${checked}`}
        </output>
      </div>

      {fresh.length > 0 ? (
        <ul aria-label="New chapters" className="flex flex-col divide-y divide-border">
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
                      (item.newChapterCount === 1
                        ? '1 new chapter'
                        : `${item.newChapterCount} new chapters`)}
                  </p>
                </div>
                <Badge as="span">{item.newChapterCount} new</Badge>
                {chapter !== undefined && onOpenChapter !== undefined ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    aria-label={`Read ${chapter.chapterTitle} of ${item.title}`}
                    onClick={() => onOpenChapter(chapter.chapterId)}
                  >
                    Read {chapter.chapterTitle}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {problems.length > 0 ? (
        <ul aria-label="Update failures" className="flex flex-col gap-2">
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
                  {failureSource(item.providerId, providerLabels)} ·{' '}
                  {item.status === 'skipped' ? 'Skipped' : 'Failed'}
                  {item.reason === undefined ? '' : `: ${item.reason}`}
                </p>
              </div>
              {item.status === 'failed' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={running}
                  onClick={() => onRetry([item.entryId])}
                >
                  Retry
                </Button>
              ) : null}
            </ListRow>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <Button type="button" size="sm" variant="outline" onClick={onCancel}>
            Cancel updates
          </Button>
        ) : null}
        {!running && failed.length > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onRetry(failed.map((item) => item.entryId))}
          >
            Retry failed
          </Button>
        ) : null}
        {!running && report !== undefined ? (
          <Button type="button" size="sm" variant="ghost" onClick={onClearReport}>
            Clear report
          </Button>
        ) : null}
        <Button type="button" size="sm" onClick={onCheck} disabled={running || disabled}>
          <RefreshCw aria-hidden className="size-4" />
          Check for updates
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
export function LibraryUpdatePanel({
  updates,
  disabled = false,
  providerLabels,
  onOpenManga,
  onOpenChapter,
  digestChapters,
}: LibraryUpdatePanelProps) {
  const [reviewOpen, setReviewOpen] = useStateReducer(
    (_open: boolean, next: boolean) => next,
    false,
  );
  const phone = usePhonePresentation();
  const { report, status } = updates;
  const running = status === 'running';
  const checked = checkedLabel(report, running);
  const body = (
    <DigestBody
      updates={updates}
      disabled={disabled}
      providerLabels={providerLabels}
      onOpenManga={onOpenManga}
      onOpenChapter={onOpenChapter}
      digestChapters={digestChapters}
    />
  );

  if (!phone) {
    return (
      <Card>
        <section aria-label="Library updates" className="flex flex-col gap-4 p-4">
          <h2 className="type-heading">Updates</h2>
          {body}
        </section>
      </Card>
    );
  }

  return (
    <section aria-label="Library updates">
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-control px-1 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        onClick={() => setReviewOpen(true)}
      >
        <span className="min-w-0 flex-1 truncate type-meta text-muted-foreground">
          {summarize(report, running)}
          {checked === undefined ? null : ` · ${checked}`}
        </span>
        <span className="flex shrink-0 items-center gap-1 type-label">
          Review
          <ChevronRight aria-hidden className="size-4 rtl:-scale-x-100" />
        </span>
      </button>
      <Sheet open={reviewOpen} onOpenChange={setReviewOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>Updates</SheetTitle>
            <SheetDescription>
              {summarize(report, running)}
              {checked === undefined ? null : ` · ${checked}`}
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4">{body}</div>
        </SheetContent>
      </Sheet>
    </section>
  );
}
