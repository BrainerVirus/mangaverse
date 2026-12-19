import type { ReactNode } from 'react';
import { AmbientBackdrop } from '@app/design-system';

/**
 * Chromeless onboarding shell (Option A, Focused Flow): keeps the title bar (drawn
 * above by AppLayout) and the ambient backdrop, drops the sidebar, tablet rail and
 * phone bottom navigation. The route owns the scroller so the floating ActionBar
 * stays anchored while the step scrolls.
 */
export function OnboardingLayout({ children }: { children: ReactNode }) {
  return (
    <div data-onboarding-shell className="relative flex overflow-hidden">
      <AmbientBackdrop />
      <main
        id="main-content"
        tabIndex={-1}
        data-onboarding-scroller
        className="scroll-fade-overlay-y min-w-0 flex-1 overflow-auto outline-none"
      >
        {children}
      </main>
    </div>
  );
}
