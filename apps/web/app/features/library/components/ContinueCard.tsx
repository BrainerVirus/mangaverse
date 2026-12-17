import { useLingui } from '@lingui/react/macro';
import { Badge, Button, Card, Progress } from '@app/design-system';
import { CachedMangaCardCover } from '@/components/manga/CachedCoverImage.js';
import { OfflineBadge } from '@/components/manga/OfflineBadge.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { ChapterId } from '@app/shared';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';
import { localizeLibraryStatus } from '../status-labels.js';

function progressPercent(percent: number | undefined): number | undefined {
  if (percent === undefined) return undefined;
  return Math.round(Math.min(100, Math.max(0, percent)));
}

export interface ContinueCardProps {
  readonly item: LibraryOverviewItem;
  /** Title offline availability; complete/partial shows the offline glyph badge. */
  readonly offline?: OfflineSummary | undefined;
  readonly onResume: (chapterId: ChapterId) => void;
}

/**
 * One "Up next" rail card (proposal §2.4): thumb, title, last-read chapter, progress and a
 * Continue action that resumes the exact chapter. Page-level detail ("p. 8 of 24") is not in
 * the overview data, so percent read stands in for it.
 */
export function ContinueCard(props: ContinueCardProps) {
  return (
    <LocaleScope>
      <LocalizedContinueCard {...props} />
    </LocaleScope>
  );
}

function LocalizedContinueCard({ item, offline, onResume }: ContinueCardProps) {
  const { t, i18n } = useLingui();
  const chapter = item.lastReadChapter;
  const count = item.unreadCount;
  const progressValue = progressPercent(item.item.entry.progressPercent);
  const title = item.item.manga.canonicalTitle;
  return (
    <Card>
      <div className="flex flex-col gap-3 p-3">
        <div className="flex items-start gap-3">
          <div className="h-20 w-14 shrink-0 overflow-hidden rounded-control bg-muted">
            <CachedMangaCardCover manga={item.item.manga} className="h-full w-full object-cover" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="type-label line-clamp-2">{title}</p>
            <p className="truncate type-meta text-muted-foreground">
              {chapter?.title ??
                t({
                  id: 'library.continue.chapterUnavailable',
                  message: 'Chapter no longer available',
                })}
            </p>
            <div className="flex flex-wrap items-center gap-2 type-meta text-muted-foreground">
              <Badge variant="secondary">
                {localizeLibraryStatus(i18n, item.item.entry.status)}
              </Badge>
              <OfflineBadge summary={offline} size="meta" />
              {progressValue !== undefined ? (
                <span>
                  {t({
                    id: 'library.percentRead',
                    comment: 'Reading progress percent on a continue-reading card.',
                    message: `${progressValue}% read`,
                  })}
                </span>
              ) : null}
              {count > 0 ? (
                <span>{t({ id: 'library.unreadCount', message: `${count} unread` })}</span>
              ) : null}
            </div>
          </div>
        </div>
        {progressValue !== undefined ? (
          <Progress
            size="xs"
            tone="primary"
            value={progressValue}
            aria-label={t({
              id: 'library.readingProgress',
              comment: 'Accessible name of the reading progress bar on a continue card.',
              message: `${title} reading progress`,
            })}
          />
        ) : null}
        <Button
          type="button"
          size="sm"
          className="self-start"
          aria-label={t({
            id: 'library.continue.resume',
            comment: 'Resume button accessible name; title follows.',
            message: `Resume ${title}`,
          })}
          disabled={chapter === undefined}
          onClick={() => {
            if (chapter !== undefined) onResume(chapter.id);
          }}
        >
          {t({ id: 'library.continue.action', message: 'Continue' })}
        </Button>
      </div>
    </Card>
  );
}
