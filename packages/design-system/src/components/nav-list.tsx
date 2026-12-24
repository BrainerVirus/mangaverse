import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '../lib/cn.js';
import { DividedList } from './divided-list.js';
import { ListRow } from './list-row.js';
import { Card } from './ui/card.js';

export interface NavListProps extends React.HTMLAttributes<HTMLUListElement> {
  /**
   * `card` (the default) wraps the list in one `Card`, its single resting outline. Use `none` where
   * a surface already exists, like a `Sheet`, a `SettingsSection` or another `Card`, so cards never
   * nest (DESIGN.md §7.3).
   */
  surface?: 'card' | 'none';
  /** `auto` puts the rows two abreast from 896px of room, for a page that is only this list. */
  columns?: 'one' | 'auto';
}

/**
 * A list of navigation links: a `DividedList` of `NavRow`s, hairlines between rows and no border
 * per row. It stays a plain list of links (Tab moves between them; no roving), so name the region
 * around it (a `nav` with `aria-label`) when it is a page's navigation.
 */
export function NavList({ surface = 'card', columns = 'one', className, ...props }: NavListProps) {
  const auto = columns === 'auto';
  const rows = (
    <DividedList
      className={cn(
        'p-1',
        auto && '@4xl:grid @4xl:grid-cols-2 @4xl:gap-1 @4xl:divide-y-0',
        className,
      )}
      {...props}
    />
  );
  const list = auto ? <div className="@container">{rows}</div> : rows;
  return surface === 'card' ? <Card>{list}</Card> : list;
}

export interface NavRowProps {
  /** The destination's name, one line. */
  title: React.ReactNode;
  /** A one-line summary of the current value ("Hanko Pop, dark"), not a paragraph. */
  value?: React.ReactNode;
  /** A decorative leading icon, hidden from screen readers. */
  icon?: React.ReactNode;
  /** Trailing content before the chevron, like a count `Badge`. */
  trailing?: React.ReactNode;
  /** Show the trailing chevron (default). Turn it off for rows that run an action in place. */
  chevron?: boolean;
  /** The row is the page on screen: `aria-current="page"` plus the selected tint (split layouts). */
  current?: boolean;
  /** The destination for the default `<a>`. */
  href?: string;
  /**
   * The link element to render instead of `<a href>`, like a router link:
   * `render={<Link to="/settings/theme" />}`. Its children are replaced by the row's content.
   */
  render?: React.ReactElement<Record<string, unknown>>;
}

/**
 * One row of a `NavList`: a link rendered as the `ListRow` `nav` tone with a leading icon, a title
 * over a one-line value, and a trailing badge and chevron. The whole row is the target (56px floor).
 */
export function NavRow({
  title,
  value,
  icon,
  trailing,
  chevron = true,
  current = false,
  href,
  render,
}: NavRowProps) {
  // `group/nav-row` lets the title read the row's selected state; `data-current` drives the tint.
  const rowProps = {
    className: 'group/nav-row',
    ...(current ? { 'aria-current': 'page' as const, 'data-current': '' } : {}),
  };
  const content = (
    <>
      {icon !== undefined ? (
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-5"
        >
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col gap-1 text-start">
        <span className="type-label truncate group-data-current/nav-row:font-semibold">
          {title}
        </span>
        {value !== undefined ? (
          <span className="type-meta truncate text-muted-foreground">{value}</span>
        ) : null}
      </span>
      {trailing}
      {chevron ? (
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
        />
      ) : null}
    </>
  );
  return (
    <li>
      <ListRow tone="nav" padding="none" asChild>
        {render === undefined ? (
          <a href={href} {...rowProps}>
            {content}
          </a>
        ) : (
          React.cloneElement(render, { ...rowProps, children: content })
        )}
      </ListRow>
    </li>
  );
}
