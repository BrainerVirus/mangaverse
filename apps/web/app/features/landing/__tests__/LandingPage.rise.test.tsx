/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type * as Motion from '@app/design-system/motion';

/**
 * The landing rise (m18) is a first-paint gesture: it reads the reduced-motion preference at
 * mount and never replays. Toggling the setting afterwards (either way) must not re-run it.
 */
const motionState = vi.hoisted(() => ({
  reduced: false,
  rises: [] as Array<{ targets: number; reducedMotion: boolean | undefined }>,
}));

vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({
    useSearch: ({
      select,
    }: {
      select: (search: { signIn?: boolean; redirect?: string }) => unknown;
    }) => select({}),
  }),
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

vi.mock('@app/design-system', () => ({
  AmbientBackdrop: () => null,
  BrandMark: () => null,
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Button: ({ children, ...props }: { children: ReactNode }) => (
    <button {...props}>{children}</button>
  ),
  Card: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Skeleton: () => null,
  notify: {},
  buttonSizes: { lg: '', default: '' },
  buttonVariants: { default: '', outline: '', ghost: '', secondary: '' },
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}));

vi.mock('../../../providers/local-db-provider.js', () => ({
  useLocalDb: () => ({}),
  useLocalDbStatus: () => 'ready',
  useLocalDbRetry: () => () => {},
}));

vi.mock('../../../features/sync/config.js', () => ({
  readSyncConfig: () => null,
}));

vi.mock('@app/design-system/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof Motion>();
  return {
    ...actual,
    useReducedMotion: () => motionState.reduced,
    landingRise: (target: unknown, opts?: { reducedMotion?: boolean }) => {
      motionState.rises.push({
        targets: Array.isArray(target) ? target.length : -1,
        reducedMotion: opts?.reducedMotion,
      });
      return {};
    },
  };
});

const { LandingPage } = await import('../LandingPage.js');

describe('LandingPage rise', () => {
  beforeEach(() => {
    motionState.reduced = false;
    motionState.rises = [];
  });

  afterEach(() => {
    cleanup();
  });

  it('Given motion allowed at mount, When the preference later turns reduced on and off, Then the rise runs once', () => {
    const { rerender } = render(<LandingPage />);
    // Two rising blocks now: the header and the hero/card grid.
    expect(motionState.rises).toEqual([{ targets: 2, reducedMotion: false }]);

    motionState.reduced = true;
    rerender(<LandingPage />);
    motionState.reduced = false;
    rerender(<LandingPage />);

    expect(motionState.rises).toHaveLength(1);
  });

  it('Given reduced motion at mount, Then the rise lands reduced at once and never replays when it turns off', () => {
    motionState.reduced = true;
    const { rerender } = render(<LandingPage />);
    expect(motionState.rises).toEqual([{ targets: 2, reducedMotion: true }]);

    motionState.reduced = false;
    rerender(<LandingPage />);

    expect(motionState.rises).toHaveLength(1);
  });
});
