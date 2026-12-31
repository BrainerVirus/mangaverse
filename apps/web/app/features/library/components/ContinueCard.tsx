import { useLingui } from '@lingui/react/macro';
import { Button, Card, Progress } from '@app/design-system';
import { pressCover } from '@app/design-system/motion';
import { Play } from '@app/design-system/icons';
import { useRef } from 'react';
import { CachedMangaCardCover } from '@/components/manga/CachedCoverImage.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { rememberOpenedTitle } from '@/lib/opened-title.js';
import type { ChapterId, MangaId } from '@app/shared';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';
import { TitlePress, type TitleAction } from './TitlePress.js';

function progressPercent(percent: number | undefined): number | undefined {
  if (percent === undefined) return undefined;
  return Math.round(Math.min(100, Math.max(0, percent)));
}

export interface ContinueCardProps {
  readonly item: LibraryOverviewItem;
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onCardAction?: TitleAction | undefined;
  /** Resumes the last-read chapter. */
  readonly onResume?: ((chapterId: ChapterId) => void) | undefined;
  /** Given instead of `onResume` for a title that was never opened. */
  readonly onStart?: ((mangaId: MangaId) => void) | undefined;
}

/**
 * The library's one title to read now: its cover with the progress on it, the chapter and page, and
 * one action, which resumes that chapter or starts an unread title. The rest of the card opens the
 * title's page.
 */
export function ContinueCard(props: ContinueCardProps) {
  return (
    <LocaleScope>
      <LocalizedContinueCard {...props} />
    </LocaleScope>
  );
}

function LocalizedContinueCard({
  item,
  onOpenManga,
  onCardAction,
  onResume,
  onStart,
}: ContinueCardProps) {
  const { t } = useLingui();
  const cover = useRef<HTMLDivElement>(null);
  const starting = onStart !== undefined;
  const { manga, entry } = item.item;
  const chapter = item.lastReadChapter;
  const position = item.lastReadPosition;
  const count = item.unreadCount;
  const progressValue = progressPercent(position?.percent ?? entry.progressPercent);
  const title = manga.canonicalTitle;

  const chapterLine =
    chapter === undefined
      ? t({
          id: 'library.continue.chapterUnavailable',
          message: 'Chapter no longer available',
        })
      : t({ id: 'releaseRadar.chapterFallback', message: `Chapter ${chapter.index}` });
  const pageLine =
    chapter === undefined || position?.pageCount === undefined
      ? ''
      : ` · ${position.page} / ${position.pageCount}`;

  return (
    <Card quiet className="grow justify-center">
      <div className="group relative flex items-center gap-3.5 p-3.5 @min-[920px]:gap-5">
        <div
          ref={cover}
          data-flip-id={manga.id}
          className="relative aspect-2/3 continue-cover shrink-0 overflow-hidden rounded-control border border-border bg-muted"
        >
          <CachedMangaCardCover manga={manga} className="size-full object-cover" />
          {starting || progressValue === undefined ? null : (
            <div className="absolute inset-x-0 bottom-0">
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
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <TitlePress
            manga={manga}
            entry={entry}
            onOpen={() => {
              pressCover(cover.current);
              rememberOpenedTitle(manga);
              onOpenManga(manga.id);
            }}
            onAction={onCardAction}
            className="rounded-control after:absolute after:inset-0"
          >
            <span className="line-clamp-2 type-heading wrap-anywhere">{title}</span>
          </TitlePress>
          <p className="truncate type-body text-muted-foreground">
            {starting
              ? t({ id: 'library.unreadCount', message: `${count} unread` })
              : `${chapterLine}${pageLine}`}
          </p>
          <div className="relative flex flex-col tablet:items-start">
            <Button
              type="button"
              size="wrap"
              aria-label={
                starting
                  ? t({
                      id: 'library.start.action',
                      comment: 'Start button accessible name; title follows.',
                      message: `Start reading ${title}`,
                    })
                  : t({
                      id: 'library.continue.readTitle',
                      comment: 'Continue button accessible name; title follows.',
                      message: `Continue reading ${title}`,
                    })
              }
              disabled={!starting && chapter === undefined}
              onClick={() => {
                pressCover(cover.current);
                if (starting) onStart(manga.id);
                else if (chapter !== undefined) onResume?.(chapter.id);
              }}
            >
              <Play aria-hidden />
              {starting
                ? t({
                    id: 'library.startReading',
                    comment: 'Button that opens the first unread chapter.',
                    message: 'Start reading',
                  })
                : t({
                    id: 'library.continueReading',
                    comment: 'Library shelf heading and button: the title in progress.',
                    message: 'Continue reading',
                  })}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
