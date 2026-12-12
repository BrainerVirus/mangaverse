import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';

const Skeleton = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      // The theme's canvas texture (DESIGN.md §2.6) prints on the placeholder fill: screentone
      // dots in Sumi, hatching in Gekiga, plain in Hanko Pop. It drops out under more contrast.
      className={cn(
        'animate-pulse rounded-control bg-muted texture-canvas motion-reduce:animate-none',
        className,
      )}
      {...props}
    />
  ),
);
Skeleton.displayName = 'Skeleton';

export { Skeleton };
