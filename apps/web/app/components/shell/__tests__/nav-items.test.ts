import { describe, expect, it } from 'vitest';

import {
  isNavActive,
  mobileMoreItems,
  mobileTabs,
  navDirection,
  routeTransitionDirection,
  sidebarNavGroups,
} from '../nav-items.js';

const paths = (items: readonly { readonly to: string }[]) => items.map(({ to }) => to);
const allSidebarItems = sidebarNavGroups.flatMap((g) => g.items);
const library = allSidebarItems.find((i) => i.to === '/library');
const history = allSidebarItems.find((i) => i.to === '/library/history');
const settings = allSidebarItems.find((i) => i.to === '/settings');
const store = allSidebarItems.find((i) => i.to === '/extensions');

describe('primary navigation and More destinations', () => {
  it('places History in the primary bar and moves Store into the More sheet beside Settings', () => {
    expect(paths(mobileTabs)).toEqual(['/discover', '/library', '/search', '/library/history']);
    expect(paths(sidebarNavGroups[0]?.items ?? [])).toEqual([
      '/discover',
      '/library',
      '/search',
      '/library/history',
    ]);
    expect(paths(sidebarNavGroups[1]?.items ?? [])).toEqual(['/extensions', '/settings']);
    expect(paths(mobileMoreItems)).toContain('/extensions');
    expect(paths(mobileMoreItems)).toContain('/settings');
    expect(paths(mobileMoreItems)[0]).toBe('/extensions');
    expect(paths(mobileMoreItems)).not.toContain('/library/history');
    expect(history?.label.message).toBe('History');
    expect(store?.label.message).toBe('Store');
    for (const { to } of mobileMoreItems) {
      expect(
        mobileMoreItems.filter((item) => isNavActive(to, item)).map((item) => item.to),
      ).toEqual([to]);
    }
    expect(
      mobileMoreItems
        .filter((item) => isNavActive('/extensions/demo', item))
        .map((item) => item.to),
    ).toEqual(['/extensions']);
    expect(
      mobileMoreItems.filter((item) => isNavActive('/storage', item)).map((item) => item.to),
    ).toEqual(['/settings']);
    expect(
      mobileMoreItems.filter((item) => isNavActive('/theme', item)).map((item) => item.to),
    ).toEqual(['/settings']);
  });
});

describe('isNavActive', () => {
  it.each(['/settings', '/settings/reader', '/backup', '/advanced/diagnostics'])(
    'keeps Settings current on %s',
    (pathname) => {
      expect(settings).toBeDefined();
      expect(isNavActive(pathname, settings!)).toBe(true);
    },
  );

  it('keeps exact and child matching for items without activeFor', () => {
    expect(isNavActive('/extensions', store!)).toBe(true);
    expect(isNavActive('/extensions/demo', store!)).toBe(true);
    expect(isNavActive('/backup', store!)).toBe(false);
  });

  it('keeps History current on /library/history without also marking Library active', () => {
    expect(library).toBeDefined();
    expect(history).toBeDefined();
    expect(isNavActive('/library/history', history!)).toBe(true);
    expect(isNavActive('/library/history', library!)).toBe(false);
    expect(
      mobileTabs.filter((item) => isNavActive('/library/history', item)).map((item) => item.to),
    ).toEqual(['/library/history']);
    expect(
      allSidebarItems
        .filter((item) => isNavActive('/library/history', item))
        .map((item) => item.to),
    ).toEqual(['/library/history']);

    for (const pathname of ['/library', '/library/updates', '/library/activity']) {
      expect(isNavActive(pathname, library!)).toBe(true);
      expect(isNavActive(pathname, history!)).toBe(false);
    }
  });

  it('does not treat lookalike prefixes as hub pages', () => {
    expect(isNavActive('/backups', settings!)).toBe(false);
  });

  it('keeps the Advanced hub current only on itself', () => {
    const advanced = { to: '/advanced' };
    expect(isNavActive('/advanced', advanced)).toBe(true);
    expect(isNavActive('/advanced/diagnostics', advanced)).toBe(false);
  });
});

describe('navDirection', () => {
  it('reads deeper into the tab order as forward and back toward its start as back', () => {
    expect(navDirection('/discover', '/library')).toBe('forward');
    expect(navDirection('/library', '/search')).toBe('forward');
    expect(navDirection('/search', '/library/history')).toBe('forward');
    expect(navDirection('/library', '/library/history')).toBe('forward');
    expect(navDirection('/library/history', '/extensions')).toBe('forward');
    expect(navDirection('/extensions', '/library/history')).toBe('back');
    expect(navDirection('/library/history', '/library')).toBe('back');
    expect(navDirection('/settings', '/discover')).toBe('back');
    expect(navDirection('/search', '/library')).toBe('back');
  });

  it('has no direction within one tab or outside the tab order', () => {
    expect(navDirection('/library', '/library/manga-1')).toBe('none');
    expect(navDirection('/reader/chapter-1', '/library')).toBe('none');
    expect(navDirection('/library', '/reader/chapter-1')).toBe('none');
    expect(navDirection('/', '/library')).toBe('none');
  });

  it('reads hub pages through their tab, so a Settings hub page still travels', () => {
    expect(navDirection('/search', '/backup')).toBe('forward');
    expect(navDirection('/backup', '/library')).toBe('back');
  });
});

describe('routeTransitionDirection', () => {
  it('uses push/pop for hierarchical drill-in and return, tab order across tabs, and none for reader', () => {
    expect(routeTransitionDirection('/settings', '/backup')).toBe('push');
    expect(routeTransitionDirection('/backup', '/settings')).toBe('pop');
    expect(routeTransitionDirection('/settings', '/profile')).toBe('push');
    expect(routeTransitionDirection('/profile', '/settings')).toBe('pop');
    expect(routeTransitionDirection('/extensions', '/extensions/mangadex')).toBe('push');
    expect(routeTransitionDirection('/extensions/mangadex', '/extensions')).toBe('pop');
    expect(routeTransitionDirection('/library', '/manga/m-1')).toBe('push');
    expect(routeTransitionDirection('/manga/m-1', '/library')).toBe('pop');
    expect(routeTransitionDirection('/discover', '/search')).toBe('forward');
    expect(routeTransitionDirection('/search', '/discover')).toBe('back');
    expect(routeTransitionDirection('/manga/m-1', '/reader/c-1')).toBe('none');
    expect(routeTransitionDirection('/reader/c-1', '/manga/m-1')).toBe('none');
  });
});
