import { cn } from '@app/design-system';
import type { ReactNode, Ref } from 'react';

interface StreetSceneProps {
  readonly farLayer?: Ref<SVGSVGElement>;
  readonly nearLayer?: Ref<SVGSVGElement>;
  /** One line on the pavement, under the shops. */
  readonly onPavement?: ReactNode;
  readonly children: ReactNode;
}

const SKYLINE_WIDTH = 2400;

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
const LAYER = 'absolute bottom-13.5 left-0 w-600 max-w-none fill-foreground';

export function Moon() {
  return <span className="absolute top-6.5 right-1/7 size-21 rounded-full bg-primary opacity-90" />;
}

/** The kerb is over the shops, so all of them stand on the same line. */
export function Pavement({ children }: { readonly children?: ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-7 border-t-4 border-edge bg-surface px-4 tablet:px-6 desktop:px-8">
      {children}
    </div>
  );
}

/**
 * The street's box, from edge to edge: sky, two rows of far roofs and the pavement, in theme
 * colours. On a phone it takes the height the rest of the page leaves (`data-page-fill`); wider,
 * its height is fixed.
 */
export function StreetScene({ farLayer, nearLayer, onPavement, children }: StreetSceneProps) {
  return (
    <div
      data-page-fill=""
      className="@container-size relative h-30 shrink-0 grow overflow-hidden bg-linear-to-b from-background to-muted tablet:h-117.5 tablet:grow-0 desktop:h-135"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <Moon />
        <svg
          ref={farLayer}
          viewBox={`0 0 ${SKYLINE_WIDTH} 200`}
          preserveAspectRatio="none"
          className={cn(LAYER, 'street-far-roofs opacity-10')}
        >
          <path d={skyline(37)} />
        </svg>
        <svg
          ref={nearLayer}
          viewBox={`0 0 ${SKYLINE_WIDTH} 200`}
          preserveAspectRatio="none"
          className={cn(LAYER, 'street-near-roofs opacity-15')}
        >
          <path d={skyline(53)} />
        </svg>
      </div>
      {children}
      <Pavement>{onPavement}</Pavement>
    </div>
  );
}
