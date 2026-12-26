import { beforeEach, describe, expect, it, vi } from 'vitest';

const channel = vi.hoisted(() => ({ current: 'stable' }));
vi.mock('./app-channel.js', () => ({ currentAppChannel: () => channel.current }));

const paths = (items: readonly { readonly to: string }[]) => items.map(({ to }) => to);

/** The menus are made once, when the app starts. */
async function menus(current: string) {
  channel.current = current;
  vi.resetModules();
  const { isNavActive, mobileTabs, mobileMoreItems, sidebarNavGroups } =
    await import('../components/shell/nav-items.js');
  const place = sidebarNavGroups
    .flatMap(({ items }) => items)
    .find(({ to }) => to === '/extensions');
  return {
    tabs: paths(mobileTabs),
    more: paths(mobileMoreItems),
    moreItems: mobileMoreItems,
    isNavActive,
    name: place?.label.message,
  };
}

describe('the way to the sources', () => {
  beforeEach(() => vi.resetModules());

  it('is Extensions, in the More sheet of a phone, on the stable app', async () => {
    const { tabs, more, name } = await menus('stable');
    expect(name).toBe('Extensions');
    expect(tabs).toEqual(['/discover', '/library', '/search', '/settings']);
    expect(more).toContain('/extensions');
    expect(more).not.toContain('/settings');
  });

  it('is the store, a tab of its own on a phone, on nightly, and Settings stays reachable', async () => {
    const { tabs, more, moreItems, isNavActive, name } = await menus('nightly');
    expect(name).toBe('Store');
    expect(tabs).toEqual(['/discover', '/library', '/search', '/extensions']);
    expect(more).toContain('/settings');
    expect(more).not.toContain('/extensions');
    for (const { to } of moreItems) {
      expect(moreItems.filter((item) => isNavActive(to, item)).map((item) => item.to)).toEqual([
        to,
      ]);
    }
    expect(
      moreItems.filter((item) => isNavActive('/storage', item)).map((item) => item.to),
    ).toEqual(['/settings']);
    expect(moreItems.filter((item) => isNavActive('/theme', item)).map((item) => item.to)).toEqual([
      '/settings',
    ]);
  });
});
