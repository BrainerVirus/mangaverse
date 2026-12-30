// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SETTINGS_NAV_SECTIONS, localizeSettingsNav } from './nav-sections.js';

describe('SETTINGS_NAV_SECTIONS', () => {
  it('gives every item an icon and keeps the route targets', () => {
    const items = SETTINGS_NAV_SECTIONS.flatMap((section) => section.items);

    for (const item of items) expect(item.icon).toBeDefined();
    expect(items.map((item) => item.to)).toEqual([
      '/settings/app',
      '/settings/reader',
      '/theme',
      '/settings/updates',
      '/settings/shelves',
      '/extensions',
      '/backup',
      '/storage',
      '/advanced',
      '/advanced/theme',
      '/advanced/diagnostics',
      '/advanced/migration',
    ]);
  });

  it('Given a browser, Then Updates is left out, and in the desktop app it is there', () => {
    const routes = (desktop: boolean) =>
      localizeSettingsNav((descriptor) => descriptor.message ?? '', { desktop })
        .flatMap((section) => section.items)
        .map((item) => item.to);
    expect(routes(false)).not.toContain('/settings/updates');
    expect(routes(false)).toHaveLength(routes(true).length - 1);
    expect(routes(true)).toContain('/settings/updates');
  });
});
