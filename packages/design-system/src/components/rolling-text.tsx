import { cn } from '../lib/cn.js';

interface Piece {
  readonly key: string;
  readonly text: string;
  readonly number: boolean;
}

/** `12 chapters` as `12` and ` chapters`: the key is the place, so a number keeps its reels. */
function piecesOf(text: string): readonly Piece[] {
  return text
    .split(/(\d(?:[\d.,\u00A0\u202F]*\d)?)/)
    .map((piece, index) => ({ key: String(index), text: piece, number: index % 2 === 1 }))
    .filter((piece) => piece.text !== '');
}

/** Characters with their distance from the end: 9 to 10 keeps the ones' reel and adds a tens'. */
const placesOf = (number: string) =>
  number.split('').map((character, index) => ({ character, place: number.length - index }));

export interface RollingTextProps {
  /** A finished, translated line with a number in it, such as `12 chapters read`. */
  readonly text: string;
  readonly className?: string;
}

/**
 * A line whose digits roll to their new value when it changes, each on its own reel, so only the
 * ones that differ move (DESIGN.md §5). It never moves on its first paint. Assistive tech gets the
 * line as one piece, and copying it takes the shown digits only.
 */
export function RollingText({ text, className }: RollingTextProps) {
  return (
    <span data-slot="rolling-text" className={cn('tabular-nums', className)}>
      <span className="sr-only select-none">{text}</span>
      <span aria-hidden="true" className="isolate">
        {piecesOf(text).map((piece) =>
          piece.number ? (
            <span key={piece.key} className="whitespace-nowrap">
              {placesOf(piece.text).map(({ character, place }) =>
                /\d/.test(character) ? (
                  <span key={place} data-digit={character} className="rolling-digit">
                    {character}
                    <span className="rolling-digit-reel" />
                  </span>
                ) : (
                  character
                ),
              )}
            </span>
          ) : (
            piece.text
          ),
        )}
      </span>
    </span>
  );
}
