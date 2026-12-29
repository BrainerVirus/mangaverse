import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** A quieter 1px hairline outline without elevation shadow (e.g. the library Continue panel). */
  readonly quiet?: boolean | undefined;
}

/**
 * DESIGN.md §2.6: the card wears the theme's own edge (`--edge` at `--edge-width`) and its first
 * elevation step, so Hanko Pop draws a 2px ink frame with a hard offset, Sumi a 1.5px ink rule and
 * the soft themes a quiet line with a soft shadow. A consumer's border colour or width still wins.
 */
const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, quiet = false, ...props }, ref) => (
    <div
      ref={ref}
      className={
        // `border` stays outside the merge: it is the card's stable hook (`.rounded-box.border`)
        // and the merge would drop it for the edge width, which sorts after it and wins.
        `border ${cn(
          quiet
            ? 'rounded-box border-border bg-card text-card-foreground'
            : 'rounded-box border-(length:--edge-width) border-edge bg-card text-card-foreground shadow-sm',
          className,
        )}`
      }
      {...props}
    />
  ),
);
Card.displayName = 'Card';

/*
 * DESIGN density budget: 16px interiors (`p-4`), not 24. Consumers that set their own padding
 * keep it; the parts merge it over these defaults.
 */
const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex flex-col gap-1 p-4', className)} {...props} />
  ),
);
CardHeader.displayName = 'CardHeader';

interface CardTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  size?: 'title' | 'heading';
  /**
   * Heading level. 3 (the default) fits a card under a section h2; a card that sits
   * directly under the page h1 passes 2 so the outline never skips a level (#492).
   */
  level?: 2 | 3;
}

const CardTitle = React.forwardRef<HTMLHeadingElement, CardTitleProps>(
  ({ className, children, size = 'title', level = 3, ...props }, ref) => {
    const Heading = level === 2 ? 'h2' : 'h3';
    return (
      <Heading
        ref={ref}
        className={cn(size === 'title' ? 'type-title' : 'type-heading', className)}
        {...props}
      >
        {children}
      </Heading>
    );
  },
);
CardTitle.displayName = 'CardTitle';

const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p ref={ref} className={cn('type-body text-muted-foreground', className)} {...props} />
));
CardDescription.displayName = 'CardDescription';

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('p-4 pt-0', className)} {...props} />
  ),
);
CardContent.displayName = 'CardContent';

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex items-center p-4 pt-0', className)} {...props} />
  ),
);
CardFooter.displayName = 'CardFooter';

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent };
