/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDefaultAppSettings } from '@app/shared';
import { settingsQueryKeys } from '@/features/settings';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { useShortcutsHelpStore } from '@/stores/useShortcutsHelpStore';
import { HotkeyManager } from '../../lib/hotkeys/index.js';
import { useShellHotkeys } from '../../components/shell/use-shell-hotkeys.js';
import { useSidebarToggleHotkey } from '../../components/shell/use-sidebar-toggle-hotkey.js';
import { ShellHotkeysProvider } from '../shell-hotkeys-provider.js';

vi.mock('../local-db-provider.js', () => ({
  useLocalDb: () => ({ id: 'db' }),
  useLocalDbStatus: () => 'ready' as const,
}));

function Probe({ navigate }: { readonly navigate: (to: string) => void }) {
  useShellHotkeys({ runtime: 'web', pathname: '/library', navigate });
  useSidebarToggleHotkey();
  return null;
}

function pressKey(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    document.body.dispatchEvent(event);
  });
  return event;
}

afterEach(() => {
  cleanup();
  HotkeyManager.resetInstance();
  useCommandPaletteStore.setState({ isOpen: false, query: '' });
  useShortcutsHelpStore.setState({ isOpen: false, pending: false });
  useLayoutStore.setState({
    deviceLayout: 'desktop',
    sidebarOpen: true,
    sidebarExpanded: false,
    navSheetOpen: false,
  });
});

describe('ShellHotkeysProvider', () => {
  it('wires the persisted setting into the provider and follows optimistic settings updates live', async () => {
    const navigate = vi.fn<(to: string) => void>();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 10 * 60 * 1000 } },
    });
    const base = getDefaultAppSettings();
    client.setQueryData(settingsQueryKeys.app(), {
      settings: { ...base, suspendCharacterShortcuts: true },
    });

    render(
      <QueryClientProvider client={client}>
        <ShellHotkeysProvider platform="mac">
          <Probe navigate={navigate} />
        </ShellHotkeysProvider>
      </QueryClientProvider>,
    );

    expect(pressKey('/').defaultPrevented).toBe(false);
    expect(pressKey('?', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);

    expect(pressKey('k', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    expect(pressKey('k', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(pressKey('b', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(false);
    expect(pressKey('b', { metaKey: true }).defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);

    await act(async () => {
      client.setQueryData(settingsQueryKeys.app(), {
        settings: { ...base, suspendCharacterShortcuts: false },
      });
    });
    await waitFor(() => expect(pressKey('/').defaultPrevented).toBe(true));
    expect(navigate).toHaveBeenLastCalledWith('/search');
    expect(pressKey('?', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(useShortcutsHelpStore.getState().isOpen).toBe(true);

    await act(async () => {
      useShortcutsHelpStore.setState({ isOpen: false });
      client.setQueryData(settingsQueryKeys.app(), {
        settings: { ...base, suspendCharacterShortcuts: true },
      });
    });
    await waitFor(() => expect(pressKey('/').defaultPrevented).toBe(false));
    navigate.mockClear();
    expect(pressKey('/').defaultPrevented).toBe(false);
    expect(pressKey('?', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
  });
});
