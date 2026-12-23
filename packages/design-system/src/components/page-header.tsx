import * as React from 'react';
import { ArrowLeft } from 'lucide-react';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { cn } from '../lib/cn.js';

const PageHeaderAccessoryContext = React.createContext<React.ReactNode>(null);

/**
 * A node every page header shows beside its title, supplied once by the shell (the quiet
 * "Offline" chip). It sits in the title row's own flex line, so it adds no height of its own.
 */
export function PageHeaderAccessoryProvider({
  value,
  children,
}: {
  readonly value: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  return <PageHeaderAccessoryContext value={value}>{children}</PageHeaderAccessoryContext>;
}

export interface PageHeaderProps {
  title: string;
  description?: string;
  count?: number;
  countLabel?: string;
  /** A back control above the title, for the detail pages that are reached from a list. */
  back?: { label: string; onClick: () => void };
  /** Badges or other status rows that belong under the description, inside the title column. */
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  /**
   * Icon buttons (`size="title"`) that end the title's own line. The line never wraps: the title is cut
   * before a late accessory (the "Offline" chip) could push anything below it.
   */
  titleActions?: React.ReactNode;
  className?: string;
}

function titleClassName(title: string, sharesLine: boolean, hasCount: boolean): string {
  if (!sharesLine) return cn('type-display-lg min-w-0 break-words', !hasCount && 'flex-1');
  return cn(
    // The padding keeps descenders inside the box that `truncate` clips.
    '-my-1 type-display-lg min-w-0 truncate py-1',
    // A long word ("Perpustakaan") steps down instead of being cut beside the icons.
    title.length > 11 && '@max-sm:type-title @max-xs:type-heading',
  );
}

export function PageHeader({
  title,
  description,
  count,
  countLabel,
  back,
  meta,
  actions,
  titleActions,
  className,
}: PageHeaderProps) {
  const accessory = React.use(PageHeaderAccessoryContext);
  return (
    // The header is its own container: the actions row reacts to the width of the content
    // column, not the viewport, so a narrow main column in a wide window still wraps.
    <div data-page-header className={cn('@container', className)}>
      <div className="flex flex-col gap-3 @xl:flex-row @xl:flex-wrap @xl:items-end @xl:justify-between">
        <div className={cn('flex min-w-0 flex-col gap-2', titleActions !== undefined && 'w-full')}>
          {back ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ms-2 w-fit"
              onClick={back.onClick}
            >
              <ArrowLeft aria-hidden />
              {back.label}
            </Button>
          ) : null}
          <div
            className={cn(
              'flex items-center',
              titleActions === undefined ? 'flex-wrap gap-3' : 'gap-2',
            )}
          >
            <h1 className={titleClassName(title, titleActions !== undefined, count !== undefined)}>
              {title}
            </h1>
            {count !== undefined ? (
              <Badge size="meta" variant="soft">
                {count} {countLabel ?? (count === 1 ? 'item' : 'items')}
              </Badge>
            ) : null}
            {accessory}
            {titleActions === undefined ? null : (
              <div className="ms-auto flex shrink-0 items-center gap-2">{titleActions}</div>
            )}
          </div>
          {description ? <p className="type-body text-muted-foreground">{description}</p> : null}
          {meta ? <div className="flex flex-wrap gap-2">{meta}</div> : null}
        </div>
        {actions ? (
          // Actions keep their own width and wrap at every size; they never stretch into a stack.
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
    </div>
  );
}
