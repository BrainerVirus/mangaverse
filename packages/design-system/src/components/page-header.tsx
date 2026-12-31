import * as React from 'react';
import { ChevronLeft } from '../icons/index.js';
import { Badge } from './ui/badge.js';
import { buttonSizes, buttonVariants } from './ui/button-variants.js';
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

/** Back control placed on the title's own line for sub-pages reached from a parent hub or list. */
export interface PageHeaderBack {
  readonly label: string;
  readonly onClick: () => void;
  /** Visibility override, such as hiding the back button when a split parent rail is on screen. */
  readonly className?: string;
}

const PageHeaderBackContext = React.createContext<PageHeaderBack | undefined>(undefined);

/**
 * Supplies a sub-page back button to the child route's own `PageHeader`, so a parent shell
 * (such as Settings on a phone) places the round back control on the child's title line instead
 * of stacking a separate link above it. An explicit `back` prop on `PageHeader` wins.
 */
export function PageHeaderBackProvider({
  value,
  children,
}: {
  readonly value: PageHeaderBack | undefined;
  readonly children: React.ReactNode;
}) {
  return <PageHeaderBackContext value={value}>{children}</PageHeaderBackContext>;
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
  /** A round chevron back control on the title's own line, for sub-pages reached from a list. */
  back?: PageHeaderBack;
  /** Badges or other status rows that belong under the description, inside the title column. */
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  /**
   * Icon buttons (`size="title"`) that end the title's own line. The line never wraps: the title is
   * cut before a late accessory (the "Offline" chip) could push anything below it.
   */
  titleActions?: React.ReactNode;
  /**
   * The header lies over full-bleed art: one 44px row, 12px from the art's sides and 20px from its
   * top, with the title and the actions on solid dark discs that read over any picture. It shows no
   * count or description.
   */
  overArt?: boolean;
  /**
   * One 44px row at every width: the title, the description as a quiet note beside or under it and
   * the actions. For a page whose content needs the height. Nothing that changes in it moves the page.
   */
  inline?: boolean;
  className?: string;
}

/** Takes back `PageContainer`'s gutters down to the art's own 12px, without moving what follows. */
const ART_ROW =
  'pointer-events-none relative top-1 z-10 -mx-1 flex h-11 items-center gap-3 tablet:-top-1 tablet:-mx-3 desktop:-top-3 desktop:-mx-9';

function ArtHeader({ title, actions, className }: PageHeaderProps) {
  const accessory = React.use(PageHeaderAccessoryContext);
  return (
    <div data-page-header="" className={cn(ART_ROW, className)}>
      <h1 className="art-disc flex h-11 min-w-0 items-center px-4 type-art-title">
        <span className="truncate">{title}</span>
      </h1>
      <span className="shrink-0 rounded-badge bg-background empty:hidden">{accessory}</span>
      {actions ? (
        <div className="pointer-events-auto ms-auto flex shrink-0 gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

interface TitleRowProps {
  readonly back: PageHeaderBack | undefined;
  readonly title: PageHeaderProps['title'];
  readonly count: PageHeaderProps['count'];
  readonly countLabel: PageHeaderProps['countLabel'];
  readonly countReserve: PageHeaderProps['countReserve'];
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

function TitleRow({ back, title, count, countLabel, countReserve, titleActions }: TitleRowProps) {
  const accessory = React.use(PageHeaderAccessoryContext);
  const badge =
    count !== undefined ? (
      <Badge
        size="meta"
        variant="soft"
        className={cn(
          countReserve !== undefined &&
            'max-tablet:col-start-1 max-tablet:row-start-1 max-tablet:justify-self-start',
        )}
      >
        {count} {countLabel ?? (count === 1 ? 'item' : 'items')}
      </Badge>
    ) : null;
  const headingRow = (
    <div
      className={cn(
        'flex min-w-0 flex-1 items-center',
        titleActions === undefined ? 'flex-wrap gap-3' : 'gap-2',
      )}
    >
      <h1 className={cn(titleClassName({ title, count, countReserve, titleActions }))}>{title}</h1>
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
      {accessory}
      {titleActions === undefined ? null : (
        <div className="ms-auto flex shrink-0 items-center gap-2">{titleActions}</div>
      )}
    </div>
  );
  if (back === undefined) return headingRow;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <button
        type="button"
        data-page-back=""
        className={cn(
          buttonVariants.secondary,
          buttonSizes.title,
          'shrink-0 rounded-full',
          back.className,
        )}
        onClick={back.onClick}
      >
        <ChevronLeft aria-hidden="true" className="rtl:-scale-x-100" />
        <span className="sr-only">{back.label}</span>
      </button>
      {headingRow}
    </div>
  );
}

export function PageHeader(props: PageHeaderProps) {
  const {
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
  } = props;
  const contextBack = React.use(PageHeaderBackContext);
  const resolvedBack = back ?? contextBack;
  if (overArt) return <ArtHeader {...props} />;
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
    <div data-page-header className={cn('@container', className)}>
      <div className="flex flex-col gap-3 @xl:flex-row @xl:flex-wrap @xl:items-end @xl:justify-between">
        <div className={cn('flex min-w-0 flex-col gap-2', titleActions !== undefined && 'w-full')}>
          <TitleRow
            back={resolvedBack}
            title={title}
            count={count}
            countLabel={countLabel}
            countReserve={countReserve}
            titleActions={titleActions}
          />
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
