import { useLingui } from '@lingui/react/macro';
import { Star } from '@app/design-system/icons';
import { formatters } from '@/i18n/formatters.js';
import { timeAgo } from '@/i18n/time-ago.js';

interface PosterNumbersProps {
  readonly communityScore?: number | undefined;
  readonly chapterCount?: number | undefined;
  readonly latestChapter?: string | undefined;
  readonly latestChapterAt?: string | undefined;
}

/**
 * The readers' score and how many chapters there are, each only when the source says. A title from a
 * new-chapters list says its newest chapter and how long ago it came out instead of the count.
 */
export function PosterNumbers({
  communityScore,
  chapterCount: chapters,
  latestChapter,
  latestChapterAt,
}: PosterNumbersProps) {
  const { t } = useLingui();
  const ago = timeAgo(latestChapterAt);
  const chapterCount = latestChapter === undefined && ago === undefined ? chapters : undefined;
  if (
    communityScore === undefined &&
    chapterCount === undefined &&
    latestChapter === undefined &&
    ago === undefined
  ) {
    return null;
  }
  const format = formatters();
  const score = communityScore === undefined ? undefined : format.score.format(communityScore);
  const count = chapterCount === undefined ? undefined : format.number.format(chapterCount);
  return (
    <span data-poster-numbers className="flex shrink-0 items-center gap-2 tabular-nums">
      {score !== undefined ? (
        <span data-community-score className="flex items-center gap-0.75 font-bold">
          <Star aria-hidden="true" className="size-3 fill-current" />
          <span aria-hidden="true">{score}</span>
          <span className="sr-only">
            {t({
              id: 'mangaCard.communityScore',
              comment: 'Spoken for the star and number on a title card: the readers’ score.',
              message: `Rated ${score} out of 10`,
            })}
          </span>
        </span>
      ) : null}
      {latestChapter === undefined ? null : (
        <span data-latest-chapter>
          {t({
            id: 'mangaCard.latestChapterShort',
            comment: 'Very short: the number of the newest chapter on a title card, e.g. Ch. 142.',
            message: `Ch. ${latestChapter}`,
          })}
        </span>
      )}
      {ago === undefined ? null : <time dateTime={latestChapterAt}>{ago}</time>}
      {count !== undefined ? (
        <span data-chapter-count>
          <span aria-hidden="true">
            {t({
              id: 'mangaCard.chapterCountShort',
              comment: 'Very short chapter count on a title card, e.g. 142 ch.',
              message: `${count} ch.`,
            })}
          </span>
          <span className="sr-only">
            {t({
              id: 'mangaCard.chapterCount',
              comment: 'Spoken for the short chapter count on a title card.',
              message: `Chapters: ${count}`,
            })}
          </span>
        </span>
      ) : null}
    </span>
  );
}
