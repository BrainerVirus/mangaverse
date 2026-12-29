import type { ReactNode } from 'react';
import { AmbientBackdrop } from '@app/design-system';

import { AppNotices } from '../components/AppNotices.js';

/**
 * Chromeless onboarding shell (Option A, Focused Flow): keeps the title bar (drawn
 * above by AppLayout) and the ambient backdrop, drops the sidebar, tablet rail and
 * phone bottom navigation. The route owns the scroller so the wizard's sticky footer
 * stays anchored while the step scrolls.
 */
export function OnboardingLayout({ children }: { children: ReactNode }) {
  return (
    <div data-onboarding-shell className="fixed inset-0 flex h-dvh overflow-hidden overscroll-none">
      <AmbientBackdrop />
      <main
        id="main-content"
        tabIndex={-1}
        data-onboarding-scroller
        className="scroll-fade-overlay-y relative min-h-0 min-w-0 flex-1 scroll-pb-24 overflow-x-hidden overflow-y-auto overscroll-y-contain outline-none"
      >
        {/* In-flow notice stack, like the app shell: install guidance, storage errors and
            the update prompt belong on the setup screen too. */}
        <AppNotices />
        {children}
      </main>
    </div>
  );
}
