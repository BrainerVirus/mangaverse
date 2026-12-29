import * as React from 'react';
import { brandTile, type BrandPet } from './brand-art.js';
import { cn } from '../lib/cn.js';

const SIZES = { sm: 'size-6', md: 'size-8', lg: 'size-9', xl: 'size-24' } as const;

/** The stylesheet's brand tokens; `applyThemeToRoot` paints them per theme. */
const TOKENS = {
  tile: 'var(--brand-tile)',
  ink: 'var(--brand-ink)',
  paper: 'var(--brand-paper)',
} as const;

export interface BrandMarkProps extends Omit<React.SVGAttributes<SVGSVGElement>, 'children'> {
  /** Whose head peeks over the book; Sumi is the brand face, `'auto'` follows `:root[data-pet]`. */
  pet?: BrandPet;
  /** 24, 32 or 36px; `xl` (96px) is the launch splash. */
  size?: keyof typeof SIZES;
}

/** The logo inside the app: decorative, because the product name always sits beside it. */
export function BrandMark({ pet = 'sumi', size = 'md', className, ...props }: BrandMarkProps) {
  return (
    <svg
      data-slot="brand-mark"
      data-pet={pet}
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={cn('shrink-0', SIZES[size], className)}
      dangerouslySetInnerHTML={{ __html: brandTile(TOKENS, 'app', pet) }}
      {...props}
    />
  );
}
