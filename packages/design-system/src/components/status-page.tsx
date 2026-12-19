import * as React from 'react';
import { cn } from '../lib/cn.js';

export interface StatusPageProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  /** The theme pet scene (or any decorative art); it never carries the page's meaning alone. */
  illustration?: React.ReactNode;
  /** Short code or category above the heading ("Error 404", "Nothing here yet"). */
  eyebrow?: React.ReactNode;
  /** The page's one h1 (an h2 when `headingLevel` is 2, for a state inside another page). */
  title: React.ReactNode;
  /** Plain-words reason and what is safe ("Your library is safe"). */
  description?: React.ReactNode;
  /** A control that sits between the copy and the actions, such as a search field. */
  search?: React.ReactNode;
  /** Primary and secondary recovery actions, in reading order (full width on phones). */
  actions?: React.ReactNode;
  /** A quiet third path: a text link or ghost button. */
  tertiary?: React.ReactNode;
  /** Disclosure with technical details for bug reports. */
  details?: React.ReactNode;
  /** `page` is a whole route; `compact` is an empty state inside a page that has its own header. */
  size?: 'page' | 'compact';
  headingLevel?: 1 | 2;
  /** Moves focus to the heading once, when the page first renders (a route error, a 404). */
  focusHeading?: boolean;
  /** Polite one-line announcement for assistive technology. Defaults to the title when it is text; an empty string renders no live region. */
  announce?: string;
}

function focusOnce(node: HTMLElement | null) {
  node?.focus({ preventScroll: true });
}

/**
 * The status page pattern (Sumi & the Theme Pets): an illustration, a code eyebrow, one
 * heading, the reason, recovery actions (primary, secondary, tertiary) and optional details.
 * It draws no panel of its own; the page's canvas and the theme pet carry it. Layout and the
 * 280/340/380 illustration sizes are in the design system stylesheet (`data-slot="status-page"`)
 * so the actions stack full width on phones with 44px targets and sit in a row above 600px.
 */
export const StatusPage = React.forwardRef<HTMLElement, StatusPageProps>(
  (
    {
      illustration,
      eyebrow,
      title,
      description,
      search,
      actions,
      tertiary,
      details,
      size = 'page',
      headingLevel = 1,
      focusHeading = false,
      announce,
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const Heading = headingLevel === 1 ? 'h1' : 'h2';
    const announcement = announce ?? (typeof title === 'string' ? title : undefined);
    return (
      <section
        ref={ref}
        data-slot="status-page"
        data-size={size}
        className={cn('flex flex-col items-center gap-5 text-center', className)}
        {...props}
      >
        {illustration !== undefined && illustration !== null ? (
          <div data-slot="status-page-art">{illustration}</div>
        ) : null}
        <div data-slot="status-page-copy" className="flex flex-col items-center gap-2.5">
          {eyebrow !== undefined && eyebrow !== null ? (
            <span className="type-eyebrow text-muted-foreground">{eyebrow}</span>
          ) : null}
          <Heading
            ref={focusHeading ? focusOnce : undefined}
            tabIndex={-1}
            className="type-display-lg text-foreground outline-none"
          >
            {title}
          </Heading>
          {description !== undefined && description !== null ? (
            <p className="type-body max-w-prose text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {search}
        {actions !== undefined && actions !== null ? (
          <div data-slot="status-page-actions">{actions}</div>
        ) : null}
        {tertiary}
        {details}
        {children}
        {announcement !== undefined && announcement !== '' ? (
          <output data-slot="status-page-live" className="sr-only">
            {announcement}
          </output>
        ) : null}
      </section>
    );
  },
);
StatusPage.displayName = 'StatusPage';
