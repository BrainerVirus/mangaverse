import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { applyThemeToRoot } from './apply-theme.js';
import { resolveBrandColors } from './brand-colors.js';
import { getThemePreset, MANGA_THEME_IDS } from './presets.js';
import { TAB_ICON_KEY, TAB_ICON_LINK_ID } from './tab-icon.js';

const bootScript = readFileSync(join(import.meta.dirname, '../../../public/theme-boot.js'), 'utf8');
const root = document.documentElement;
const icons = () => [...document.head.querySelectorAll('link[rel="icon"]')];
/** The last icon link in the head is the one browsers use. */
const tabIcon = () => decodeURIComponent(icons().at(-1)?.getAttribute('href') ?? '');
const stored = () => window.localStorage.getItem(TAB_ICON_KEY);

afterEach(() => {
  document.head.innerHTML = '';
  root.removeAttribute('style');
  window.localStorage.clear();
});

describe('tab icon', () => {
  it('recolours per theme, the same in light and dark, and keeps the static tag', () => {
    document.head.innerHTML = '<link rel="icon" href="/favicon.svg">';
    const seen = new Set<string>();
    for (const themeId of MANGA_THEME_IDS) {
      applyThemeToRoot(root, { themeId, dark: false });
      const light = tabIcon();
      applyThemeToRoot(root, { themeId, dark: true });
      expect(tabIcon()).toBe(light);
      const own = themeId === 'hanko-pop' ? '/favicon.svg' : getThemePreset(themeId).light.primary;
      expect(light).toContain(own);
      seen.add(light);
    }
    // Sumi & Tone and Sumi Glass share the coral, but not the ink.
    expect(seen.size).toBe(7);
    expect(icons()).toHaveLength(2);
    expect(icons()[0]?.getAttribute('href')).toBe('/favicon.svg');
  });

  it('adds nothing for the default theme and returns to the brand icon', async () => {
    applyThemeToRoot(root, { themeId: 'hanko-pop', dark: false });
    expect(icons()).toHaveLength(0);

    applyThemeToRoot(root, { themeId: 'gekiga', dark: false });
    await expect.poll(stored).toMatch(/^data:image\/svg\+xml,/);
    applyThemeToRoot(root, { themeId: 'sakura', dark: false });
    expect(tabIcon()).toBe('/favicon.svg');
    await expect.poll(stored).toBeNull();
  });

  it('is restored by the boot script and then reused', async () => {
    applyThemeToRoot(root, { themeId: 'neon-yatai', dark: true });
    const icon = tabIcon();
    await expect.poll(stored).not.toBeNull();
    document.head.innerHTML = '<link rel="icon" href="/favicon.svg">';

    // oxlint-disable-next-line typescript/no-implied-eval -- the test evaluates the shipped classic boot script exactly as the browser loads it
    new Function(bootScript)();
    expect(tabIcon()).toBe(icon);
    applyThemeToRoot(root, { themeId: 'neon-yatai', dark: true });
    expect(document.querySelectorAll(`#${TAB_ICON_LINK_ID}`)).toHaveLength(1);
    expect(icons()).toHaveLength(2);
  });

  it('ignores a stored value that is not an SVG image', () => {
    window.localStorage.setItem(TAB_ICON_KEY, 'https://example.com/icon.svg');
    // oxlint-disable-next-line typescript/no-implied-eval -- the test evaluates the shipped classic boot script exactly as the browser loads it
    new Function(bootScript)();
    expect(icons()).toHaveLength(0);
  });

  it('ignores a scoped root such as a theme preview', () => {
    applyThemeToRoot(document.createElement('div'), { themeId: 'gekiga', dark: false });
    expect(icons()).toHaveLength(0);
  });
});

describe('logo colours', () => {
  it('matches the stylesheet defaults for the default theme', () => {
    const css = readFileSync(
      join(import.meta.dirname, '../../../../../packages/design-system/src/styles/globals.css'),
      'utf8',
    );
    for (const appearance of ['light', 'dark'] as const) {
      const { tile, ink, paper } = resolveBrandColors('hanko-pop', appearance);
      expect(css).toContain(
        `  --brand-tile: ${tile};\n  --brand-ink: ${ink};\n  --brand-paper: ${paper};\n`,
      );
    }
  });

  it('uses the brand version for classic and custom themes', () => {
    const brand = resolveBrandColors('hanko-pop', 'light');
    expect(resolveBrandColors('vercel-monochrome', 'dark')).toEqual(brand);
    expect(resolveBrandColors('custom:mine', 'light')).toEqual(brand);
  });
});
