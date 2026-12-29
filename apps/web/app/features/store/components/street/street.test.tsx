/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type * as RouterModule from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { LocaleScope } from '@/i18n/LocaleScope.js';
import { activateLocale } from '@/i18n/runtime.js';

import type { StoreActions } from '../../model/store-actions.js';
import type { StoreSource } from '../../model/store-source.js';
import { SHOP_STATES, shopSource } from '../shop/shop-fixtures.js';
import { SourceQuickLook } from './SourceQuickLook.js';
import { createStreetWalker } from './street-walker.js';
import { StreetView, type StreetViewProps } from './StreetView.js';

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
  Link: ({ children, search }: Record<string, unknown>) => (
    <a href={`?${JSON.stringify(search)}`}>{children as ReactNode}</a>
  ),
}));

type Run = (id: string) => void;
const actions = {
  install: vi.fn<Run>(),
  explore: vi.fn<Run>(),
  applyUpdate: vi.fn<Run>(),
  reviewUpdate: vi.fn<Run>(),
  check: vi.fn<Run>(),
  refresh: vi.fn<Run>(),
  updateApp: vi.fn<Run>(),
  manage: vi.fn<Run>(),
} satisfies StoreActions;
const { bundled, installed, available, desktopOnly, paused } = SHOP_STATES;

const many = (count: number): StoreSource[] =>
  Array.from({ length: count }, (_, index) =>
    shopSource({
      id: `source-${index}`,
      name: `Source ${String(index).padStart(3, '0')}`,
      kind: (['manga', 'webtoon'] as const)[index % 2]!,
    }),
  );

function street(props: Partial<StreetViewProps> = {}) {
  const handlers = {
    onArrive: vi.fn<StreetViewProps['onArrive']>(),
    onOpen: vi.fn<StreetViewProps['onOpen']>(),
    onQuickLook: vi.fn<StreetViewProps['onQuickLook']>(),
  };
  const view = (extra: Partial<StreetViewProps>) => (
    <LocaleScope>
      <StreetView
        sources={[bundled, installed, available, desktopOnly]}
        contentLanguages={{ kind: 'only', tags: ['es', 'en'] }}
        actions={actions}
        offline={false}
        isBusy={() => false}
        openId={undefined}
        startShop={null}
        startStreet={null}
        {...handlers}
        {...props}
        {...extra}
      />
    </LocaleScope>
  );
  const { rerender } = render(view({}));
  return { ...handlers, update: (extra: Partial<StreetViewProps>) => rerender(view(extra)) };
}
const shop = (name: RegExp) =>
  within(screen.getByTestId('street-road')).getByRole('button', { name });
const dock = () => within(screen.getByTestId('street-dock'));
const atShop = () => dock().getByRole('heading').textContent;

beforeAll(() => activateLocale('en'));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('StreetView', () => {
  it('names every shop, by street, in one tab stop', () => {
    street();
    expect(screen.getByRole('list', { name: 'Spanish' }).children).toHaveLength(3);
    expect(shop(/^Kumo Scans, Manhwa, Spanish, Installed/)).toBeInTheDocument();
    const stops = within(screen.getByTestId('street-road'))
      .getAllByRole('button')
      .map((button) => button.tabIndex);
    expect(stops).toEqual([0, -1, -1, -1]);
  });

  it('the arrow keys walk with the focus and stop at the ends', async () => {
    const { onArrive } = street();
    await userEvent.tab();
    expect(shop(/^MangaDex/)).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(shop(/^Kumo Scans/)).toHaveFocus();
    expect(atShop()).toBe('Kumo Scans');
    expect(onArrive).toHaveBeenLastCalledWith('kumo', 'es');
    await userEvent.keyboard('{End}{ArrowRight}');
    expect(shop(/^Volga Read/)).toHaveFocus();
    expect(onArrive).toHaveBeenLastCalledWith('volga', 'more');
    await userEvent.keyboard('{Home}');
    expect(atShop()).toBe('MangaDex');
  });

  it('Enter opens a shop, Space and a right-click look at it', async () => {
    const { onOpen, onQuickLook } = street();
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('mangadex');
    await userEvent.keyboard(' ');
    expect(onQuickLook).toHaveBeenCalledExactlyOnceWith(bundled);
    fireEvent.contextMenu(shop(/^Kumo Scans/));
    expect(onQuickLook).toHaveBeenLastCalledWith(installed);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('a held shop is looked at and not opened', () => {
    vi.useFakeTimers();
    const { onOpen, onQuickLook } = street();
    const held = shop(/^Kumo Scans/);
    fireEvent.pointerDown(held, { pointerType: 'touch', isPrimary: true });
    vi.advanceTimersByTime(500);
    fireEvent.pointerUp(held);
    fireEvent.click(held, { detail: 1 });
    vi.useRealTimers();
    expect(onQuickLook).toHaveBeenCalledExactlyOnceWith(installed);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('the dock does everything the gestures do', async () => {
    const { onOpen } = street({ startShop: 'tinta' });
    await userEvent.click(dock().getByRole('button', { name: 'Install Librería Tinta' }));
    expect(actions.install).toHaveBeenCalledExactlyOnceWith('tinta');
    await userEvent.click(dock().getByRole('button', { name: 'Enter' }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('tinta');
  });

  it('the dock gives the reason of a shop with nothing to do', () => {
    street({ sources: [bundled, paused], startShop: 'faro' });
    expect(dock().getByText(/^The site is moving to a new address/)).toBeVisible();
    expect(
      dock()
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Enter']);
  });

  it('jumps to a street and says which one the reader is on', async () => {
    street();
    const jumps = within(screen.getByRole('navigation', { name: 'Streets' }));
    expect(jumps.getByRole('button', { name: 'Spanish 3' })).toHaveAttribute(
      'aria-current',
      'location',
    );
    const more = jumps.getByRole('button', { name: 'Others 1' });
    await userEvent.click(more);
    expect(atShop()).toBe('Volga Read');
    expect(more).toHaveAttribute('aria-current', 'location');
  });

  it('draws only the shops nearby, with a long street split by type', () => {
    street({ sources: [bundled, ...many(100)] });
    const road = screen.getByTestId('street-road');
    expect(within(road).getAllByRole('button')).toHaveLength(101);
    // jsdom has no layout: the reader is at the first shop, with three drawn ahead.
    expect(road.querySelectorAll('svg text').length).toBeGreaterThan(0);
    const drawn = [...road.querySelectorAll('[data-stop]')].filter((stop) =>
      stop.querySelector('svg text'),
    );
    expect(drawn.length).toBeLessThan(20);
    expect(screen.getByRole('list', { name: 'Spanish · Webtoon' })).toBeInTheDocument();
  });

  it('starts at the open source, then the last shop, then the last street', () => {
    street({ openId: 'tinta', startShop: 'kumo', startStreet: 'more' });
    expect(atShop()).toBe('Librería Tinta');
    cleanup();
    street({ openId: 'gone', startShop: 'kumo', startStreet: 'more' });
    expect(atShop()).toBe('Kumo Scans');
    cleanup();
    street({ startStreet: 'more' });
    expect(atShop()).toBe('Volga Read');
    cleanup();
    street({ startStreet: 'fr' });
    expect(atShop()).toBe('MangaDex');
  });

  it('keeps the reader at the same shop when an install changes the order', () => {
    const { update } = street({ startShop: 'tinta' });
    const owned = {
      ...available,
      installedVersion: '1.1.0',
      state: { kind: 'installed' },
    } as const;
    update({ sources: [bundled, { ...installed, name: 'Zeta Scans' }, owned, desktopOnly] });
    expect(atShop()).toBe('Librería Tinta');
    expect(dock().getByRole('button', { name: 'Explore Librería Tinta' })).toBeVisible();
    // A shop that leaves the store does not leave the reader nowhere.
    update({ sources: [bundled, installed] });
    expect(atShop()).toBe('Kumo Scans');
  });

  it('leaves the buttons under the open details to the details', () => {
    street({ covered: true, openId: 'tinta' });
    expect(screen.getByTestId('street-dock').querySelector('[inert]')).toContainElement(
      dock().getByText('Install'),
    );
  });

  it('goes to the shop whose details open from the list', () => {
    const { update } = street();
    update({ openId: 'volga' });
    expect(atShop()).toBe('Volga Read');
    update({ openId: undefined });
    expect(atShop()).toBe('Volga Read');
  });

  it('keeps horizontal street scrollers Y-scroll friendly and drops blanket will-change on iOS', () => {
    street();
    const road = screen.getByTestId('street-road');
    expect(road).toHaveClass('overflow-x-auto', 'overflow-y-hidden', 'touch-pan-x', 'touch-pan-y');

    const jumpsList = within(screen.getByRole('navigation', { name: 'Streets' })).getByRole('list');
    expect(jumpsList).toHaveClass(
      'overflow-x-auto',
      'overflow-y-hidden',
      'touch-pan-x',
      'touch-pan-y',
    );

    const skylineLayers = document.querySelectorAll('svg.street-far-roofs, svg.street-near-roofs');
    expect(skylineLayers).toHaveLength(2);
    for (const layer of skylineLayers) {
      expect(layer.getAttribute('class')).not.toContain('will-change-transform');
    }
  });

  it('skips redundant scrollLeft writes when placeAt is already at destination so iOS momentum is preserved', () => {
    const road = document.createElement('div');
    const stop = document.createElement('div');
    stop.dataset.stop = '';
    road.appendChild(stop);
    document.body.appendChild(road);

    let scrollLeft = 0;
    const writes: number[] = [];
    Object.defineProperty(road, 'scrollLeft', {
      configurable: true,
      get: () => scrollLeft,
      set: (value: number) => {
        writes.push(value);
        scrollLeft = value;
      },
    });
    Object.defineProperty(road, 'clientWidth', { configurable: true, value: 390 });
    Object.defineProperty(road, 'scrollWidth', { configurable: true, value: 390 });

    const walker = createStreetWalker({
      road,
      layers: [],
      start: 0,
      reducedMotion: true,
      onChange: () => {},
    });
    walker.placeAt(0);
    walker.destroy();
    road.remove();

    expect(writes).toEqual([]);
  });
});

describe('SourceQuickLook', () => {
  const look = (source: StoreSource) => {
    const calls: string[] = [];
    actions.install.mockImplementation(() => calls.push('install'));
    render(
      <LocaleScope>
        <SourceQuickLook
          open
          source={source}
          actions={actions}
          offline={false}
          busy={false}
          onOpenDetails={() => calls.push('details')}
          onHide={() => calls.push('hide')}
          onClose={() => calls.push('close')}
          onPresence={vi.fn<(isUp: boolean) => void>()}
        />
      </LocaleScope>,
    );
    return { calls, panel: within(screen.getByRole('dialog', { name: source.name })) };
  };

  it('closes before it hands over, so two panels are never up', async () => {
    const { calls, panel } = look(available);
    await userEvent.click(panel.getByRole('button', { name: 'Install' }));
    await userEvent.click(panel.getByRole('button', { name: 'See its details' }));
    await userEvent.click(panel.getByRole('button', { name: 'Do not show in the store' }));
    expect(calls).toEqual(['close', 'install', 'close', 'details', 'close', 'hide']);
  });

  it('copies a link that opens this source', async () => {
    const user = userEvent.setup();
    const { panel } = look(available);
    await user.click(panel.getByRole('button', { name: 'Copy link' }));
    expect(await navigator.clipboard.readText()).toBe(
      `${location.origin}/extensions?source=${available.id}`,
    );
  });

  it('never offers to hide a source the reader uses', () => {
    expect(look(installed).panel.queryByRole('button', { name: /Do not show/ })).toBeNull();
    cleanup();
    expect(look(bundled).panel.queryByRole('button', { name: /Do not show/ })).toBeNull();
  });
});
