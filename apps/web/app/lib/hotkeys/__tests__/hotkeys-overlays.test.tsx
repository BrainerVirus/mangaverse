import { useState, type ReactNode } from 'react';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  type ComboboxOption,
} from '@app/design-system';
import { HotkeyManager, HotkeysProvider, type HotkeyPlatform } from '../index.js';
import { useSidebarToggleHotkey } from '../../../components/shell/use-sidebar-toggle-hotkey.js';
import { useCommandPaletteStore } from '../../../stores/useCommandPaletteStore.js';
import { useLayoutStore } from '../../../stores/useLayoutStore.js';

beforeAll(() => {
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  HotkeyManager.resetInstance();
  useLayoutStore.setState({
    deviceLayout: 'desktop',
    sidebarOpen: true,
    sidebarExpanded: false,
    navSheetOpen: false,
  });
  useCommandPaletteStore.setState({ isOpen: false, query: '' });
});

function SidebarHotkeyProbe() {
  useSidebarToggleHotkey();
  return null;
}

function renderWithHotkey(ui: ReactNode, platform: HotkeyPlatform = 'mac') {
  return render(
    <HotkeysProvider platform={platform}>
      <SidebarHotkeyProbe />
      {ui}
    </HotkeysProvider>,
  );
}

function pressKey(target: EventTarget, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function watchSidebarChanges() {
  const changes: boolean[] = [];
  const unsubscribe = useLayoutStore.subscribe((state, previous) => {
    if (state.sidebarOpen !== previous.sidebarOpen) changes.push(state.sidebarOpen);
  });
  return { changes, unsubscribe };
}

const OPTIONS: readonly ComboboxOption[] = [
  { value: 'en', label: 'English' },
  { value: 'ja', label: 'Japanese' },
];

function OverlayHarness() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setDialogOpen(true)}>
        Open dialog
      </button>
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogTitle>Demo dialog</DialogTitle>
          <DialogDescription>Dialog summary</DialogDescription>
          <button type="button">Inside dialog</button>
        </DialogContent>
      </Dialog>
      <button type="button" onClick={() => setSheetOpen(true)}>
        Open sheet
      </button>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent>
          <SheetTitle>Demo sheet</SheetTitle>
          <SheetDescription>Sheet summary</SheetDescription>
          <button type="button">Inside sheet</button>
        </SheetContent>
      </Sheet>
    </>
  );
}

describe('TanStack Hotkeys overlay interplay with Mod+B ported', () => {
  it('fires the sidebar toggle exactly once per press and leaves event propagation alone', () => {
    const windowListener = vi.fn<(event: KeyboardEvent) => void>();
    window.addEventListener('keydown', windowListener);
    try {
      renderWithHotkey(null);
      const { changes, unsubscribe } = watchSidebarChanges();

      const event = pressKey(document.body, 'b', { metaKey: true });

      expect(event.defaultPrevented).toBe(true);
      expect(windowListener).toHaveBeenCalledTimes(1);
      expect(changes).toEqual([false]);
      unsubscribe();
    } finally {
      window.removeEventListener('keydown', windowListener);
    }
  });

  it('leaves DS Select arrow, Enter and Escape handling unaffected', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    const { changes, unsubscribe } = watchSidebarChanges();
    renderWithHotkey(
      <Select defaultValue="all" onValueChange={onValueChange}>
        <SelectTrigger aria-label="Status">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All statuses</SelectItem>
          <SelectItem value="reading">Reading</SelectItem>
        </SelectContent>
      </Select>,
    );

    const trigger = screen.getByRole('combobox', { name: 'Status' });
    await user.click(trigger);
    await screen.findByRole('listbox');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    expect(onValueChange).toHaveBeenCalledWith('reading');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());

    await user.click(trigger);
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());

    unsubscribe();
    expect(changes).toEqual([]);
  });

  it('leaves DS Menu arrow, typeahead and Escape handling unaffected', async () => {
    const user = userEvent.setup();
    const { changes, unsubscribe } = watchSidebarChanges();
    renderWithHotkey(
      <Menu>
        <MenuTrigger>More actions</MenuTrigger>
        <MenuContent>
          <MenuItem value="mark-read">Mark as read</MenuItem>
          <MenuItem value="download">Download</MenuItem>
          <MenuItem value="remove" variant="destructive">
            Remove from library
          </MenuItem>
        </MenuContent>
      </Menu>,
    );

    const trigger = screen.getByRole('button', { name: 'More actions' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    await screen.findByRole('menu');
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Mark as read' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Download' })).toHaveAttribute('data-highlighted');
    await user.keyboard('r');
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Remove from library' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());

    unsubscribe();
    expect(changes).toEqual([]);
  });

  it('leaves DS Combobox typing, arrows and Escape unaffected and ignores Mod+B in its input', async () => {
    const user = userEvent.setup();
    const { changes, unsubscribe } = watchSidebarChanges();
    renderWithHotkey(
      <Combobox items={OPTIONS}>
        <ComboboxInput aria-label="Language" />
        <ComboboxContent />
      </Combobox>,
    );

    const input = screen.getByRole('combobox', { name: 'Language' });
    await user.type(input, 'jap');
    expect(input).toHaveValue('jap');
    const listbox = await screen.findByRole('listbox');
    expect(within(listbox).getByRole('option', { name: /Japanese/ })).toBeInTheDocument();

    const blocked = pressKey(input, 'b', { metaKey: true });
    expect(blocked.defaultPrevented).toBe(false);
    expect(changes).toEqual([]);

    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    await waitFor(() => expect(input).toHaveFocus());

    unsubscribe();
    expect(changes).toEqual([]);
  });

  it('keeps Dialog/Sheet Escape closing intact, ignores Mod+B while open, and resumes after', async () => {
    const user = userEvent.setup();
    const { changes, unsubscribe } = watchSidebarChanges();
    renderWithHotkey(<OverlayHarness />);

    await user.click(screen.getByRole('button', { name: 'Open dialog' }));
    const dialog = await screen.findByRole('dialog', { name: 'Demo dialog' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(pressKey(document.body, 'b', { metaKey: true }).defaultPrevented).toBe(false);
    expect(changes).toEqual([]);
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Demo dialog' })).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole('button', { name: 'Open sheet' }));
    const sheet = await screen.findByRole('dialog', { name: 'Demo sheet' });
    expect(sheet).toHaveAttribute('aria-modal', 'true');
    expect(pressKey(document.body, 'b', { metaKey: true }).defaultPrevented).toBe(false);
    expect(changes).toEqual([]);
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Demo sheet' })).not.toBeInTheDocument(),
    );

    const handled = pressKey(document.body, 'b', { metaKey: true });
    expect(handled.defaultPrevented).toBe(true);
    expect(changes).toEqual([false]);
    unsubscribe();
  });
});
