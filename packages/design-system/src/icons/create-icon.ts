import { createElement, forwardRef, memo } from 'react';
import type { ForwardRefExoticComponent, RefAttributes, SVGProps } from 'react';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  /** Width and height; a `size-*` class wins over it. */
  readonly size?: number | string;
}

export type IconComponent = ForwardRefExoticComponent<IconProps & RefAttributes<SVGSVGElement>>;

/** The little move an icon makes when it is pointed at or pressed (`icons.css`). */
export type IconMotion =
  | 'beat'
  | 'blink'
  | 'down'
  | 'draw'
  | 'drop'
  | 'fan'
  | 'grow'
  | 'hop'
  | 'knobs'
  | 'left'
  | 'lean'
  | 'lid'
  | 'look'
  | 'needle'
  | 'page'
  | 'right'
  | 'ring'
  | 'sway'
  | 'swap'
  | 'turn'
  | 'turn-back'
  | 'up'
  | 'write';

/**
 * One stroke: the path, or the parts it belongs to and the path. `a`, `b` and `c` are the parts that
 * move, `ink` is filled with the icon's colour.
 */
type Stroke = string | readonly [parts: string, path: string];

const partClass = (parts: string) =>
  parts
    .split(' ')
    .map((part) => `icon-${part}`)
    .join(' ');

/** Draws one icon of the MangaVerse set on its 24px grid. Decorative unless it gets a name. */
export function createIcon(
  name: string,
  motion: IconMotion | null,
  ...strokes: readonly Stroke[]
): IconComponent {
  const drawing = strokes.map((stroke) => {
    const [parts, d] = typeof stroke === 'string' ? [null, stroke] : stroke;
    return createElement('path', {
      key: d,
      d,
      className: parts === null ? undefined : partClass(parts),
    });
  });
  const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon(
    { size = 24, className, children, ...props },
    ref,
  ) {
    const named =
      props['aria-label'] !== undefined ||
      props['aria-labelledby'] !== undefined ||
      props.role !== undefined;
    return createElement(
      'svg',
      {
        ref,
        xmlns: 'http://www.w3.org/2000/svg',
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': named ? undefined : true,
        'data-icon-motion': motion ?? undefined,
        ...props,
        className: `icon icon-${name}${className ? ` ${className}` : ''}`,
      },
      drawing,
      children,
    );
  });
  Icon.displayName = `Icon(${name})`;
  return memo(Icon) as unknown as IconComponent;
}
