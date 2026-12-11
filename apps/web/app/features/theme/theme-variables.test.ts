// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { differenceCiede2000, parse, type Color } from 'culori';

import { buildThemeCssVariablesForDefinition } from './derive.js';
import { buildThemeCssVariables } from './apply-theme.js';
import { presetToThemeDefinition } from './built-in-themes.js';
import { parseCssColor } from './color.js';
import { getThemePreset, THEME_PRESET_IDS } from './presets.js';
import { resolveThemeAppearance } from './resolve-theme.js';

const ciede2000 = differenceCiede2000();

function parseOrThrow(value: string): Color {
  const color = parse(value);
  if (color === undefined) {
    throw new Error(`Unparseable theme color: ${value}`);
  }
  return color;
}

/** Perceptual separation between two emitted theme values. */
function separation(a: string, b: string): number {
  return ciede2000(parseOrThrow(a), parseOrThrow(b));
}

/** A published Sharma et al. (2005) pair, expressed in D65 Lab as culori expects. */
function lab65(lightness: number, a: number, b: number): Color {
  return { mode: 'lab65', l: lightness, a, b };
}

/** The roles the shell paints side by side: the active nav row, hover fills and the sidebar. */
const SHELL_FILLS = ['--secondary', '--accent', '--sidebar', '--sidebar-accent'] as const;
const GLASS_STATUS_TOKENS = [
  { glass: '--destructive-glass', status: '--destructive', light: '#b91c1c' },
  { glass: '--success-glass', status: '--success', light: '#15803d' },
  { glass: '--warning-glass', status: '--warning', light: '#b45309' },
] as const;

/** Every string the theme layer emits must be a CSS color the design system can paint. */
const CSS_COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|oklch\([\d.]+ [\d.]+ [\d.]+\))$/i;

function channels(value: string): readonly [number, number, number] {
  const rgb = parseCssColor(value);
  if (rgb === undefined) {
    throw new Error(`Unparseable theme color: ${value}`);
  }
  return [rgb[0] * 255, rgb[1] * 255, rgb[2] * 255];
}

const MIN_SHELL_FILL_DISTANCE = 12;

/** sRGB distance; 12 is about the smallest step a large flat surface reads as a different fill. */
function distance(a: string, b: string): number {
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  return Math.round(Math.hypot(ar - br, ag - bg, ab - bb));
}

function luminance(hex: string): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = channels(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  const high = Math.max(first, second);
  const low = Math.min(first, second);
  return (high + 0.05) / (low + 0.05);
}

function regularGlassFill(background: string, dark: boolean): string {
  const glass = dark ? [20, 18, 16] : [255, 255, 255];
  const alpha = dark ? 0.66 : 0.68;
  const backgroundChannels = channels(background);
  const fill = glass.map((channel, index) => {
    const base = backgroundChannels[index] ?? 0;
    return Math.round(channel * alpha + base * (1 - alpha));
  });
  return `#${fill.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * DESIGN.md is authoritative for the default theme's shell: §3.2 sets `--secondary` to Soft Linen
 * `#ece8e3` (Charred Linen `#1a1816` in dark) and §3.7 sets `--sidebar` to Warm Stone `#f0ece6`
 * (Ink Rail `#161412`), which are ΔRGB 6 (light) and 7 (dark) apart. The dark rail was lifted from
 * `#0f0e0d` so the rail and title bar contrast with the canvas; the secondary fill is only a button
 * face, never beside the rail. That one pair keeps the spec's own separation as its floor; every
 * other pair stays at 12.
 */
const SPEC_SHELL_FILL_FLOOR = 6;

function shellFillFloor(themeId: string, leftRole: string, rightRole: string): number {
  const specPair = leftRole === '--secondary' && rightRole === '--sidebar';
  return themeId === 'default' && specPair ? SPEC_SHELL_FILL_FLOOR : MIN_SHELL_FILL_DISTANCE;
}

describe('shell fills per preset', () => {
  it.each(THEME_PRESET_IDS)('%s keeps the four shell fills apart', (themeId) => {
    for (const dark of [false, true]) {
      const variables = buildThemeCssVariables({ themeId, dark });
      const appearance = resolveThemeAppearance({ themeId, dark });

      for (let left = 0; left < SHELL_FILLS.length; left += 1) {
        for (let right = left + 1; right < SHELL_FILLS.length; right += 1) {
          const leftRole = SHELL_FILLS[left]!;
          const rightRole = SHELL_FILLS[right]!;
          const leftValue = variables[leftRole]!;
          const rightValue = variables[rightRole]!;

          expect(
            distance(leftValue, rightValue),
            `${themeId} (${appearance}): ${leftRole} ${leftValue} vs ${rightRole} ${rightValue}`,
          ).toBeGreaterThanOrEqual(shellFillFloor(themeId, leftRole, rightRole));
        }
      }
    }
  });

  // DESIGN.md §3.7: the dark rail is Ink Rail `#161412`, lifted so the rail and the title bar
  // (both paint --sidebar) read as a frame against the canvas; its text stays readable.
  it('keeps the default dark rail apart from the canvas with readable text', () => {
    const variables = buildThemeCssVariables({ themeId: 'default', dark: true });

    expect(variables['--sidebar']).toBe('#161412');
    expect(distance(variables['--sidebar']!, variables['--background']!)).toBeGreaterThanOrEqual(
      MIN_SHELL_FILL_DISTANCE,
    );
    for (const [text, fill] of [
      ['--sidebar-foreground', '--sidebar'],
      ['--sidebar-accent-foreground', '--sidebar-accent'],
    ] as const) {
      expect(
        contrast(variables[text]!, variables[fill]!),
        `${text} on ${fill}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  // AMOLED's true-black canvas leaves the default accent too close to the sidebar fill:
  // #141414 vs #0a0a0a is only ΔE00 2.13. The oklch accent keeps the pair at ≥3.
  it('keeps the AMOLED accent at least ΔE00 3 from the sidebar', () => {
    const variables = buildThemeCssVariables({ themeId: 'amoled-black', dark: true });
    const value = separation(variables['--accent']!, variables['--sidebar']!);

    expect(
      value,
      `accent ${variables['--accent']} vs sidebar ${variables['--sidebar']}`,
    ).toBeGreaterThanOrEqual(3);
  });

  // Pins the oracle itself: the published Sharma pairs are the reference values.
  it('computes CIEDE2000 from the published reference pairs', () => {
    expect(ciede2000(lab65(50, 2.6772, -79.7751), lab65(50, 0, -82.7485))).toBeCloseTo(2.0425, 4);
    expect(ciede2000(lab65(50, 3.1571, -77.2803), lab65(50, 0, -82.7485))).toBeCloseTo(2.8615, 4);
  });

  it.each(THEME_PRESET_IDS)('%s keeps the foreground readable on every shell fill', (themeId) => {
    for (const dark of [false, true]) {
      const variables = buildThemeCssVariables({ themeId, dark });
      const foreground = variables['--foreground']!;

      for (const role of SHELL_FILLS) {
        expect(
          contrast(foreground, variables[role]!),
          `${themeId}: ${foreground} on ${role} ${variables[role]!}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // DESIGN.md §3.5: the focus ring is a non-text indicator, so 3:1 is the floor.
  it.each(THEME_PRESET_IDS)('%s keeps the focus ring at 3:1 or better', (themeId) => {
    for (const dark of [false, true]) {
      const variables = buildThemeCssVariables({ themeId, dark });

      expect(
        contrast(variables['--ring']!, variables['--background']!),
        `${themeId} (${resolveThemeAppearance({ themeId, dark })}): ${variables['--ring']} on ${variables['--background']}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  // DESIGN.md §2.6: glass tiers and the elevation scale are material (material.ts), painted
  // apart from the colour roles; the wash is never themed.
  it('keeps glass tiers, the wash and the elevation scale out of the colour roles', () => {
    const variables = buildThemeCssVariables({ themeId: 'sakura', dark: true });
    const material = Object.keys(variables).filter(
      (key) =>
        key.startsWith('--glass') || key.startsWith('--elevation') || key.startsWith('--wash-'),
    );

    expect(material).toEqual([]);
  });

  it('resolves glass status colors for every preset without changing dark status colors', () => {
    for (const themeId of THEME_PRESET_IDS) {
      for (const dark of [false, true]) {
        const variables = buildThemeCssVariables({ themeId, dark });
        const appearance = resolveThemeAppearance({ themeId, dark });

        for (const token of GLASS_STATUS_TOKENS) {
          expect(variables[token.glass]).toBeTruthy();
          const expected =
            appearance === 'light'
              ? token.light
              : themeId === 'vercel-monochrome' && token.glass === '--success-glass'
                ? '#167bfa'
                : variables[token.status];
          expect(variables[token.glass]).toBe(expected);
        }
      }
    }
  });

  it('keeps glass status text above 4.5:1 on regular glass for every preset', () => {
    for (const themeId of THEME_PRESET_IDS) {
      for (const dark of [false, true]) {
        const settings = { themeId, dark };
        const variables = buildThemeCssVariables(settings);
        const appearance = resolveThemeAppearance(settings);
        const fill = regularGlassFill(variables['--background']!, appearance === 'dark');

        for (const token of GLASS_STATUS_TOKENS) {
          const foreground = variables[token.glass]!;
          expect(
            contrast(foreground, fill),
            `${themeId} (${appearance}): ${token.glass} ${foreground} on regular glass ${fill}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it.each(THEME_PRESET_IDS)('%s emits only valid CSS colors', (themeId) => {
    for (const dark of [false, true]) {
      const variables = buildThemeCssVariables({ themeId, dark });
      const appearance = resolveThemeAppearance({ themeId, dark });

      for (const [role, value] of Object.entries(variables)) {
        expect(value, `${themeId} (${appearance}): ${role}`).toMatch(CSS_COLOR);
        expect(() => channels(value)).not.toThrow();
      }
    }
  });

  it('expresses the AMOLED neutral roles in oklch', () => {
    const variables = buildThemeCssVariables({ themeId: 'amoled-black', dark: true });

    for (const role of [
      '--background',
      '--foreground',
      '--card',
      '--border',
      '--accent',
      '--secondary',
      '--sidebar',
      '--sidebar-accent',
      '--reader-background',
    ] as const) {
      expect(variables[role]).toMatch(/^oklch\(/);
    }
  });
});

// The design-system switch paints its off track with `--muted-foreground`
// (switch.tsx) plus a `--ring` rim as an independent boundary. WCAG 1.4.11 needs
// 3:1 for that non-text indicator against the canvas and the card, the two
// surfaces a settings row sits on; the rim survives a custom override that
// flattens the fill.
describe('switch off track', () => {
  const surfaces = ['--background', '--card'] as const;

  it.each(['minimal-light', 'minimal-dark'] as const)(
    '%s clears 3:1 on every surface it is placed on',
    (themeId) => {
      const variables = buildThemeCssVariables({ themeId, dark: false });

      for (const surface of surfaces) {
        expect(
          contrast(variables['--muted-foreground']!, variables[surface]!),
          `${themeId}: ${variables['--muted-foreground']} on ${surface} ${variables[surface]}`,
        ).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it.each(THEME_PRESET_IDS)('%s keeps the floor in both appearances', (themeId) => {
    for (const dark of [false, true]) {
      const variables = buildThemeCssVariables({ themeId, dark });

      for (const surface of surfaces) {
        expect(
          contrast(variables['--muted-foreground']!, variables[surface]!),
          `${themeId} (${resolveThemeAppearance({ themeId, dark })}): on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('keeps the rim boundary when a custom theme flattens the off fill', () => {
    for (const themeId of ['minimal-light', 'minimal-dark'] as const) {
      const definition = presetToThemeDefinition(getThemePreset(themeId));
      const background = definition.light.seeds.background;
      const hostile = {
        ...definition,
        id: `custom:${themeId}`,
        name: `Custom ${themeId}`,
        basedOn: themeId,
        light: {
          ...definition.light,
          overrides: { '--muted-foreground': background },
        },
      };

      const variables = buildThemeCssVariablesForDefinition(hostile, 'light');

      // The fill alone would vanish; the rim must not depend on it.
      expect(contrast(variables['--muted-foreground']!, variables['--background']!)).toBeLessThan(
        3,
      );
      for (const surface of surfaces) {
        expect(
          contrast(variables['--ring']!, variables[surface]!),
          `${themeId}: rim ${variables['--ring']} on ${surface} ${variables[surface]}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

// DESIGN.md §3.5 floors body text at 4.5:1 and the focus ring at 3:1. Every built-in
// preset paints its own canvas, so each one must clear those floors against its own
// background in both appearances, not just the default theme.
describe('all-preset text and ring contrast', () => {
  const appearances = [false, true] as const;

  it.each(THEME_PRESET_IDS)('%s clears body text and ring floors on its own canvas', (themeId) => {
    for (const dark of appearances) {
      const settings = { themeId, dark };
      const variables = buildThemeCssVariables(settings);
      const appearance = resolveThemeAppearance(settings);
      const background = variables['--background']!;
      const label = `${themeId} (${appearance})`;

      for (const role of ['--foreground', '--muted-foreground'] as const) {
        const ratio = contrast(variables[role]!, background);
        expect(
          ratio,
          `${label}: ${role} ${variables[role]} on background ${background} = ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      const ringRatio = contrast(variables['--ring']!, background);
      expect(
        ringRatio,
        `${label}: --ring ${variables['--ring']} on background ${background} = ${ringRatio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  // `--muted-foreground` is body text on every neutral surface of the default theme,
  // including the `--accent` hover and selected fill, so keep the wider surface sweep.
  const surfaces = ['--background', '--card', '--muted', '--accent'] as const;

  it.each(appearances)(
    'default keeps muted text at 4.5:1 on every neutral surface (dark: %s)',
    (dark) => {
      const variables = buildThemeCssVariables({ themeId: 'default', dark });

      for (const surface of surfaces) {
        expect(
          contrast(variables['--muted-foreground']!, variables[surface]!),
          `${variables['--muted-foreground']} on ${surface} ${variables[surface]}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
});
