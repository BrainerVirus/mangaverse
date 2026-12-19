/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EmptyState } from '../LocalizedStates.js';

afterEach(cleanup);

describe('empty states wear the active theme pet', () => {
  it('Given the first-run library, Then a calm decorative pet, an h2 and outward actions render', async () => {
    const user = userEvent.setup();
    const browse = vi.fn<() => void>();
    const discover = vi.fn<() => void>();
    const restore = vi.fn<() => void>();
    document.documentElement.dataset.pet = 'momo';
    render(
      <EmptyState
        type="no-library"
        action={{ label: 'Browse providers', onClick: browse }}
        secondaryAction={{ label: 'Go to Discover', onClick: discover }}
        tertiaryAction={{ label: 'Restore a backup', onClick: restore }}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Your library is empty' })).toBeVisible();
    const pet = document.querySelector('svg[data-slot="theme-pet"]');
    expect(pet).toHaveAttribute('data-pet', 'momo');
    expect(pet).toHaveAttribute('data-scene', 'empty');
    expect(pet).toHaveAttribute('data-mood', 'content');
    expect(pet).toHaveAttribute('aria-hidden', 'true');
    // An empty state is not an announcement: no live region.
    expect(screen.queryByRole('status')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Browse providers' }));
    await user.click(screen.getByRole('button', { name: 'Go to Discover' }));
    await user.click(screen.getByRole('button', { name: 'Restore a backup' }));
    expect([browse, discover, restore].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
    delete document.documentElement.dataset.pet;
  });

  it('Given no search results, Then the curious pet with a magnifier and the wider-scope action render', () => {
    render(
      <EmptyState
        type="no-results"
        action={{ label: 'Search all sources', onClick: vi.fn<() => void>() }}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'No results found' })).toBeVisible();
    expect(document.querySelector('svg[data-slot="theme-pet"]')).toHaveAttribute(
      'data-scene',
      'noresults',
    );
    expect(screen.getByRole('button', { name: 'Search all sources' })).toBeVisible();
  });

  it('Given an empty state that is not a status page, Then it keeps the plain icon state', () => {
    render(<EmptyState type="no-backups" />);
    expect(document.querySelector('svg[data-slot="theme-pet"]')).toBeNull();
    expect(screen.getByText('No backups found')).toBeInTheDocument();
  });
});
