import { cn } from '@app/design-system';
import type { ReactNode, Ref } from 'react';

interface StreetSceneProps {
  readonly farLayer?: Ref<SVGSVGElement>;
  readonly nearLayer?: Ref<SVGSVGElement>;
  readonly children: ReactNode;
}

const SKYLINE_WIDTH = 1200;

/** A row of roofs, the same on every visit. */
function skyline(seed: number): string {
  let path = 'M0 200';
  for (let x = 0, index = 0; x < SKYLINE_WIDTH; index += 1) {
    const width = 26 + ((index * 17) % 34);
    const top = 40 + ((index * seed) % 97);
    path += `V${top}h${width}`;
    if (index % 3 === 0) path += 'l10-24 10 24';
    x += width + (index % 3 === 0 ? 20 : 0);
  }
  return `${path}V200z`;
}

/** Wider than the screen, so the parallax never shows its end. */
const LAYER =
  'absolute bottom-6 left-0 w-300 max-w-none fill-foreground will-change-transform tablet:w-500 desktop:w-600';

/** The street's fixed box: sky, two rows of far roofs and the pavement, in theme colours. */
export function StreetScene({ farLayer, nearLayer, children }: StreetSceneProps) {
  return (
    <div className="relative -mx-4 h-92 overflow-hidden bg-linear-to-b from-background to-muted tablet:mx-0 tablet:h-96 tablet:rounded-box desktop:h-120">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <span className="absolute top-6 right-12 size-20 rounded-full bg-primary desktop:right-24 desktop:size-24" />
        <svg
          ref={farLayer}
          viewBox={`0 0 ${SKYLINE_WIDTH} 200`}
          preserveAspectRatio="none"
          className={cn(LAYER, 'h-60 opacity-10 desktop:h-72')}
        >
          <path d={skyline(37)} />
        </svg>
        <svg
          ref={nearLayer}
          viewBox={`0 0 ${SKYLINE_WIDTH} 200`}
          preserveAspectRatio="none"
          className={cn(LAYER, 'h-40 opacity-15')}
        >
          <path d={skyline(53)} />
        </svg>
        <span className="absolute inset-x-0 bottom-0 h-7 border-t-4 border-edge bg-surface" />
      </div>
      {children}
    </div>
  );
}
