import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { NavList, NavRow } from '../components/nav-list.js';
import { ListRow } from '../components/list-row.js';

/** A stand-in for a router link: it renders an anchor from a `to` prop. */
const RouterLink = React.forwardRef<
  HTMLAnchorElement,
  React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }
>(({ to, children, ...props }, ref) => (
  <a ref={ref} href={`#${to}`} data-router="" {...props}>
    {children}
  </a>
));
RouterLink.displayName = 'RouterLink';

describe('NavList', () => {
  afterEach(() => {
    cleanup();
  });

  it('is one card around a divided list of links with no border per row', () => {
    render(
      <NavList aria-label="Settings">
        <NavRow href="#appearance" title="Appearance" value="Hanko Pop, dark" />
        <NavRow href="#reader" title="Reader" value="Paged, right to left" />
      </NavList>,
    );
    const list = screen.getByRole('list', { name: 'Settings' });
    expect(list).toHaveClass('divide-y');
    const card = list.parentElement;
    expect(card).toHaveClass('rounded-box', 'border-edge');
    const links = within(list).getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveClass('min-h-14', 'hover:bg-accent', 'focus-visible:ring-inset');
      expect(link.className).not.toMatch(/(^|\s)border(\s|$)/);
    }
    // The title and its one-line summary are the link's accessible name.
    expect(screen.getByRole('link', { name: /Appearance\s*Hanko Pop, dark/ })).toBeVisible();
  });

  it('drops the card where a surface already exists', () => {
    render(
      <NavList surface="none" aria-label="More">
        <NavRow href="#downloads" title="Downloads" />
      </NavList>,
    );
    const list = screen.getByRole('list', { name: 'More' });
    expect(list.parentElement).not.toHaveClass('rounded-box');
  });

  it('lies on the page without a card or hairlines, the answer on the title line', () => {
    render(
      <NavList surface="page" aria-label="Settings">
        <NavRow href="#reader" title="Reader" value="Right to left" valuePlacement="end" />
      </NavList>,
    );
    const list = screen.getByRole('list', { name: 'Settings' });
    expect(list).not.toHaveClass('divide-y');
    expect(list.parentElement).not.toHaveClass('rounded-box');
    const title = screen.getByText('Reader');
    expect(title.parentElement).not.toContainElement(screen.getByText('Right to left'));
  });

  it('marks only the current row aria-current="page" with its selected state', () => {
    render(
      <NavList aria-label="Settings">
        <NavRow href="#appearance" title="Appearance" current />
        <NavRow href="#reader" title="Reader" />
      </NavList>,
    );
    const current = screen.getByRole('link', { name: 'Appearance' });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveAttribute('data-current');
    const other = screen.getByRole('link', { name: 'Reader' });
    expect(other).not.toHaveAttribute('aria-current');
    expect(other).not.toHaveAttribute('data-current');
  });

  it('renders a router link through `render`, with icon, badge and chevron hidden as decoration', () => {
    render(
      <NavList aria-label="Extensions">
        <NavRow
          render={<RouterLink to="/extensions/mangadex" />}
          icon={<svg data-testid="icon" />}
          title="MangaDex"
          value="v2.4.0 · English"
          trailing={<span>3</span>}
        />
      </NavList>,
    );
    const link = screen.getByRole('link', { name: /MangaDex/ });
    expect(link).toHaveAttribute('href', '#/extensions/mangadex');
    expect(link).toHaveAttribute('data-router');
    expect(screen.getByTestId('icon').parentElement).toHaveAttribute('aria-hidden', 'true');
    const svgs = link.querySelectorAll('svg[aria-hidden="true"]');
    // The chevron is the trailing decoration after the badge.
    expect(svgs[svgs.length - 1]).toHaveClass('rtl:rotate-180');
    expect(link).toHaveTextContent('3');
  });

  it('lets a row drop its chevron for an in-place action', () => {
    render(
      <NavList aria-label="Actions">
        <NavRow href="#share" title="Share" chevron={false} />
      </NavList>,
    );
    expect(screen.getByRole('link', { name: 'Share' }).querySelector('svg')).toBeNull();
  });

  it('stays a list of links: Tab walks the rows in order', async () => {
    const user = userEvent.setup();
    render(
      <NavList aria-label="Settings">
        <NavRow href="#a" title="Appearance" />
        <NavRow href="#b" title="Reader" />
      </NavList>,
    );
    await user.tab();
    expect(screen.getByRole('link', { name: 'Appearance' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'Reader' })).toHaveFocus();
  });
});

describe('ListRow nav tone', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders its single child as the row with the row classes first', () => {
    const { container } = render(
      <ListRow tone="nav" padding="none" asChild>
        <a href="#x" className="group/nav-row">
          Row
        </a>
      </ListRow>,
    );
    const link = screen.getByRole('link', { name: 'Row' });
    // No wrapper: the link itself is the row.
    expect(container.firstElementChild).toBe(link);
    expect(link).toHaveClass('rounded-control', 'min-h-14', 'hover:bg-accent', 'group/nav-row');
  });

  it('leaves the existing tones unchanged without asChild', () => {
    render(
      <ListRow data-testid="row" tone="outline" padding="row">
        One
      </ListRow>,
    );
    const row = screen.getByTestId('row');
    expect(row.tagName).toBe('DIV');
    expect(row).toHaveClass('rounded-control', 'border', 'border-border', 'min-h-11');
  });
});
