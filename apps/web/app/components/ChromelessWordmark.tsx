import { cn } from '@app/design-system';
import { BrandLogo } from './BrandLogo.js';

/** The chromeless pages' wordmark: the logo and the name, as the shell and landing draw it. */
export function ChromelessWordmark({ className }: { readonly className?: string }) {
  return (
    <p className={cn('flex items-center gap-2.5 text-foreground', className)}>
      <BrandLogo />
      {/* oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes. */}
      <span className="type-wordmark text-xl">MangaVerse</span>
    </p>
  );
}
