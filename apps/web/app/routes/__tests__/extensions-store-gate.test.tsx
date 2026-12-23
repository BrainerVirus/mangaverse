/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import type * as RouterModule from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  channel: 'stable',
  search: {} as Record<string, unknown>,
  matches: [] as unknown[],
}));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
  createLazyFileRoute: () => (options: object) => ({ options, useSearch: () => mocks.search }),
  useChildMatches: ({ select }: { select: (matches: unknown[]) => unknown }) =>
    select(mocks.matches),
  useNavigate: () => {
    throw new Error('classic page');
  },
  Outlet: () => <p>settings page</p>,
}));
vi.mock('../../lib/app-channel.js', () => ({
  currentAppChannel: () => mocks.channel,
  currentAppVersion: () => '1.0.0',
}));
vi.mock('../../features/store/index.js', () => ({
  StorePage: ({ sourceId }: { readonly sourceId?: string }) => <p>store {sourceId}</p>,
}));

import { Route } from '../extensions.lazy.js';

const Page = (Route as unknown as { options: { component: ComponentType } }).options.component;
/** Which of the three screens the address opens. */
function opened(channel: string, search: Record<string, unknown>, matches: unknown[] = []) {
  Object.assign(mocks, { channel, search, matches });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    render(<Page />);
  } catch (error) {
    return (error as Error).message;
  }
  return screen.getByText(/store|settings/).textContent?.trim();
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('/extensions', () => {
  it('is the store on nightly only', () => {
    expect(opened('nightly', { source: 'kumo' })).toBe('store kumo');
    cleanup();
    expect(opened('stable', { source: 'kumo' })).toBe('classic page');
  });

  it("keeps today's install links and the settings of a source on nightly", () => {
    for (const search of [{ install: true }, { recipe: true }, { key: true }, { reinstall: 'x' }]) {
      expect(opened('nightly', search)).toBe('classic page');
      cleanup();
    }
    const match = { routeId: '/extensions/$providerId', pathname: '/extensions/kumo' };
    expect(opened('nightly', {}, [match])).toBe('settings page');
  });
});
