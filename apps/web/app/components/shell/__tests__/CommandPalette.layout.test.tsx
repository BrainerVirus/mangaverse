import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { PlatformProvider } from '@/providers/platform-provider.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { CommandPalette } from '../CommandPalette.js';

// Local commands need the local database; the rest is the shipped palette.
vi.mock('../useLocalCommands.js', () => ({
  useLocalCommands: () => [],
  useLibraryTargetCommands: () => [],
}));

async function renderPalette() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <PlatformProvider>
            <CommandPalette />
          </PlatformProvider>
        </ThemeProvider>
      </QueryClientProvider>
    ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/library'] }),
  });
  await act(async () => {
    render(<RouterProvider router={router as never} />);
    await router.load();
  });
}

const setLayout = (deviceLayout: 'desktop' | 'mobile') =>
  act(async () => {
    useLayoutStore.setState({ deviceLayout });
  });

const palette = () => screen.queryByRole('dialog', { name: 'Command palette' });

describe('CommandPalette across layouts', () => {
  beforeEach(() => {
    setInAppReducedMotionPreference(true);
    useLayoutStore.setState({ deviceLayout: 'desktop' });
    useCommandPaletteStore.setState({ isOpen: false, query: '' });
  });

  afterEach(() => {
    setInAppReducedMotionPreference(false);
  });

  it('Given the palette open on a wide window, When the window narrows to a phone, Then it closes instead of staying armed and hidden', async () => {
    await renderPalette();
    await act(async () => {
      useCommandPaletteStore.getState().open();
    });
    expect(palette()).not.toBeNull();

    await setLayout('mobile');
    expect(palette()).toBeNull();
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);

    // Widening again shows nothing nobody reopened.
    await setLayout('desktop');
    expect(palette()).toBeNull();
  });

  it('Given the palette closed on a wide window, When the layout narrows and widens, Then it stays closed and still opens on request', async () => {
    await renderPalette();
    await setLayout('mobile');
    await setLayout('desktop');
    expect(palette()).toBeNull();
    await act(async () => {
      useCommandPaletteStore.getState().open();
    });
    expect(palette()).not.toBeNull();
  });

  it('Given the palette open, Then an Esc chip beside the field closes it for a pointer, outside the tab order', async () => {
    await renderPalette();
    await act(async () => {
      useCommandPaletteStore.getState().open();
    });

    const chip = screen.getByRole('button', { name: 'Close command palette' });
    expect(chip).toHaveTextContent('Esc');
    expect(chip).toHaveAttribute('tabindex', '-1');

    await act(async () => {
      chip.click();
    });
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });
});
