/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    ...props
  }: { to: string; children: ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

import { AppEntryPage } from '../AppEntryPage.js';

afterEach(() => {
  cleanup();
});

describe('AppEntryPage', () => {
  it('stacks the actions with the container, not a fixed viewport breakpoint', () => {
    render(<AppEntryPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'MangaVerse' })).toBeVisible();
    const library = screen.getByRole('link', { name: 'Open your library' });
    const discover = screen.getByRole('link', { name: 'Browse Discover' });
    expect(library).toHaveAttribute('href', '/library');
    expect(discover).toHaveAttribute('href', '/discover');

    const actions = library.parentElement!;
    expect(actions).toHaveClass('flex', 'flex-col', 'gap-3', '@sm:flex-row', '@sm:flex-wrap');
    expect(actions).not.toHaveClass('sm:flex-row');
    expect(library).toHaveClass('w-full', '@sm:w-auto');
    expect(discover).toHaveClass('w-full', '@sm:w-auto');
  });
});
