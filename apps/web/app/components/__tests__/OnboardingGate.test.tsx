import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act, type ComponentProps, type ReactElement } from 'react';

import { OnboardingGate as ActualOnboardingGate } from '../OnboardingGate.js';
import { rememberAccountResumeTarget, takeAccountResumeTarget } from '../../lib/account-resume.js';

const navigate = vi.fn<() => void>();
const invalidateQueries = vi.fn<(options: unknown) => Promise<void>>(async () => undefined);
const setQueryData = vi.fn<(key: unknown, value: unknown) => void>();
const signal = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    announce: () => {
      for (const listener of [...listeners]) listener();
    },
  };
});
let onboardingState: {
  status: 'not_started' | 'completed';
  currentStep: 'welcome' | 'provider';
  completedSteps: readonly string[];
} = {
  status: 'not_started',
  currentStep: 'welcome',
  completedSteps: [],
};
let pathname = '/library';
let search: Record<string, unknown> = {};
/** The last page that finished loading; the address can already name the next one. */
let arrivedAt: string | undefined;
const loadRouteChunk = vi.fn<(route: unknown) => Promise<void>>(async () => undefined);
const router = { loadRouteChunk, routesByPath: { '/discover': 'discover route' } };
let dbStatus: 'loading' | 'ready' | 'error' = 'ready';
let probeData: boolean | undefined = true;
let signedIn: boolean | undefined;
let keyNeeded = false;
/** Whether the gate's remote-completion check has resolved for this render. */
let onboardingCheckDone = true;
let accountId: string | null = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let lastAccountId: string | null = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let desktop = false;
let syncConfigured = true;

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname, search }),
  useNavigate: () => navigate,
  useRouter: () => router,
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ resolvedLocation: arrivedAt === undefined ? undefined : { pathname: arrivedAt } }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) => {
    if (queryKey[0] === 'local-data-probe') return { data: probeData };
    if (queryKey[0] === 'sync') {
      if (queryKey[1] === 'onboarding-check') {
        return { data: onboardingCheckDone ? true : undefined };
      }
      return {
        data:
          signedIn === undefined
            ? undefined
            : { signedIn, keyNeeded, accountId: signedIn ? accountId : null, lastAccountId },
      };
    }
    return { data: dbStatus === 'ready' ? onboardingState : undefined };
  },
  useQueryClient: () => ({ invalidateQueries, setQueryData }),
}));

vi.mock('../../lib/sync-session-signal.js', () => ({
  subscribeSyncSessionChanged: signal.subscribe,
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => ({}),
  useLocalDbStatus: () => dbStatus,
}));

vi.mock('../../features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => desktop,
}));

vi.mock('@/features/sync/config.js', () => ({
  readSyncConfig: () => (syncConfigured ? { url: 'https://sync.test', anonKey: 'anon' } : null),
}));

function OnboardingGate(props: Partial<ComponentProps<typeof ActualOnboardingGate>>) {
  return <ActualOnboardingGate initialCookie={null} fallback="Onboarding welcome" {...props} />;
}

/** Everything in the splash's markup; the stylesheet hides the last two for eight seconds. */
const SPLASH_TEXT = 'Loading…This is taking longer than usual.Reload';

const finishedState = {
  status: 'completed' as const,
  currentStep: 'provider' as const,
  completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
};

describe('OnboardingGate', () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = (ui: ReactElement) =>
    act(() => {
      root.render(ui);
    });

  beforeEach(() => {
    navigate.mockReset();
    loadRouteChunk.mockClear();
    delete document.documentElement.dataset.returning;
    arrivedAt = undefined;
    invalidateQueries.mockClear();
    setQueryData.mockClear();
    signal.listeners.clear();
    sessionStorage.clear();
    pathname = '/library';
    search = {};
    dbStatus = 'ready';
    probeData = true;
    signedIn = undefined;
    keyNeeded = false;
    onboardingCheckDone = true;
    accountId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    lastAccountId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    desktop = false;
    syncConfigured = true;
    onboardingState = {
      status: 'not_started',
      currentStep: 'welcome',
      completedSteps: [],
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  describe('web account gate', () => {
    it('keeps a signed-in landing visitor on the entry while keyNeeded is true, then routes once opened', () => {
      pathname = '/';
      signedIn = true;
      keyNeeded = true;
      onboardingState = finishedState;

      render(<OnboardingGate landing="Open your data gate">App content</OnboardingGate>);
      expect(container.textContent).toBe('Open your data gate');
      expect(navigate).not.toHaveBeenCalled();

      keyNeeded = false;
      render(<OnboardingGate landing="Open your data gate">App content</OnboardingGate>);
      expect(navigate).toHaveBeenCalledWith({ to: '/discover', replace: true });
    });

    it('sends a signed-out deep link to the landing with its path preserved', () => {
      signedIn = false;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(container.textContent).not.toContain('App content');
      expect(navigate).toHaveBeenCalledWith({
        to: '/',
        search: { signIn: true, redirect: '/library' },
        replace: true,
      });
    });

    it('shows the landing on the web entry and never paints app content while signed out', () => {
      pathname = '/';
      signedIn = false;
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(container.textContent).toBe('Public landing');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('paints only the loading surface while the session is unknown on a deep link', () => {
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(container.textContent).toBe(SPLASH_TEXT);
      expect(navigate).not.toHaveBeenCalled();
    });

    it('offers the landing and the returning-reader splash while the session is unknown on the web entry', () => {
      pathname = '/';
      dbStatus = 'loading';
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      // The stylesheet shows one of the two, from `data-returning` on the root.
      expect(container.querySelector('[data-launch-landing]')?.textContent).toBe('Public landing');
      expect(container.querySelector('[data-launch-splash="returning"]')).not.toBeNull();
      expect(container.textContent).not.toContain('App content');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('shows an invite link at once, without waiting behind the splash', () => {
      pathname = '/invite';
      dbStatus = 'loading';
      render(<OnboardingGate landing="Invite page">App content</OnboardingGate>);

      expect(container.textContent).toBe('Invite page');
      expect(container.querySelector('[data-launch-landing]')).toBeNull();
      expect(container.querySelector('[data-launch-splash]')).toBeNull();
    });

    it('shows the landing without a splash as soon as a returning reader is known to be signed out', () => {
      pathname = '/';
      dbStatus = 'loading';
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);
      const landing = container.querySelector('[data-launch-landing]');

      dbStatus = 'ready';
      signedIn = false;
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(container.querySelector('[data-launch-splash]')).toBeNull();
      expect(container.querySelector('[data-launch-landing]')).toBeNull();
      // The same element: the landing is revealed, not mounted again.
      expect(landing?.isConnected).toBe(true);
      expect(landing?.textContent).toBe('Public landing');
    });

    it('goes to Discover again when a signed-in reader comes back to the entry', () => {
      pathname = '/';
      signedIn = true;
      onboardingState = finishedState;
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);
      expect(navigate).toHaveBeenCalledTimes(1);

      pathname = '/search';
      render(<OnboardingGate>App content</OnboardingGate>);
      expect(container.textContent).toBe('App content');

      pathname = '/';
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);
      expect(navigate).toHaveBeenCalledTimes(2);
      expect(navigate).toHaveBeenLastCalledWith({ to: '/discover', replace: true });
    });

    it('treats a fresh browser (no stored snapshot) as signed out before the database answers', () => {
      dbStatus = 'loading';
      probeData = false;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(container.textContent).toBe(SPLASH_TEXT);
      expect(navigate).toHaveBeenCalledWith({
        to: '/',
        search: { signIn: true, redirect: '/library' },
        replace: true,
      });
    });

    it('holds the splash for a signed-in visitor on the entry and hands over to Discover', () => {
      pathname = '/';
      signedIn = true;
      onboardingState = finishedState;
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(container.textContent).toBe(SPLASH_TEXT);
      expect(navigate).toHaveBeenCalledWith({ to: '/discover', replace: true });
    });

    it('keeps the splash after the hand-off until the next page has loaded', () => {
      signedIn = true;
      onboardingState = finishedState;
      pathname = '/discover';
      arrivedAt = '/';

      render(<OnboardingGate>App content</OnboardingGate>);
      expect(container.querySelector('[data-launch-splash]')).not.toBeNull();
      expect(container.textContent).not.toContain('App content');

      arrivedAt = '/discover';
      render(<OnboardingGate>App content</OnboardingGate>);
      expect(container.querySelector('[data-launch-splash]')).toBeNull();
      expect(container.textContent).toBe('App content');
    });

    it.each(['/', '/invite'])(
      'keeps %s after a sign-in on it until the next page has loaded',
      (entry) => {
        const slow = 'This is taking longer than usual.Reload';
        pathname = entry;
        arrivedAt = entry;
        signedIn = false;
        render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);
        expect(container.textContent).toBe('Public landing');

        signedIn = true;
        onboardingState = finishedState;
        render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);
        expect(container.textContent).toBe(`Public landing${slow}`);

        pathname = '/discover';
        render(<OnboardingGate>App content</OnboardingGate>);
        expect(container.textContent).toBe(`Public landing${slow}`);

        arrivedAt = '/discover';
        render(<OnboardingGate>App content</OnboardingGate>);
        expect(container.textContent).toBe('App content');

        // The next visit to the entry is a start again.
        pathname = '/';
        render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);
        expect(container.textContent).toBe(SPLASH_TEXT);
      },
    );

    it('fetches Discover beside the database for a returning reader only', () => {
      pathname = '/';
      dbStatus = 'loading';

      render(<OnboardingGate landing="Landing">App content</OnboardingGate>);
      expect(loadRouteChunk).not.toHaveBeenCalled();

      act(() => root.unmount());
      root = createRoot(container);
      document.documentElement.dataset.returning = '';
      render(<OnboardingGate landing="Landing">App content</OnboardingGate>);
      expect(loadRouteChunk).toHaveBeenCalledWith('discover route');
    });

    it('offers a reload on the splash, as a link that works without scripts', () => {
      pathname = '/';
      signedIn = true;
      render(<OnboardingGate landing="Landing">App content</OnboardingGate>);
      const reload = container.querySelector('[data-launch-splash] [data-launch-slow] a');
      expect(reload?.textContent).toBe('Reload');
      // The same address: its search terms and shop are kept.
      expect(reload?.getAttribute('href')).toBe('');
    });

    it('keeps one splash from the first frame to the next page, so its clock runs on', () => {
      pathname = '/';
      dbStatus = 'loading';
      document.documentElement.dataset.returning = '';
      const splash = () => container.querySelector('[data-launch-slow]');
      render(<OnboardingGate landing="Landing">App content</OnboardingGate>);
      const first = splash();
      expect(first).not.toBeNull();

      dbStatus = 'ready';
      signedIn = true;
      onboardingState = finishedState;
      render(<OnboardingGate landing="Landing">App content</OnboardingGate>);
      expect(splash()).toBe(first);

      pathname = '/discover';
      arrivedAt = '/';
      render(<OnboardingGate>App content</OnboardingGate>);
      expect(splash()).toBe(first);
    });

    it('does not keep an invite for a reader who was signed in all along', () => {
      pathname = '/invite';
      arrivedAt = '/invite';
      dbStatus = 'loading';
      render(<OnboardingGate landing="Invite page">App content</OnboardingGate>);
      expect(container.textContent).toBe('Invite page');

      dbStatus = 'ready';
      signedIn = true;
      onboardingState = finishedState;
      render(<OnboardingGate landing="Invite page">App content</OnboardingGate>);
      expect(container.textContent).toBe(SPLASH_TEXT);
    });

    it('hands a signed-in visitor back to the preserved destination', () => {
      pathname = '/';
      signedIn = true;
      onboardingState = finishedState;
      search = { signIn: true, redirect: '/search' };
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(navigate).toHaveBeenCalledWith({ to: '/search', replace: true });
    });

    it('honours the preserved destination again after a sign-out and a second sign-in', () => {
      pathname = '/';
      signedIn = true;
      onboardingState = finishedState;
      const renderEntry = () =>
        render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      renderEntry();
      expect(navigate).toHaveBeenCalledWith({ to: '/discover', replace: true });

      navigate.mockClear();
      signedIn = false;
      search = { signIn: true, redirect: '/settings/app' };
      renderEntry();
      expect(navigate).not.toHaveBeenCalled();

      navigate.mockClear();
      signedIn = true;
      renderEntry();
      expect(navigate).toHaveBeenCalledWith({ to: '/settings/app', replace: true });
    });

    it('ignores an unsafe preserved destination', () => {
      pathname = '/';
      signedIn = true;
      onboardingState = finishedState;
      search = { signIn: true, redirect: '//evil.test/steal' };
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(navigate).toHaveBeenCalledWith({ to: '/discover', replace: true });
    });

    it('sends a signed-in visitor to setup when onboarding is unfinished', () => {
      signedIn = true;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(navigate).toHaveBeenCalledWith({ to: '/onboarding', replace: true });
    });

    it('keeps a signed-in visitor on onboarding', () => {
      pathname = '/onboarding';
      signedIn = true;
      render(
        <OnboardingGate>
          <div>Onboarding content</div>
        </OnboardingGate>,
      );

      expect(container.textContent).toBe('Onboarding content');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('treats a database that failed to open as a closed gate', () => {
      dbStatus = 'error';
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(container.textContent).toBe(SPLASH_TEXT);
      expect(navigate).toHaveBeenCalledWith({
        to: '/',
        search: { signIn: true, redirect: '/library' },
        replace: true,
      });
    });

    it('checkpoints the reading route for its account before an expired session closes the gate', () => {
      pathname = '/reader/dev-md-ch-1';
      signedIn = true;
      onboardingState = finishedState;
      const renderGate = () =>
        render(
          <OnboardingGate>
            <div>App content</div>
          </OnboardingGate>,
        );

      renderGate();
      expect(navigate).not.toHaveBeenCalled();

      // A refused refresh or revocation: the local session is gone.
      signedIn = false;
      renderGate();

      expect(navigate).toHaveBeenCalledWith({
        to: '/',
        search: { signIn: true, redirect: '/reader/dev-md-ch-1' },
        replace: true,
      });
      // Scoped to the account that was reading there; nothing is left over.
      expect(takeAccountResumeTarget('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toEqual({
        kind: 'match',
        path: '/reader/dev-md-ch-1',
      });
    });

    it('hands a re-authenticated account back to its checkpointed route', () => {
      rememberAccountResumeTarget('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '/reader/dev-md-ch-1');
      pathname = '/';
      signedIn = true;
      onboardingState = finishedState;
      // No route in the URL: a same-account hand-off does not depend on it.
      search = { signIn: true };
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(navigate).toHaveBeenCalledWith({ to: '/reader/dev-md-ch-1', replace: true });
    });

    it('never hands one account a route checkpointed by another', () => {
      rememberAccountResumeTarget('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '/reader/dev-md-ch-1');
      pathname = '/';
      signedIn = true;
      accountId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      onboardingState = finishedState;
      // The ended session left its own path in the URL; it belongs to that session.
      search = { signIn: true, redirect: '/search' };
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(navigate).toHaveBeenCalledWith({ to: '/discover', replace: true });
    });

    it('scopes a cold deep link to the account this profile last signed in with', () => {
      // A reload can find the session already gone; the local profile still knows
      // which account it belonged to, so the deep link is not left unscoped.
      pathname = '/reader/dev-md-ch-1';
      signedIn = false;
      const renderGate = () =>
        render(
          <OnboardingGate>
            <div>App content</div>
          </OnboardingGate>,
        );

      renderGate();
      expect(navigate).toHaveBeenCalledWith({
        to: '/',
        search: { signIn: true, redirect: '/reader/dev-md-ch-1' },
        replace: true,
      });

      // A different account signs in with that path still in the URL.
      pathname = '/';
      signedIn = true;
      accountId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      onboardingState = finishedState;
      search = { signIn: true, redirect: '/reader/dev-md-ch-1' };
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(navigate).toHaveBeenLastCalledWith({ to: '/discover', replace: true });
    });

    it('re-reads the local session when another tab announces a session change', () => {
      pathname = '/library';
      signedIn = true;
      onboardingState = finishedState;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(invalidateQueries).not.toHaveBeenCalled();
      signal.announce();
      expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['sync', 'overview'] });
    });

    it('holds a fresh signed-in tab on the loading surface until the remote completion check resolves', () => {
      pathname = '/library';
      signedIn = true;
      onboardingState = { status: 'not_started', currentStep: 'welcome', completedSteps: [] };
      onboardingCheckDone = false;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(container.textContent).toBe(SPLASH_TEXT);
      expect(container.textContent).not.toContain('App content');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('keeps the landing on a fresh signed-in tab until the remote completion check resolves', () => {
      pathname = '/';
      signedIn = true;
      onboardingState = { status: 'not_started', currentStep: 'welcome', completedSteps: [] };
      onboardingCheckDone = false;
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(container.textContent).toBe('Public landing');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('skips onboarding after the remote completion check returns a completed account', () => {
      pathname = '/';
      signedIn = true;
      onboardingState = finishedState;
      onboardingCheckDone = true;
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(container.textContent).toBe(SPLASH_TEXT);
      expect(navigate).toHaveBeenCalledWith({ to: '/discover', replace: true });
    });

    it('routes a fresh signed-in account with no remote completion to onboarding once checked', () => {
      pathname = '/library';
      signedIn = true;
      onboardingState = { status: 'not_started', currentStep: 'welcome', completedSteps: [] };
      onboardingCheckDone = false;
      const renderGate = () =>
        render(
          <OnboardingGate>
            <div>App content</div>
          </OnboardingGate>,
        );

      renderGate();
      expect(navigate).not.toHaveBeenCalled();

      onboardingCheckDone = true;
      renderGate();
      expect(navigate).toHaveBeenCalledWith({ to: '/onboarding', replace: true });
    });

    it('re-reads both the session and onboarding rows when another tab announces a session change', () => {
      pathname = '/library';
      signedIn = true;
      onboardingState = finishedState;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      signal.announce();
      expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['sync', 'overview'] });
      expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['onboarding'] });
    });

    it('keeps the local-only app of a build without sync configured', () => {
      syncConfigured = false;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(container.textContent).toBe('Onboarding welcome');
      expect(navigate).toHaveBeenCalledWith({ to: '/onboarding', replace: true });
    });
  });

  describe('desktop gate', () => {
    beforeEach(() => {
      desktop = true;
    });

    it('redirects unfinished onboarding users to /onboarding', () => {
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(navigate).toHaveBeenCalledWith({ to: '/onboarding', replace: true });
    });

    it('does not redirect when onboarding is finished', () => {
      onboardingState = finishedState;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(navigate).not.toHaveBeenCalled();
    });

    it('does not redirect while already on onboarding', () => {
      pathname = '/onboarding';
      render(
        <OnboardingGate>
          <div>Onboarding content</div>
        </OnboardingGate>,
      );

      expect(navigate).not.toHaveBeenCalled();
    });

    it('does not redirect on nested onboarding paths', () => {
      pathname = '/onboarding/onboarding';
      render(
        <OnboardingGate>
          <div>Onboarding content</div>
        </OnboardingGate>,
      );

      expect(navigate).not.toHaveBeenCalled();
    });

    it('undoes a probe redirect when the database answers finished', () => {
      dbStatus = 'loading';
      probeData = false;
      pathname = '/search';

      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );
      expect(navigate).toHaveBeenCalledWith({ to: '/onboarding', replace: true });

      navigate.mockClear();
      pathname = '/onboarding';
      dbStatus = 'ready';
      onboardingState = finishedState;

      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(navigate).toHaveBeenCalledWith({ to: '/search', replace: true });
    });

    it('does not leave onboarding when a finished user opens it themselves', () => {
      pathname = '/onboarding';
      probeData = false;
      onboardingState = finishedState;

      render(
        <OnboardingGate>
          <div>Onboarding content</div>
        </OnboardingGate>,
      );

      expect(navigate).not.toHaveBeenCalled();
    });

    it('does not bounce a finished user back when a stale refetch reads unfinished', () => {
      pathname = '/onboarding';
      probeData = false;
      onboardingState = finishedState;

      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );
      expect(navigate).not.toHaveBeenCalled();

      navigate.mockClear();
      pathname = '/library';
      onboardingState = { status: 'not_started', currentStep: 'welcome', completedSteps: [] };

      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(navigate).not.toHaveBeenCalled();
    });

    it('keeps the fresh web entry visible until a saved session can continue into onboarding', () => {
      pathname = '/';
      probeData = false;
      dbStatus = 'loading';
      const renderEntry = () =>
        render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      renderEntry();
      expect(container.textContent).toBe('Public landing');
      expect(navigate).not.toHaveBeenCalled();

      dbStatus = 'ready';
      signedIn = false;
      renderEntry();
      expect(container.textContent).toBe('Public landing');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('shows the shell from the done hint and trusts a completed DB over a stale setup hint', () => {
      pathname = '/';
      dbStatus = 'loading';
      const renderEntry = (cookie: 'done' | 'setup') =>
        render(
          <OnboardingGate initialCookie={cookie} landing="Public landing">
            App content
          </OnboardingGate>,
        );

      renderEntry('done');
      expect(container.textContent).toBe('App content');

      dbStatus = 'ready';
      onboardingState = { status: 'completed', currentStep: 'provider', completedSteps: [] };
      renderEntry('setup');
      expect(container.textContent).toBe('App content');
      expect(navigate).not.toHaveBeenCalled();
    });
  });
});
