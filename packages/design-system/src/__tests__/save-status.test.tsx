import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { SaveStatus } from '../components/save-status.js';

function liveRegion(): HTMLOutputElement {
  const region = document.querySelector('[data-slot="save-status"] output');
  if (!(region instanceof HTMLOutputElement)) throw new Error('missing live region');
  return region;
}

describe('SaveStatus', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps one polite, atomic live region mounted from idle through every state', () => {
    const { rerender } = render(<SaveStatus state="idle" />);
    const region = liveRegion();
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveAttribute('aria-atomic', 'true');
    // `<output>` maps to the status role, so the region is found the way assistive tech finds it.
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('');

    rerender(<SaveStatus state="saving" />);
    expect(liveRegion()).toBe(region);
    expect(region).toHaveTextContent('Saving…');
    expect(region).toHaveClass('text-muted-foreground');

    rerender(<SaveStatus state="saved" />);
    expect(liveRegion()).toBe(region);
    expect(region).toHaveTextContent('Saved');
    expect(region).toHaveClass('text-success');

    rerender(<SaveStatus state="error" />);
    expect(liveRegion()).toBe(region);
    expect(region).toHaveTextContent("Couldn't save");
    expect(region).toHaveClass('text-destructive');
  });

  it('pairs every non-idle state with an icon hidden from screen readers', () => {
    for (const state of ['saving', 'saved', 'error'] as const) {
      const { unmount } = render(<SaveStatus state={state} />);
      const icons = liveRegion().querySelectorAll('svg');
      expect(icons).toHaveLength(1);
      expect(icons[0]).toHaveAttribute('aria-hidden', 'true');
      unmount();
    }
  });

  it('fades "Saved" out after 2s, and reduced motion drops the fade duration', () => {
    render(<SaveStatus state="saved" />);
    const saved = screen.getByText('Saved');
    expect(saved).toHaveClass(
      'animate-out',
      'fade-out',
      'delay-2000',
      'fill-mode-forwards',
      'motion-reduce:duration-0',
    );
  });

  it('offers Retry outside the live region on error and calls back', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn<() => void>();
    const { rerender } = render(<SaveStatus state="saved" onRetry={onRetry} />);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    rerender(<SaveStatus state="error" onRetry={onRetry} />);
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(liveRegion()).not.toContainElement(retry);
    await user.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('takes localised copy', () => {
    render(
      <SaveStatus
        state="error"
        onRetry={() => {}}
        labels={{ error: 'No se pudo guardar', retry: 'Reintentar' }}
      />,
    );
    expect(liveRegion()).toHaveTextContent('No se pudo guardar');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  });
});
