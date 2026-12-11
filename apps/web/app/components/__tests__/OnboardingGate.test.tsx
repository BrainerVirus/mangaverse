import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act, type ComponentProps, type ReactElement } from 'react';

import { OnboardingGate as ActualOnboardingGate } from '../OnboardingGate.js';

const navigate = vi.fn<() => void>();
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
let dbStatus: 'loading' | 'ready' | 'error' = 'ready';
let probeData: boolean | undefined = true;
let signedIn: boolean | undefined;
let desktop = false;
let syncConfigured = true;

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname, search }),
  useNavigate: () => navigate,
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) => {
    if (queryKey[0] === 'local-data-probe') return { data: probeData };
    if (queryKey[0] === 'sync') {
      return { data: signedIn === undefined ? undefined : { signedIn } };
    }
    return { data: dbStatus === 'ready' ? onboardingState : undefined };
  },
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
    pathname = '/library';
    search = {};
    dbStatus = 'ready';
    probeData = true;
    signedIn = undefined;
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

      expect(container.textContent).toBe('Loading…');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('keeps the landing while the session is unknown on the web entry', () => {
      pathname = '/';
      dbStatus = 'loading';
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(container.textContent).toBe('Public landing');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('treats a fresh browser (no stored snapshot) as signed out before the database answers', () => {
      dbStatus = 'loading';
      probeData = false;
      render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );

      expect(container.textContent).toBe('Loading…');
      expect(navigate).toHaveBeenCalledWith({
        to: '/',
        search: { signIn: true, redirect: '/library' },
        replace: true,
      });
    });

    it('renders the app for a signed-in visitor and leaves the landing for the destination', () => {
      pathname = '/';
      signedIn = true;
      onboardingState = finishedState;
      render(<OnboardingGate landing="Public landing">App content</OnboardingGate>);

      expect(container.textContent).toBe('App content');
      expect(navigate).toHaveBeenCalledWith({ to: '/library', replace: true });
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
      expect(navigate).toHaveBeenCalledWith({ to: '/library', replace: true });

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

      expect(navigate).toHaveBeenCalledWith({ to: '/library', replace: true });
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

      expect(container.textContent).toBe('Loading…');
      expect(navigate).toHaveBeenCalledWith({
        to: '/',
        search: { signIn: true, redirect: '/library' },
        replace: true,
      });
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
