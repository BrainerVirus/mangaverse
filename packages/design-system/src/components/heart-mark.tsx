import { Heart } from '../icons/index.js';
import { cn } from '../lib/cn.js';

export interface HeartMarkProps {
  readonly filled: boolean;
  readonly className?: string;
}

/** A heart that fills from its middle when its control is on. Decorative: the control has the name. */
export function HeartMark({ filled, className }: HeartMarkProps) {
  return (
    <span
      aria-hidden="true"
      data-slot="heart-mark"
      data-filled={filled}
      className="grid place-items-center"
    >
      <Heart className={cn('col-start-1 row-start-1', className)} />
      <Heart
        className={cn(
          'col-start-1 row-start-1 fill-current transition-transform duration-standard ease-stamp',
          filled ? 'scale-100' : 'scale-0',
          className,
        )}
      />
    </span>
  );
}
