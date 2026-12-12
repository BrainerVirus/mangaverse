import { formatters } from '@/i18n/formatters';
import { Badge, Button, Card, ListRow } from '@app/design-system';
import { CachedMangaCardCover } from '@/components/manga/CachedCoverImage.js';
import type { ChapterId, LibraryEntryId, MangaId } from '@app/shared';
import { humanizeProviderId, libraryStatusLabel, providerDisplayName } from '@app/shared';
import { Play, RefreshCw } from 'lucide-react';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';
import type { LibraryUpdateItem, LibraryUpdateReport } from '../update-queue.js';

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : formatters().date.format(date);
}

function progressPercent(percent: number | undefined): number | undefined {
  if (percent === undefined) return undefined;
  return Math.round(Math.min(100, Math.max(0, percent)));
}

function progressLabel(percent: number | undefined): string | undefined {
  const value = progressPercent(percent);
  return value === undefined ? undefined : `${value}% read`;
}

interface CoverThumbProps {
  item: LibraryOverviewItem;
}

function CoverThumb({ item }: CoverThumbProps) {
  return (
    <div className="h-20 w-14 shrink-0 overflow-hidden rounded-control bg-muted">
      <CachedMangaCardCover manga={item.item.manga} className="h-full w-full object-cover" />
    </div>
  );
}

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

/** Resumes the exact chapter the reader last touched, from local data only. */
export function ContinueReadingSection({
  items,
  onResume,
  showEmpty = false,
}: ContinueReadingSectionProps) {
  if (items.length === 0 && !showEmpty) return null;

  return (
    <section aria-label="Continue reading" className="flex flex-col gap-3">
      <ShelfHeading>Continue reading</ShelfHeading>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing in progress yet. Open a chapter from your library to start.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const chapter = item.lastReadChapter;
            const progress = progressLabel(item.item.entry.progressPercent);
            const progressValue = progressPercent(item.item.entry.progressPercent);
            return (
              <li key={item.item.entry.id}>
                <Card>
                  <div className="flex items-center gap-3 p-3">
                    <CoverThumb item={item} />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <p className="truncate font-medium">{item.item.manga.canonicalTitle}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        {chapter?.title ?? 'Chapter no longer available'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant="secondary">
                          {libraryStatusLabel(item.item.entry.status)}
                        </Badge>
                        {progress !== undefined ? <span>{progress}</span> : null}
                        {item.unreadCount > 0 ? <span>{item.unreadCount} unread</span> : null}
                      </div>
                      {progressValue !== undefined ? (
                        <progress
                          aria-label={`${item.item.manga.canonicalTitle} reading progress`}
                          className="mt-1 h-1.5 w-full appearance-none overflow-hidden rounded-badge bg-muted accent-primary [&::-moz-progress-bar]:rounded-badge [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:rounded-badge [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-badge [&::-webkit-progress-value]:bg-primary"
                          max={100}
                          value={progressValue}
                        />
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      className="shrink-0"
                      aria-label={`Resume ${item.item.manga.canonicalTitle}`}
                      disabled={chapter === undefined}
                      onClick={() => {
                        if (chapter !== undefined) onResume(chapter.id);
                      }}
                    >
                      <Play aria-hidden className="fill-current" />
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export interface RecentlyUpdatedSectionProps {
  readonly items: readonly LibraryOverviewItem[];
  readonly onOpenManga: (mangaId: MangaId) => void;
}

/**
 * Titles with chapters past the last read one, newest persisted chapter first.
 * Times come from stored chapter rows; a title with no timestamp shows none.
 */
export function RecentlyUpdatedSection({ items, onOpenManga }: RecentlyUpdatedSectionProps) {
  if (items.length === 0) return null;

  return (
    <section aria-label="Recently updated" className="flex flex-col gap-3">
      <ShelfHeading>Recently updated</ShelfHeading>
      <ul className="divide-y divide-border rounded-box border border-border bg-card">
        {items.map((item) => {
          const latest = item.latestChapter;
          const updatedAt =
            latest === undefined ? undefined : (latest.publishedAt ?? latest.addedAt);
          return (
            <li key={item.item.entry.id}>
              <button
                type="button"
                className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                onClick={() => onOpenManga(item.item.manga.id)}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {item.item.manga.canonicalTitle}
                  </span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {latest === undefined ? 'No chapters yet' : `Latest: ${latest.title}`}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {item.unreadCount > 0 ? (
                    <>
                      <Badge as="span">{item.unreadCount} new</Badge>{' '}
                    </>
                  ) : null}
                  {item.lastReadChapter !== undefined ? (
                    <span>Read: {item.lastReadChapter.title}</span>
                  ) : (
                    <span>Not started</span>
                  )}
                  {updatedAt !== undefined ? (
                    <time dateTime={updatedAt}>{formatDate(updatedAt)}</time>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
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

export interface LibraryUpdatePanelProps {
  readonly updates: LibraryUpdatesControl;
  /** The panel is static chrome and shows while the library loads; a check needs the database. */
  readonly disabled?: boolean;
  /** Registered provider names keyed by provider id, for the failure rows. */
  readonly providerLabels?: Readonly<Record<string, string>>;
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

/** User-triggered library update check: progress, cancel and the failure report. */
export function LibraryUpdatePanel({
  updates,
  disabled = false,
  providerLabels,
}: LibraryUpdatePanelProps) {
  const { report, status, onCheck, onCancel, onRetry, onClearReport } = updates;
  const running = status === 'running';
  const problems = (report?.items ?? []).filter(isProblem);
  const failed = problems.filter((item) => item.status === 'failed');

  return (
    <ListRow
      as="section"
      aria-label="Library updates"
      tone="outline"
      padding="md"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="type-heading">Updates</h2>
          <output aria-live="polite" className="block text-sm text-muted-foreground">
            {summarize(report, running)}
          </output>
        </div>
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
      </div>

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
    </ListRow>
  );
}
