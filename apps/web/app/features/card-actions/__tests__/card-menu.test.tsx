/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ActionMenuEntry } from '@app/design-system';
import {
  toLibraryEntryId,
  toMangaId,
  toProviderMappingId,
  type LibraryEntry,
  type MangaIdentity,
} from '@app/shared';
import { i18n } from '@/i18n/runtime';
import { LONG_PRESS_MS } from '@/lib/long-press.js';
import { MangaCard } from '@/components/manga/manga-card.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import {
  buildCardMenuItems,
  buildLibrarySheetMenuItems,
  CARD_ACTION,
  statusFromCardAction,
} from '../card-menu.js';

if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

const MANGA: MangaIdentity = {
  id: toMangaId('manga-card-1'),
  canonicalTitle: 'Card Title',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing',
  contentRating: 'safe',
  providerMappings: [
    {
      id: toProviderMappingId('map-1'),
      providerId: 'prov-a' as never,
      providerMangaId: 'remote-1' as never,
      providerUrl: 'https://example.com/card',
    },
  ],
  defaultProviderMappingId: toProviderMappingId('map-1'),
  merged: false,
};

function makeEntry(overrides: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    id: toLibraryEntryId('entry-1'),
    mangaId: MANGA.id,
    favorite: false,
    categoryIds: [],
    status: 'reading',
    unreadCount: 0,
    ...overrides,
  };
}

function actionEntries(entry?: LibraryEntry, inLibrary?: boolean): readonly ActionMenuEntry[] {
  return buildCardMenuItems(i18n, {
    ...(entry === undefined ? {} : { entry }),
    ...(inLibrary === undefined ? {} : { inLibrary }),
  });
}

function values(entries: readonly ActionMenuEntry[]): string[] {
  return entries.flatMap((entry) => (entry.type === 'separator' ? [] : [entry.value]));
}

function item(entries: readonly ActionMenuEntry[], value: string) {
  return entries.find((entry) => entry.type !== 'separator' && entry.value === value);
}

const originalMatchMedia = window.matchMedia;

function stubMatchMedia(matches: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches,
      media: query,
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    }),
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: originalMatchMedia,
  });
  useQuickLookStore.setState({ target: null });
});

describe('buildCardMenuItems', () => {
  it('Given a library entry, Then the full in-library quick actions render in order', () => {
    const entries = actionEntries(makeEntry({ unreadCount: 2 }));
    expect(values(entries)).toEqual([
      'open',
      'quick-look',
      'toggle-favorite',
      'status:reading',
      'status:completed',
      'status:on_hold',
      'status:dropped',
      'status:planned',
      'categories',
      'download-next-unread',
      'open-source',
      'remove-from-library',
    ]);
    expect(item(entries, 'remove-from-library')).toMatchObject({ destructive: true });
    expect(item(entries, 'download-next-unread')).toMatchObject({ disabled: false });
    expect(statusFromCardAction('status:on_hold')).toBe('on_hold');
    expect(statusFromCardAction('open')).toBeUndefined();
  });

  it('Given a library entry for the held-title sheet, Then it builds the plain five-row list (Continue reading, Download, Mark as read, Share, Remove)', () => {
    const withUnread = buildLibrarySheetMenuItems(i18n, makeEntry({ unreadCount: 3 }));
    expect(values(withUnread)).toEqual([
      CARD_ACTION.continueReading,
      CARD_ACTION.downloadNextUnread,
      CARD_ACTION.markAsRead,
      CARD_ACTION.share,
      CARD_ACTION.removeFromLibrary,
    ]);
    expect(item(withUnread, CARD_ACTION.downloadNextUnread)).toMatchObject({ disabled: false });
    expect(item(withUnread, CARD_ACTION.markAsRead)).toMatchObject({ disabled: false });
    expect(item(withUnread, CARD_ACTION.removeFromLibrary)).toMatchObject({ destructive: true });

    const caughtUp = buildLibrarySheetMenuItems(i18n, makeEntry({ unreadCount: 0 }));
    expect(item(caughtUp, CARD_ACTION.downloadNextUnread)).toMatchObject({ disabled: true });
    expect(item(caughtUp, CARD_ACTION.markAsRead)).toMatchObject({ disabled: true });
  });

  it('Given a favorite entry, Then the item offers removing the favorite; otherwise it offers favorite', () => {
    const favorite = actionEntries(makeEntry({ favorite: true }));
    expect(item(favorite, 'toggle-favorite')).toMatchObject({ label: 'Remove favorite' });
    expect(
      (item(favorite, 'toggle-favorite') as { icon?: { props?: { className?: string } } }).icon
        ?.props?.className,
    ).toContain('fill-current');
    const notFavorite = actionEntries(makeEntry({ favorite: false }));
    expect(item(notFavorite, 'toggle-favorite')).toMatchObject({ label: 'Favorite' });
  });

  it('Given a current status, Then its status item is marked current with a check and others are plain choices', () => {
    const entries = actionEntries(makeEntry({ status: 'completed' }));
    const current = item(entries, 'status:completed') as {
      label?: string;
      checked?: boolean;
    };
    const other = item(entries, 'status:reading') as { label?: string; checked?: boolean };
    expect(current.label).toBe('Status: Completed (current)');
    expect(current.checked).toBe(true);
    expect(other.label).toBe('Status: Reading');
    expect(other.checked).toBe(false);
  });

  it('Given no unread chapters, Then Download next unread is present and disabled', () => {
    const entries = actionEntries(makeEntry({ unreadCount: 0 }));
    expect(item(entries, 'download-next-unread')).toMatchObject({ disabled: true });
  });

  it('Given a provider-only title not in the library, Then the menu has quick look, add and source only', () => {
    const entries = actionEntries(undefined, false);
    expect(values(entries)).toEqual(['open', 'quick-look', 'add-to-library', 'open-source']);
    expect(item(entries, 'quick-look')).toMatchObject({ label: 'Quick look' });
  });

  it('Given membership only known by id, Then the in-library stop stays disabled with a check', () => {
    const entries = actionEntries(undefined, true);
    expect(values(entries)).toEqual(['open', 'quick-look', 'in-library', 'open-source']);
    expect(item(entries, 'in-library')).toMatchObject({ disabled: true });
    expect(item(entries, 'in-library')).toHaveProperty('icon');
  });
});

describe('MangaCard overflow menu interactions', () => {
  it('Given a card, When the overflow trigger is clicked, Then the menu opens without activating the card and an action notifies the runner', async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    const onAction = vi.fn<(action: string) => void>();
    render(
      <MangaCard
        manga={MANGA}
        onClick={onClick}
        onAction={onAction}
        menuItems={actionEntries(makeEntry({ unreadCount: 1 }))}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'More actions for Card Title' });
    await user.click(trigger);

    expect(screen.getByRole('menu')).toBeVisible();
    expect(onClick).not.toHaveBeenCalled();
    expect(
      screen.getByRole('menuitemradio', { name: 'Status: Reading (current)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: 'Status: Completed' })).toBeInTheDocument();

    await user.click(screen.getByRole('menuitem', { name: 'Quick look' }));
    expect(onAction).toHaveBeenCalledWith(CARD_ACTION.quickLook);
    expect(onClick).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given a disabled action, When it is chosen, Then nothing runs', async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    const onAction = vi.fn<(action: string) => void>();
    render(
      <MangaCard
        manga={MANGA}
        onAction={onAction}
        menuItems={actionEntries(makeEntry({ unreadCount: 0 }))}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'More actions for Card Title' }));
    const download = screen.getByRole('menuitem', { name: 'Download next unread' });
    expect(download).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(download);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('Given Shift+F10, the menu key or a right-click on the card face, Then the same menu opens and Escape returns focus', async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    const menuItems = actionEntries(makeEntry());
    render(<MangaCard manga={MANGA} onClick={onClick} menuItems={menuItems} />);
    const face = screen.getByRole('button', { name: 'Card Title' });

    fireEvent.keyDown(face, { key: 'F10', shiftKey: true });
    expect(await screen.findByRole('menu')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(onClick).not.toHaveBeenCalled();

    fireEvent.contextMenu(face);
    expect(await screen.findByRole('menu')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    face.focus();
    fireEvent.keyDown(face, { key: 'ContextMenu' });
    expect(await screen.findByRole('menu')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(onClick).not.toHaveBeenCalled();
  });

  it('Given a coarse pointer, Then the poster keeps its art clear and the same actions open as a sheet whose choice returns focus to the trigger', async () => {
    stubMatchMedia(true);
    const user = userEvent.setup();
    const onAction = vi.fn<(action: string) => void>();
    const { container } = render(
      <MangaCard
        manga={MANGA}
        onAction={onAction}
        menuItems={actionEntries(makeEntry({ unreadCount: 1 }))}
      />,
    );
    // Still in the accessibility tree and the tab order, and it appears with keyboard focus.
    expect(container.querySelector('[data-manga-card-menu]')).toHaveClass(
      'pointer-coarse:not-has-focus-visible:sr-only',
      'group-focus-within:opacity-100',
    );
    const trigger = screen.getByRole('button', { name: 'More actions for Card Title' });
    await user.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: /Actions for Card Title/ });
    const rows = Array.from(
      sheet.querySelectorAll<HTMLButtonElement>('[data-slot="action-menu-row"]'),
    );
    expect(rows.map((row) => row.textContent)).toContain('Quick look');
    await user.click(rows.find((row) => row.textContent === 'Quick look')!);
    expect(onAction).toHaveBeenCalledWith(CARD_ACTION.quickLook);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given a held poster, Then the peek sheet shows the title, its synopsis and four large actions', async () => {
    stubMatchMedia(true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onClick = vi.fn<() => void>();
    render(
      <MangaCard
        manga={{ ...MANGA, description: 'A long road north.' }}
        onClick={onClick}
        menuItems={actionEntries(makeEntry({ unreadCount: 1 }))}
      />,
    );
    const face = screen.getByRole('button', { name: 'Card Title' });
    fireEvent.pointerDown(face, { pointerType: 'touch', isPrimary: true, clientX: 9, clientY: 9 });
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    // The finger lifts: the click that ends a hold must not open the title.
    fireEvent.pointerUp(face, { pointerType: 'touch' });
    fireEvent.click(face, { detail: 1 });
    vi.useRealTimers();

    const sheet = await screen.findByRole('dialog', { name: /Actions for Card Title/ });
    expect(sheet).toHaveTextContent('A long road north.');
    expect(
      Array.from(sheet.querySelectorAll('[data-slot="action-menu-tile"]'), (tile) =>
        tile.getAttribute('aria-label'),
      ),
    ).toEqual(['Open title', 'Favorite', 'Download next unread', 'Open shop']);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('Given a standalone card with no action runner, When Quick look is chosen from the default menu, Then the store target opens', async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    render(<MangaCard manga={MANGA} />);
    await user.click(screen.getByRole('button', { name: 'More actions for Card Title' }));
    await user.click(screen.getByRole('menuitem', { name: 'Quick look' }));
    expect(useQuickLookStore.getState().target).toEqual({ mangaId: MANGA.id, manga: MANGA });
  });
});
