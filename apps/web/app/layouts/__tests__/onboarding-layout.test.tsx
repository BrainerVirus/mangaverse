/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../components/AppNotices.js', () => ({
  AppNotices: () => <div data-testid="app-notices" />,
}));
vi.mock('@app/design-system', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  AmbientBackdrop: () => <div data-testid="ambient" />,
}));

import { OnboardingLayout } from '../OnboardingLayout.js';

describe('OnboardingLayout', () => {
  it('renders the shared notice stack inside the scroller before the wizard content without shell navigation', () => {
    const { container } = render(
      <OnboardingLayout>
        <div data-testid="wizard-child" />
      </OnboardingLayout>,
    );

    const shell = container.querySelector('[data-onboarding-shell]');
    const main = container.querySelector('main#main-content');
    const notices = screen.getByTestId('app-notices');
    const child = screen.getByTestId('wizard-child');
    expect(shell).not.toBeNull();
    expect(main).not.toBeNull();
    expect(shell!.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['fixed', 'inset-0', 'h-dvh', 'overflow-hidden', 'overscroll-none']),
    );
    expect(main!.className.split(/\s+/)).toEqual(
      expect.arrayContaining([
        'min-h-0',
        'overflow-x-hidden',
        'overflow-y-auto',
        'overscroll-y-contain',
      ]),
    );
    expect(main).toContainElement(notices);
    expect(main).toContainElement(child);
    expect(notices.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('ambient')).toBeInTheDocument();
    expect(container.querySelector('aside')).toBeNull();
    expect(container.querySelector('nav')).toBeNull();
  });
});
