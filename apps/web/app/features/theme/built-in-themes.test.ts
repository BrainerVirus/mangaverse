// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import golden from './__fixtures__/built-in-theme-variables.json';
import { buildThemeCssVariables } from './apply-theme.js';
import { getBuiltInThemeDefinition, presetToThemeDefinition } from './built-in-themes.js';
import { buildThemeMaterialVariables, THEME_MATERIAL_VARIABLES } from './material.js';
import { DEFAULT_THEME_ID, getThemePreset, MANGA_THEME_IDS, THEME_PRESET_IDS } from './presets.js';
import { THEME_CSS_VARIABLES } from './tokens.js';
import { validateThemeDefinition } from './theme-definition.js';

/**
 * The fixture tracks the shipped preset variables, including the default palette refresh.
 * Other presets retain the legacy values byte for byte, AMOLED oklch included.
 */
describe('built-in theme byte identity', () => {
  it.each(THEME_PRESET_IDS)('%s matches the shipped CSS variables', (themeId) => {
    for (const dark of [false, true]) {
      expect(buildThemeCssVariables({ themeId, dark })).toEqual(
        golden[`${themeId}:${dark ? 'dark' : 'light'}`],
      );
    }
  });

  it('expresses every built-in through a valid definition', () => {
    for (const presetId of THEME_PRESET_IDS) {
      const definition = presetToThemeDefinition(getThemePreset(presetId));
      expect(validateThemeDefinition(definition).ok).toBe(true);
      expect(getBuiltInThemeDefinition(presetId)).toEqual(definition);
    }
  });

  it('keeps the AMOLED dark theme in oklch', () => {
    const variables = buildThemeCssVariables({ themeId: 'amoled-black', dark: true });
    expect(variables['--background']).toBe('oklch(0 0 0)');
    expect(variables['--secondary']).toBe('oklch(0.31997 0 0)');
  });
});

/**
 * The stylesheet paints first; the theme layer repaints after hydration. The default
 * theme (Hanko Pop) must therefore resolve to the stylesheet's own values, or every fresh
 * install flashes: colour roles, material and the radius scale.
 */
describe('default theme matches the first paint', () => {
  const css = readFileSync(
    new URL('../../../../../packages/design-system/src/styles/globals.css', import.meta.url),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');

  function declarations(selector: string): Record<string, string> {
    const start = css.indexOf(selector);
    expect(start, `missing block: ${selector}`).toBeGreaterThanOrEqual(0);
    const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
    return Object.fromEntries(
      [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]),
    );
  }

  it.each([
    ['light', ':root,\n.light {'],
    ['dark', '.dark {'],
  ] as const)('paints the %s stylesheet values for every themed token', (appearance, selector) => {
    const stylesheet = { ...declarations('@theme {'), ...declarations(selector) };
    const settings = { themeId: DEFAULT_THEME_ID, dark: appearance === 'dark' };
    const themed: Record<string, string> = {
      ...buildThemeCssVariables(settings),
      ...buildThemeMaterialVariables(getBuiltInThemeDefinition(DEFAULT_THEME_ID), appearance),
    };
    // The radius scale is appearance-independent and lives in the `@theme` block.
    const keys = [...THEME_CSS_VARIABLES, ...THEME_MATERIAL_VARIABLES].filter(
      (key) => appearance === 'light' || !key.startsWith('--radius-'),
    );
    const mismatches = keys
      .filter((key) => themed[key] !== stylesheet[key])
      .map((key) => `${key}: theme ${themed[key]} vs stylesheet ${stylesheet[key]}`);
    expect(mismatches).toEqual([]);
  });

  it('defaults a fresh install to Hanko Pop', () => {
    expect(DEFAULT_THEME_ID).toBe('hanko-pop');
    expect(getBuiltInThemeDefinition('no-such-theme').id).toBe('hanko-pop');
  });
});

/**
 * DESIGN.md §2.6 documents each theme's geometry and glass tiers. When a preset changes,
 * the table must change with it.
 */
describe('documented theme geometry matches the shipped presets', () => {
  const design = readFileSync(new URL('../../../../../DESIGN.md', import.meta.url), 'utf8');
  const rows = new Map(
    [
      ...design.matchAll(
        /^\|[^|]*\(`([a-z-]+)`[^|]*\)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*`([a-z]+)`\s*\|\s*([^|]+?)\s*\|/gm,
      ),
    ].map((match) => [
      match[1]!,
      {
        radius: match[2]!.trim(),
        edge: match[3]!.trim(),
        texture: match[4]!,
        glass: match[5]!.trim(),
      },
    ]),
  );
  const alpha = (value: number) => (value === 1 ? '1' : String(value).replace(/^0/, ''));

  it.each(MANGA_THEME_IDS)('%s', (themeId) => {
    const definition = getBuiltInThemeDefinition(themeId);
    const { radius, edgeWidth, texture } = definition.geometry!;
    const { glass } = definition.light.material!;
    const row = rows.get(themeId);

    expect(row, `DESIGN.md §2.6 has no row for ${themeId}`).toBeDefined();
    expect(row?.radius).toBe(
      [radius.box, radius.control, radius.btn, radius.badge, radius.glass].join(' / '),
    );
    expect(row?.edge).toBe(edgeWidth);
    expect(row?.texture).toBe(texture);
    expect(row?.glass).toBe(
      glass.thin === 1 && glass.regular === 1 && glass.thick === 1
        ? 'opaque'
        : [glass.thin, glass.regular, glass.thick].map(alpha).join(' / '),
    );
    expect(definition.dark.material!.glass).toMatchObject({
      thin: glass.thin,
      regular: glass.regular,
      thick: glass.thick,
    });
  });
});
