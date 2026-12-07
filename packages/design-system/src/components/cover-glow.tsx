import * as React from 'react';
import { cn } from '../lib/cn.js';

export interface CoverGlowProps extends React.HTMLAttributes<HTMLDivElement> {
  /** The resolved cover URL. Omit it while the cover is still loading. */
  src?: string | undefined;
}

/**
 * DESIGN.md §2.3 — the detail page's cover glow: a blurred, saturated enlargement of the
 * cover behind the header. It is decorative (`aria-hidden`, no pointer events) and clipped
 * by its positioned parent; the shared stylesheet hides it when the glass profile is not
 * full or transparency is reduced.
 */
export function CoverGlow({ src, className, ...props }: CoverGlowProps) {
  if (src === undefined) return null;

  return (
    <div
      {...props}
      aria-hidden="true"
      data-cover-glow=""
      className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}
    >
      <img src={src} alt="" className="cover-glow" />
    </div>
  );
}
CoverGlow.displayName = 'CoverGlow';
