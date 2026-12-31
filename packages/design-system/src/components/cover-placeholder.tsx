import * as React from 'react';
import { BookOpen } from '../icons/index.js';
import { cn } from '../lib/cn.js';

export interface CoverPlaceholderProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Decorative by default; the title beside the cover names the work. */
  'aria-hidden'?: boolean | 'true' | 'false';
}

/**
 * The 2:3 cover placeholder: the theme's box shape and edge on the quiet fill, with the
 * theme's cover texture and a centred muted BookOpen glyph. Purely decorative.
 */
const CoverPlaceholder = React.forwardRef<HTMLDivElement, CoverPlaceholderProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="cover-placeholder"
      aria-hidden="true"
      className={cn(
        'aspect-2/3 flex items-center justify-center overflow-hidden rounded-box edge bg-muted texture-cover',
        className,
      )}
      {...props}
    >
      <BookOpen aria-hidden="true" className="size-8 text-muted-foreground" />
    </div>
  ),
);
CoverPlaceholder.displayName = 'CoverPlaceholder';

export { CoverPlaceholder };
