import { useLingui } from '@lingui/react/macro';
import { Star } from 'lucide-react';
import { formatters } from '@/i18n/formatters.js';

interface PosterNumbersProps {
  readonly communityScore?: number | undefined;
  readonly chapterCount?: number | undefined;
}

/** The readers' score and how many chapters there are, each only when the source says. */
export function PosterNumbers({ communityScore, chapterCount }: PosterNumbersProps) {
  const { t } = useLingui();
  if (communityScore === undefined && chapterCount === undefined) return null;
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
