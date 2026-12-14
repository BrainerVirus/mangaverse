import { Badge, Button, Card, Progress } from '@app/design-system';
import { CachedMangaCardCover } from '@/components/manga/CachedCoverImage.js';
import type { ChapterId } from '@app/shared';
import { libraryStatusLabel } from '@app/shared';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';

function progressPercent(percent: number | undefined): number | undefined {
  if (percent === undefined) return undefined;
  return Math.round(Math.min(100, Math.max(0, percent)));
}

export interface ContinueCardProps {
  readonly item: LibraryOverviewItem;
  readonly onResume: (chapterId: ChapterId) => void;
}

/**
 * One "Up next" rail card (proposal §2.4): thumb, title, last-read chapter, progress and a
 * Continue action that resumes the exact chapter. Page-level detail ("p. 8 of 24") is not in
 * the overview data, so percent read stands in for it.
 */
export function ContinueCard({ item, onResume }: ContinueCardProps) {
  const chapter = item.lastReadChapter;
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
              {chapter?.title ?? 'Chapter no longer available'}
            </p>
            <div className="flex flex-wrap items-center gap-2 type-meta text-muted-foreground">
              <Badge variant="secondary">{libraryStatusLabel(item.item.entry.status)}</Badge>
              {progressValue !== undefined ? <span>{progressValue}% read</span> : null}
              {item.unreadCount > 0 ? <span>{item.unreadCount} unread</span> : null}
            </div>
          </div>
        </div>
        {progressValue !== undefined ? (
          <Progress
            size="xs"
            tone="primary"
            value={progressValue}
            aria-label={`${title} reading progress`}
          />
        ) : null}
        <Button
          type="button"
          size="sm"
          className="self-start"
          aria-label={`Resume ${title}`}
          disabled={chapter === undefined}
          onClick={() => {
            if (chapter !== undefined) onResume(chapter.id);
          }}
        >
          Continue
        </Button>
      </div>
    </Card>
  );
}
