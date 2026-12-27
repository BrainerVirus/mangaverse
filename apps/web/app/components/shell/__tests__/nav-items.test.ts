import { describe, expect, it } from 'vitest';

import {
  isNavActive,
  mobileMoreItems,
  mobileTabs,
  navDirection,
  sidebarNavGroups,
} from '../nav-items.js';

const paths = (items: readonly { readonly to: string }[]) => items.map(({ to }) => to);
const settings = sidebarNavGroups.flatMap((g) => g.items).find((i) => i.to === '/settings');
const store = sidebarNavGroups.flatMap((g) => g.items).find((i) => i.to === '/extensions');

describe('the way to the store', () => {
  it('is a tab of its own on a phone, and Settings stays in the More sheet', () => {
    expect(paths(mobileTabs)).toEqual(['/discover', '/library', '/search', '/extensions']);
    expect(paths(mobileMoreItems)).toContain('/settings');
    expect(paths(mobileMoreItems)).not.toContain('/extensions');
    expect(store?.label.message).toBe('Store');
    for (const { to } of mobileMoreItems) {
      expect(
        mobileMoreItems.filter((item) => isNavActive(to, item)).map((item) => item.to),
      ).toEqual([to]);
    }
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
