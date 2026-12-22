import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { applyThemeToRoot, buildThemeCssVariables } from './apply-theme.js';
import { THEME_COLOR_META_ID } from './theme-color.js';

const bootScript = readFileSync(join(import.meta.dirname, '../../../public/theme-boot.js'), 'utf8');

/** The first `theme-color` meta in the head is the one browsers use. */
const themeColor = () =>
  document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content');

afterEach(() => {
  document.head.innerHTML = '';
  document.documentElement.removeAttribute('style');
  window.localStorage.clear();
});

describe('installed-app theme colour', () => {
  it('follows the applied theme and leaves the static default tag alone', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#fff6e5">';

    for (const settings of [
      { themeId: 'amoled-black', dark: true },
      { themeId: 'sakura', dark: false },
    ] as const) {
      applyThemeToRoot(document.documentElement, settings);
      expect(themeColor()).toBe(buildThemeCssVariables(settings)['--background']);
    }

    const all = [...document.head.querySelectorAll('meta[name="theme-color"]')];
    expect(all).toHaveLength(2);
    expect(all[1]?.getAttribute('content')).toBe('#fff6e5');
  });

  it('reuses the tag the boot script painted from the saved theme', () => {
    window.localStorage.setItem('mangaverse.theme.paint', 'dark|#000000|#f5f5f5');
    // oxlint-disable-next-line typescript/no-implied-eval -- the test evaluates the shipped classic boot script exactly as the browser loads it
    new Function(bootScript)();
    expect(themeColor()).toBe('#000000');

    applyThemeToRoot(document.documentElement, { themeId: 'sakura', dark: false });
    expect(document.querySelectorAll(`#${THEME_COLOR_META_ID}`)).toHaveLength(1);
    expect(document.head.querySelectorAll('meta[name="theme-color"]')).toHaveLength(1);
  });

  it('ignores a scoped root such as a theme preview', () => {
    applyThemeToRoot(document.createElement('div'), { themeId: 'sakura', dark: false });
    expect(themeColor()).toBeUndefined();
  });
});
