import { describe, expect, it } from 'vitest';

import { mobileMoreItems, mobileTabs, sidebarNavGroups } from '../nav-items.js';

const paths = (items: readonly { readonly to: string }[]) => items.map(({ to }) => to);

describe('the way to the store', () => {
  it('is a tab of its own on a phone, and Settings stays in the More sheet', () => {
    expect(paths(mobileTabs)).toEqual(['/discover', '/library', '/search', '/extensions']);
    expect(paths(mobileMoreItems)).toContain('/settings');
    expect(paths(mobileMoreItems)).not.toContain('/extensions');
    const place = sidebarNavGroups.flatMap(({ items }) => items).find(({ to }) => to === '/extensions');
    expect(place?.label.message).toBe('Store');
  });
});
