import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act, type ComponentProps } from 'react';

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
let dbStatus: 'loading' | 'ready' | 'error' = 'ready';
let probeData: boolean | undefined = true;
let signedIn: boolean | undefined;

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname }),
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

function OnboardingGate(props: Partial<ComponentProps<typeof ActualOnboardingGate>>) {
  return <ActualOnboardingGate initialCookie={null} fallback="Onboarding welcome" {...props} />;
}

describe('OnboardingGate', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    navigate.mockReset();
    pathname = '/library';
    dbStatus = 'ready';
    probeData = true;
    signedIn = undefined;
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

  it('redirects unfinished onboarding users to /onboarding', () => {
    act(() => {
      root.render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );
    });

    expect(navigate).toHaveBeenCalledWith({ to: '/onboarding', replace: true });
  });

  it('does not redirect when onboarding is finished', () => {
    onboardingState = {
      status: 'completed',
      currentStep: 'provider',
      completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
    };

    act(() => {
      root.render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );
    });

    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not redirect while already on onboarding', () => {
    pathname = '/onboarding';

    act(() => {
      root.render(
        <OnboardingGate>
          <div>Onboarding content</div>
        </OnboardingGate>,
      );
    });

    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not redirect on nested onboarding paths', () => {
    pathname = '/onboarding/onboarding';

    act(() => {
      root.render(
        <OnboardingGate>
          <div>Onboarding content</div>
        </OnboardingGate>,
      );
    });

    expect(navigate).not.toHaveBeenCalled();
  });

  it('undoes a probe redirect when the database answers finished', () => {
    // The probe can read "fresh" while the database turns out finished
    // (Electron's native file, a browser without OPFS/IDB enumeration). The
    // redirect lands on /onboarding before the database answers; when it
    // answers finished, the gate must send the user back where they were
    // instead of stranding them in setup.
    dbStatus = 'loading';
    probeData = false;
    pathname = '/search';

    act(() => {
      root.render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );
    });
    expect(navigate).toHaveBeenCalledWith({ to: '/onboarding', replace: true });

    navigate.mockClear();
    pathname = '/onboarding';
    dbStatus = 'ready';
    onboardingState = {
      status: 'completed',
      currentStep: 'provider',
      completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
    };

    act(() => {
      root.render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );
    });

    expect(navigate).toHaveBeenCalledWith({ to: '/search', replace: true });
  });

  it('does not leave onboarding when a finished user opens it themselves', () => {
    // Replay from Settings reaches /onboarding without any probe redirect;
    // a finished database must not bounce that intentional visit back out.
    pathname = '/onboarding';
    probeData = false;
    onboardingState = {
      status: 'completed',
      currentStep: 'provider',
      completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
    };

    act(() => {
      root.render(
        <OnboardingGate>
          <div>Onboarding content</div>
        </OnboardingGate>,
      );
    });

    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not bounce a finished user back when a stale refetch reads unfinished', () => {
    // Regression (WebKit fallback under load): after Skip, the optimistic
    // finished state lands on /library, then the post-mutation refetch can
    // read the pre-skip row (flush not yet durable) and flip back to
    // unfinished. The gate must remember it already observed finished this
    // session; a later unfinished answer is necessarily stale and must not
    // bounce the user into setup.
    pathname = '/onboarding';
    probeData = false;
    onboardingState = {
      status: 'completed',
      currentStep: 'provider',
      completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
    };

    act(() => {
      root.render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );
    });
    expect(navigate).not.toHaveBeenCalled();

    navigate.mockClear();
    pathname = '/library';
    onboardingState = {
      status: 'not_started',
      currentStep: 'welcome',
      completedSteps: [],
    };

    act(() => {
      root.render(
        <OnboardingGate>
          <div>App content</div>
        </OnboardingGate>,
      );
    });

    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps the fresh web entry visible until a saved session can continue into onboarding', () => {
    pathname = '/';
    probeData = false;
    dbStatus = 'loading';
    const renderEntry = () =>
      act(() => root.render(<OnboardingGate landing="Public landing">App content</OnboardingGate>));

    renderEntry();
    expect(container.textContent).toBe('Public landing');
    expect(navigate).not.toHaveBeenCalled();

    dbStatus = 'ready';
    signedIn = false;
    renderEntry();
    expect(container.textContent).toBe('Public landing');
    expect(navigate).not.toHaveBeenCalled();

    signedIn = true;
    renderEntry();
    expect(container.textContent).not.toContain('Public landing');
    expect(navigate).toHaveBeenCalledWith({ to: '/onboarding', replace: true });
  });

  it('shows the shell from the done hint and trusts a completed DB over a stale setup hint', () => {
    pathname = '/';
    dbStatus = 'loading';
    const renderEntry = (cookie: 'done' | 'setup') =>
      act(() =>
        root.render(
          <OnboardingGate initialCookie={cookie} landing="Public landing">
            App content
          </OnboardingGate>,
        ),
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
