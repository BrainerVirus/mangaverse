// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { getBuiltInThemeDefinition } from './built-in-themes.js';
import { parseCssColor } from './color.js';
import { buildThemeCssVariablesForDefinition } from './derive.js';
import { buildThemeMaterialVariables, resolveThemeMaterial } from './material.js';
import { MANGA_THEME_IDS } from './presets.js';
import type { ThemeAppearance } from './tokens.js';

type Rgb = readonly [number, number, number];

function rgb(value: string): Rgb {
  const parsed = parseCssColor(value);
  if (parsed === undefined) throw new Error(`Unparseable theme color: ${value}`);
  return parsed;
}

/** WCAG 2.x relative luminance on 0–1 sRGB channels. */
function luminance([r, g, b]: Rgb): number {
  const channel = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Source-over compositing of a tint at `alpha` on an opaque backdrop. */
function composite(tint: Rgb, alpha: number, under: Rgb): Rgb {
  return [0, 1, 2].map((i) => tint[i]! * alpha + under[i]! * (1 - alpha)) as unknown as Rgb;
}

const WHITE: Rgb = [1, 1, 1];
const BLACK: Rgb = [0, 0, 0];
const TEXT = 4.5;
const GRAPHIC = 3;

interface Pair {
  readonly label: string;
  readonly fg: Rgb;
  readonly bg: Rgb;
  readonly floor: number;
}

/**
 * Every semantic pair the shell paints, in the theme's resolved variables (DESIGN.md §3.5).
 * Glass pairs are composited over the canvas and over pure black and white imagery with blur
 * ignored, so they are lower bounds: primary ink on regular glass, secondary ink on thick
 * glass (the tier DESIGN.md §3.5 assigns it).
 */
function themePairs(themeId: string, appearance: ThemeAppearance): readonly Pair[] {
  const definition = getBuiltInThemeDefinition(themeId);
  const v = buildThemeCssVariablesForDefinition(definition, appearance);
  const m = buildThemeMaterialVariables(definition, appearance);
  const glass = resolveThemeMaterial(definition, appearance).glass;
  const c = (value: string) => rgb(value);
  const text = (label: string, fg: string, bg: string): Pair => ({
    label,
    fg: c(fg),
    bg: c(bg),
    floor: TEXT,
  });
  const graphic = (label: string, fg: string, bg: string): Pair => ({
    label,
    fg: c(fg),
    bg: c(bg),
    floor: GRAPHIC,
  });

  const pairs: Pair[] = [
    text('foreground / background', v['--foreground'], v['--background']),
    text('foreground / surface', v['--foreground'], m['--surface']),
    text('foreground / surface-raised', v['--foreground'], m['--surface-raised']),
    text('foreground / muted', v['--foreground'], v['--muted']),
    text('card-foreground / card', v['--card-foreground'], v['--card']),
    text('popover-foreground / popover', v['--popover-foreground'], v['--popover']),
    text('muted-foreground / background', v['--muted-foreground'], v['--background']),
    text('muted-foreground / card', v['--muted-foreground'], v['--card']),
    text('muted-foreground / surface', v['--muted-foreground'], m['--surface']),
    text('muted-foreground / muted', v['--muted-foreground'], v['--muted']),
    text('muted-foreground / accent', v['--muted-foreground'], v['--accent']),
    text('muted-foreground / sidebar', v['--muted-foreground'], v['--sidebar']),
    text('primary-foreground / primary', v['--primary-foreground'], v['--primary']),
    text('secondary-foreground / secondary', v['--secondary-foreground'], v['--secondary']),
    text('accent-foreground / accent', v['--accent-foreground'], v['--accent']),
    text('destructive-foreground / destructive', v['--destructive-foreground'], v['--destructive']),
    text('sidebar-foreground / sidebar', v['--sidebar-foreground'], v['--sidebar']),
    text(
      'sidebar-accent-foreground / sidebar-accent',
      v['--sidebar-accent-foreground'],
      v['--sidebar-accent'],
    ),
    graphic('ring / background', v['--ring'], v['--background']),
    graphic('ring / card', v['--ring'], v['--card']),
    graphic('edge / background', m['--edge'], v['--background']),
    graphic('edge / surface', m['--edge'], m['--surface']),
    graphic('edge / surface-raised', m['--edge'], m['--surface-raised']),
    graphic('edge / card', m['--edge'], v['--card']),
    graphic('edge / popover', m['--edge'], v['--popover']),
    // The tab and segmented pill sits in a `--muted` trough; an accent-solid row fills with `--accent`.
    graphic('edge / muted (trough)', m['--edge'], v['--muted']),
    graphic('edge / accent (fill)', m['--edge'], v['--accent']),
    graphic('edge / sidebar', m['--edge'], v['--sidebar']),
    // Progress: the determinate fill against its `--muted` track (every size and the ink tone).
    graphic('progress-fill / muted (track)', m['--progress-fill'], v['--muted']),
    // The floating picker's store row, at rest and under the pointer.
    text('accent-text / popover', m['--accent-text'], v['--popover']),
    text('accent-text / muted (hover)', m['--accent-text'], v['--muted']),
    // The library heart on a list or compact row, saved and (while a removal settles) not.
    graphic('progress-fill (row heart) / card', m['--progress-fill'], v['--card']),
    graphic('muted-foreground (row heart) / card', v['--muted-foreground'], v['--card']),
    graphic('foreground (ink tone) / muted (track)', v['--foreground'], v['--muted']),
    graphic('destructive / background', v['--destructive'], v['--background']),
  ];

  const tint = c(glass.tint);
  // Dialogs, sheets and the command palette wear the edge on thick glass, over the modal scrim
  // (`glass-scrim`, black at .55) or straight over imagery. Thin and regular glass keep the
  // `--glass-edge` hairline instead, so they are not edge backdrops.
  const scrim = (under: Rgb) => composite(BLACK, 0.55, under);
  for (const [where, under] of [
    ['canvas', c(v['--background'])],
    ['black imagery', BLACK],
    ['white imagery', WHITE],
    ['scrimmed canvas', scrim(c(v['--background']))],
    ['scrimmed black imagery', scrim(BLACK)],
    ['scrimmed white imagery', scrim(WHITE)],
  ] as const) {
    pairs.push({
      label: `edge / thick glass over ${where}`,
      fg: c(m['--edge']),
      bg: composite(tint, glass.thick, under),
      floor: GRAPHIC,
    });
  }
  const backdrops: readonly [string, Rgb][] = [
    ['canvas', c(v['--background'])],
    ['black imagery', BLACK],
    ['white imagery', WHITE],
  ];
  for (const [where, under] of backdrops) {
    const regular = composite(tint, glass.regular, under);
    const thick = composite(tint, glass.thick, under);
    pairs.push(
      {
        label: `foreground / regular glass over ${where}`,
        fg: c(v['--foreground']),
        bg: regular,
        floor: TEXT,
      },
      {
        label: `glass-muted-foreground / thick glass over ${where}`,
        fg: c(m['--glass-muted-foreground']),
        bg: thick,
        floor: TEXT,
      },
    );
  }
  const regularOverCanvas = composite(tint, glass.regular, c(v['--background']));
  for (const status of ['--destructive-glass', '--success-glass', '--warning-glass'] as const) {
    pairs.push({
      label: `${status} / regular glass over canvas`,
      fg: c(v[status]),
      bg: regularOverCanvas,
      floor: TEXT,
    });
  }
  return pairs;
}

const CASES = MANGA_THEME_IDS.flatMap((themeId) =>
  (['light', 'dark'] as const).map((appearance) => [themeId, appearance] as const),
);

describe('manga theme contrast (WCAG 2.2 AA)', () => {
  it.each(CASES)('%s (%s) clears 4.5:1 for text and 3:1 for graphics', (themeId, appearance) => {
    const failures = themePairs(themeId, appearance)
      .map((pair) => ({ ...pair, ratio: contrast(pair.fg, pair.bg) }))
      .filter((pair) => pair.ratio < pair.floor)
      .map((pair) => `${pair.label}: ${pair.ratio.toFixed(2)}:1 < ${pair.floor}:1`);

    expect(failures).toEqual([]);
  });

  it('measures pairs with the WCAG formula (published reference values)', () => {
    expect(contrast(BLACK, WHITE)).toBeCloseTo(21, 5);
    // README round 1, option 2: paper #fffaf0 on stamp red #c8261b is 5.38:1.
    expect(contrast(rgb('#fffaf0'), rgb('#c8261b'))).toBeCloseTo(5.38, 2);
  });

  it('keeps the reader stage out of every manga theme', () => {
    for (const [themeId, appearance] of CASES) {
      const definition = getBuiltInThemeDefinition(themeId);
      const material = buildThemeMaterialVariables(definition, appearance);
      expect(Object.keys(material).filter((key) => key.includes('stage'))).toEqual([]);
      expect(definition[appearance].seeds.readerBackground).toBe(
        appearance === 'dark' ? '#0c0b0a' : '#faf8f5',
      );
    }
  });
});

describe('sidebar section lines', () => {
  const sidebar = readFileSync(
    new URL('../../components/shell/DesktopSidebar.tsx', import.meta.url),
    'utf8',
  );
  const lines = [...sidebar.matchAll(/\bh-px\b[^"]*/g)].map(([classes]) => classes);
  const strengths = lines.map((classes) =>
    Number(/\bbg-sidebar-foreground\/(\d+)/.exec(classes)?.[1] ?? 0),
  );

  it.each(
    MANGA_THEME_IDS.flatMap((id) =>
      (['light', 'dark'] as const).map((mode) => [id, mode] as const),
    ),
  )('Given %s in %s, Then every section line shows on the rail', (id, mode) => {
    const v = buildThemeCssVariablesForDefinition(getBuiltInThemeDefinition(id), mode);
    const rail = rgb(v['--sidebar']!);
    expect(strengths).toHaveLength(2);
    for (const strength of strengths) {
      const line = composite(rgb(v['--sidebar-foreground']!), strength / 100, rail);
      expect(contrast(line, rail)).toBeGreaterThan(1.5);
    }
  });
});
