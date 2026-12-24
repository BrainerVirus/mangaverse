import type { ReactNode } from 'react';
import { cn } from '@app/design-system';
import { coverInitial } from './cover-initial.js';

const TONES = [
  'bg-cover-tone-1',
  'bg-cover-tone-2',
  'bg-cover-tone-3',
  'bg-cover-tone-4',
  'bg-cover-tone-5',
] as const;

/** One title keeps one colour on every screen and every visit. */
function toneOf(title: string): (typeof TONES)[number] {
  let hash = 0;
  for (const char of title) hash = (hash * 31 + char.codePointAt(0)!) % 9973;
  return TONES[hash % TONES.length]!;
}

/**
 * The stand-in for a cover that failed: a coloured card with the title's initial, in the exact box
 * the cover had (DESIGN.md §7.4.1). A cover that comes back is its child and fades in over it.
 */
export function CoverInitial({
  title,
  labelled = false,
  className,
  children,
}: {
  readonly title: string;
  /** Names the card after the title, as the cover's own alt text would. */
  readonly labelled?: boolean;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <div
      data-cover-initial=""
      {...(labelled && title !== '' ? { role: 'img', 'aria-label': title } : {})}
      className={cn(
        'relative flex items-center justify-center overflow-hidden cover-initial',
        toneOf(title),
        className,
      )}
    >
      <span aria-hidden="true" className="cover-initial-letter motion-safe:image-arrive">
        {coverInitial(title)}
      </span>
      {children}
    </div>
  );
}
