/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHeader, PageHeaderAccessoryProvider } from '@app/design-system';
import { CONNECTIVITY_DEBOUNCE_MS } from '@/lib/connectivity-store.js';
import {
  ConnectivityAnnouncer,
  ConnectivityChip,
  SidebarConnectivity,
} from '../ConnectivityChip.js';

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
}

function mount(queryClient = new QueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <PageHeaderAccessoryProvider value={<ConnectivityChip />}>
        <PageHeader title="Library" />
      </PageHeaderAccessoryProvider>
      <SidebarConnectivity />
      <ConnectivityAnnouncer />
    </QueryClientProvider>,
  );
}

describe('quiet offline indicator', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Given online, Then there is no chip, no sidebar line and an empty polite region', () => {
    mount();
    expect(document.querySelector('[data-slot="connectivity-chip"]')).toBeNull();
    expect(document.querySelector('[data-slot="connectivity-sidebar"]')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('Given the connection drops, Then after the debounce the chip sits beside the title and one polite status explains what still works', () => {
    mount();
    setOnline(false);
    expect(document.querySelector('[data-slot="connectivity-chip"]')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS);
    });
    const chip = document.querySelector('[data-slot="connectivity-chip"]');
    expect(chip).toHaveTextContent('Offline');
    // The soft badge carries a 6px icon-to-text gap and its leading glyph.
    expect(chip).toHaveClass('bg-primary-soft', 'gap-1.5');
    expect(chip?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // Same flex line as the h1, decorative to AT, and never a second live region.
    expect(chip?.parentElement).toBe(
      screen.getByRole('heading', { name: 'Library' }).parentElement,
    );
    expect(chip).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent(
      'You are offline. Your library and downloads still work.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelector('[data-slot="connectivity-sidebar"]')).toHaveTextContent(
      'Offline · library works',
    );
  });

  it('Given offline with a paused query, When it returns, Then the chip says Syncing 1…, then disappears', () => {
    const queryClient = new QueryClient();
    mount(queryClient);
    setOnline(false);
    act(() => {
      vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS);
    });
    // A fetch that failed offline waits behind the connection (offlineFirst pauses its retry).
    const query = queryClient
      .getQueryCache()
      .build(queryClient, { queryKey: ['paused'], queryFn: () => Promise.resolve(1) });
    vi.spyOn(query, 'state', 'get').mockReturnValue({
      ...query.state,
      fetchStatus: 'paused',
    });
    setOnline(true);
    act(() => {
      vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS);
    });
    expect(document.querySelector('[data-slot="connectivity-chip"]')).toHaveTextContent(
      'Syncing 1…',
    );
    expect(screen.getByRole('status')).toHaveTextContent('Back online. Syncing 1 changes.');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(document.querySelector('[data-slot="connectivity-chip"]')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('Given a flapping connection under 3s, Then no chip ever appears', () => {
    mount();
    setOnline(false);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    setOnline(true);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(document.querySelector('[data-slot="connectivity-chip"]')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});
