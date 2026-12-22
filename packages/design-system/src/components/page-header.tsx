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
  className?: string;
}

export function PageHeader({
  title,
  description,
  count,
  countLabel,
  back,
  meta,
  actions,
  className,
}: PageHeaderProps) {
  const accessory = React.use(PageHeaderAccessoryContext);
  return (
    // The header is its own container: the actions row reacts to the width of the content
    // column, not the viewport, so a narrow main column in a wide window still wraps.
    <div data-page-header className={cn('@container', className)}>
      <div className="flex flex-col gap-3 @xl:flex-row @xl:flex-wrap @xl:items-end @xl:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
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
          <div className="flex flex-wrap items-center gap-3">
            <h1
              className={cn('type-display-lg min-w-0 break-words', count === undefined && 'flex-1')}
            >
              {title}
            </h1>
            {count !== undefined ? (
              <Badge size="meta" variant="soft">
                {count} {countLabel ?? (count === 1 ? 'item' : 'items')}
              </Badge>
            ) : null}
            {accessory}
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
