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
  /**
   * On a phone, keeps room for a count that arrives late, so a badge that wraps under the title
   * pushes nothing down. Pass the longest text it should hold, such as "888 results".
   */
  countReserve?: string;
  /** A back control above the title, for the detail pages that are reached from a list. */
  back?: { label: string; onClick: () => void };
  /** Badges or other status rows that belong under the description, inside the title column. */
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  /**
   * Icon buttons (`size="title"`) that end the title's own line. The line never wraps: the title is
   * cut before a late accessory (the "Offline" chip) could push anything below it.
   */
  titleActions?: React.ReactNode;
  /**
   * On a phone the header lies over full-bleed art: one 44px row with the title on a solid plate of
   * the page colour, so it reads over any picture, and no count or description. From the tablet
   * class it is the ordinary header.
   */
  overArt?: boolean;
  /**
   * One 44px row at every width: the title, the description as a quiet note beside or under it and
   * the actions. For a page whose content needs the height. Nothing that changes in it moves the page.
   */
  inline?: boolean;
  className?: string;
}

/** The plate under the title, or the accessory, while the header lies over art. */
const ART_PLATE = 'max-tablet:bg-background';

interface TitleRowProps {
  readonly title: PageHeaderProps['title'];
  readonly count: PageHeaderProps['count'];
  readonly countLabel: PageHeaderProps['countLabel'];
  readonly countReserve: PageHeaderProps['countReserve'];
  readonly overArt: boolean;
  readonly titleActions: PageHeaderProps['titleActions'];
}

function titleClassName({
  title,
  count,
  countReserve,
  titleActions,
}: Pick<TitleRowProps, 'title' | 'count' | 'countReserve' | 'titleActions'>): string {
  if (titleActions === undefined) {
    return cn(
      'type-display-lg min-w-0 break-words',
      count === undefined && (countReserve === undefined ? 'flex-1' : 'tablet:flex-1'),
    );
  }
  return cn(
    // The padding keeps descenders inside the box that `truncate` clips.
    '-my-1 type-display-lg min-w-0 truncate py-1',
    // A long word ("Perpustakaan") steps down instead of being cut beside the icons.
    title.length > 11 && '@max-sm:type-title @max-xs:type-heading',
  );
}

function TitleRow({
  title,
  count,
  countLabel,
  countReserve,
  overArt,
  titleActions,
}: TitleRowProps) {
  const accessory = React.use(PageHeaderAccessoryContext);
  const badge =
    count !== undefined ? (
      <Badge
        size="meta"
        variant="soft"
        className={cn(
          overArt && 'max-tablet:hidden',
          countReserve !== undefined &&
            'max-tablet:col-start-1 max-tablet:row-start-1 max-tablet:justify-self-start',
        )}
      >
        {count} {countLabel ?? (count === 1 ? 'item' : 'items')}
      </Badge>
    ) : null;
  return (
    <div
      className={cn(
        'flex items-center',
        titleActions === undefined ? 'flex-wrap gap-3' : 'gap-2',
        overArt && 'max-tablet:h-11 max-tablet:flex-nowrap',
      )}
    >
      <h1
        className={cn(
          titleClassName({ title, count, countReserve, titleActions }),
          overArt &&
            'max-tablet:type-heading max-tablet:flex max-tablet:h-11 max-tablet:flex-none max-tablet:items-center max-tablet:rounded-btn max-tablet:px-4',
          overArt && ART_PLATE,
        )}
      >
        {title}
      </h1>
      {countReserve === undefined ? (
        badge
      ) : (
        // Last in the row, so the empty room never opens a gap before the "Offline" chip. The
        // reserved text is generated content: nothing reads it, and it is not in the DOM's text.
        <div className="max-tablet:order-last max-tablet:inline-grid tablet:contents">
          <Badge
            aria-hidden
            size="meta"
            variant="soft"
            data-reserve={countReserve}
            className="invisible col-start-1 row-start-1 reserve-text tablet:hidden"
          />
          {badge}
        </div>
      )}
      {overArt && accessory != null ? (
        <span className={cn('empty:hidden max-tablet:rounded-badge', ART_PLATE)}>{accessory}</span>
      ) : (
        accessory
      )}
      {titleActions === undefined ? null : (
        <div className="ms-auto flex shrink-0 items-center gap-2">{titleActions}</div>
      )}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  count,
  countLabel,
  countReserve,
  back,
  meta,
  actions,
  titleActions,
  overArt = false,
  inline = false,
  className,
}: PageHeaderProps) {
  if (inline) {
    return (
      <div data-page-header className={cn('@container flex h-11 items-center gap-2.5', className)}>
        {/* One title line high, so the title stays where it is when a longer note no longer fits
            beside it and goes under it. */}
        <div className="flex h-lh min-w-0 flex-1 flex-wrap content-start items-center gap-x-2.5 type-title leading-none max-desktop:@phone:type-display-lg max-desktop:@phone:leading-none desktop:@sm:type-display-lg desktop:@sm:leading-none">
          <h1 className="max-w-full truncate">{title}</h1>
          <p className="max-w-full truncate font-sans type-meta leading-tight tracking-normal text-muted-foreground">
            {description}
          </p>
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2.5">{actions}</div> : null}
      </div>
    );
  }
  return (
    // The header is its own container: the actions row reacts to the width of the content
    // column, not the viewport, so a narrow main column in a wide window still wraps.
    <div
      data-page-header
      className={cn(
        '@container',
        overArt && 'max-tablet:pointer-events-none max-tablet:relative max-tablet:z-10',
        className,
      )}
    >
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
          <TitleRow
            title={title}
            count={count}
            countLabel={countLabel}
            countReserve={countReserve}
            overArt={overArt}
            titleActions={titleActions}
          />
          {description ? (
            <p className={cn('type-body text-muted-foreground', overArt && 'max-tablet:hidden')}>
              {description}
            </p>
          ) : null}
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
