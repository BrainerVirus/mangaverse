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
  it('lets the header wrap the actions at their own width', () => {
    render(<AppEntryPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'MangaVerse' })).toBeVisible();
    const library = screen.getByRole('link', { name: 'Open your library' });
    const discover = screen.getByRole('link', { name: 'Browse Discover' });
    expect(library).toHaveAttribute('href', '/library');
    expect(discover).toHaveAttribute('href', '/discover');

    const actions = library.parentElement!;
    expect(actions).toHaveClass('flex', 'flex-wrap');
    expect(actions).not.toHaveClass('flex-col');
    expect(actions).toContainElement(discover);
    expect(library).not.toHaveClass('w-full');
    expect(discover).not.toHaveClass('w-full');
  });
});
