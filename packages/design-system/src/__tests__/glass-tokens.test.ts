// @vitest-environment node
// Node (not jsdom) so `import.meta.url` is a file URL and the stylesheet can be read directly.
import { describe, expect, it } from 'vitest';
import { globSync, readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8');

/** The declaration block of a selector, e.g. `:root,\n.light { ... }` up to its closing brace. */
function block(selector: string, source = css): string {
  const normalized = source.replace(/\s+/g, ' ');
  const start = normalized.indexOf(selector.replace(/\s+/g, ' '));
  expect(start, `missing block: ${selector}`).toBeGreaterThanOrEqual(0);
  const open = normalized.indexOf('{', start);
  const close = normalized.indexOf('}', open);
  return normalized.slice(open, close);
}

function token(source: string, name: string): string {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(source);
  expect(match, `missing token ${name}`).not.toBeNull();
  return match![1]!.replace(/\s+/g, ' ').trim();
}

const light = block(':root,\n.light {');
const dark = block('.dark {');
const washTokens = ['--wash-a', '--wash-b', '--wash-c', '--wash-d'] as const;

// --- WCAG 2.x relative luminance, the method DESIGN.md §3.5 measures with. ---

function channels(hex: string): readonly [number, number, number] {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = channels(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** The effective colour of a tier fill over a backdrop, as §3.5 computes it. */
function composite(fill: string, backdrop: string): string {
  const match = /(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)/.exec(fill);
  if (match === null) {
    throw new Error(`no rgb() fill in ${fill}`);
  }
  const [r, g, b, alpha] = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  const [br, bg, bb] = channels(backdrop);
  return `#${[r, g, b]
    .map((c, index) =>
      Math.round(c * alpha + [br, bg, bb][index]! * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

describe('glass tokens', () => {
  // DESIGN.md §2.6: the stylesheet paints the default theme (Hanko Pop), a flat theme whose
  // app glass tiers are opaque; each theme repaints them on the root.
  it('defines the four tiers with the default theme fills', () => {
    expect(token(light, '--glass-thin')).toBe('rgb(255 255 255 / 1)');
    expect(token(light, '--glass-regular')).toBe('rgb(255 255 255 / 1)');
    expect(token(light, '--glass-thick')).toBe('rgb(255 255 255 / 1)');
    expect(token(dark, '--glass-thin')).toBe('rgb(33 26 22 / 1)');
    expect(token(dark, '--glass-regular')).toBe('rgb(33 26 22 / 1)');
    expect(token(dark, '--glass-thick')).toBe('rgb(33 26 22 / 1)');
    // §2.1 — the stage is theme-independent.
    expect(token(block(':root {'), '--glass-stage')).toBe('rgb(0 0 0 / 0.78)');
    expect(dark).not.toContain('--glass-stage');
  });

  it('defines the §2.2 refraction recipe and the §3.5 plate', () => {
    expect(token(light, '--glass-edge')).toBe('rgb(255 255 255 / 0.5)');
    expect(token(light, '--glass-specular')).toBe('rgb(255 255 255 / 0.7)');
    expect(token(light, '--glass-inner')).toBe('inset 0 -1px 0 rgb(0 0 0 / 0.05)');
    expect(token(light, '--glass-sheen')).toContain('linear-gradient(180deg');
    expect(token(light, '--glass-plate')).toBe('rgb(255 255 255 / 0.35)');
    expect(token(dark, '--glass-edge')).toBe('rgb(255 255 255 / 0.08)');
    expect(token(dark, '--glass-plate')).toBe('rgb(20 18 16 / 0.35)');
    expect(token(light, '--glass-muted-foreground')).toBe('#4d463f');
    expect(token(dark, '--glass-muted-foreground')).toBe('#c9bca8');
  });

  it('keeps displacement inactive in low-transparency and reduced-motion profiles', () => {
    expect(css.replace(/\s+/g, ' ')).toContain(
      ':is([data-glass="cheap"], [data-transparency="solid"]) [data-refraction-surface="displacement"]',
    );
    expect(css).toContain('@media (prefers-reduced-transparency: reduce)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('composes displacement with each tier filter on the backdrop-sampling surface', () => {
    const expected = {
      thin: 'blur(12px) saturate(140%)',
      regular: 'blur(20px) saturate(160%)',
      thick: 'blur(32px) saturate(180%)',
      stage: 'blur(24px) saturate(120%)',
    };

    for (const [tier, filter] of Object.entries(expected)) {
      const utility = block(`@utility glass-${tier} {`);
      expect(token(utility, '--glass-tier-filter')).toBe(filter);
      expect(token(utility, 'backdrop-filter')).toBe('var(--glass-tier-filter)');
    }

    const displacement = block('[data-refraction-surface="displacement"]');
    expect(token(displacement, '-webkit-backdrop-filter')).toBe(
      'var(--glass-refraction-filter) var(--glass-tier-filter)',
    );
    expect(token(displacement, 'backdrop-filter')).toBe(
      'var(--glass-refraction-filter) var(--glass-tier-filter)',
    );
    expect(displacement).not.toMatch(/(?:^|[;\s])filter:/);
  });

  it('disables surface displacement in CSS fallback profiles', () => {
    const surfaceSelector = '[data-refraction-surface="displacement"]';

    const fallbacks = [
      block(`:is([data-glass="cheap"], [data-transparency="solid"]) ${surfaceSelector}`),
      block(surfaceSelector, css.slice(css.indexOf('@supports not ((backdrop-filter: blur(1px))'))),
      block(
        surfaceSelector,
        css.slice(css.indexOf('@media (prefers-reduced-transparency: reduce)')),
      ),
      block(surfaceSelector, css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))),
    ];

    for (const fallback of fallbacks.slice(0, 3)) {
      expect(token(fallback, '-webkit-backdrop-filter')).toBe('none');
      expect(token(fallback, 'backdrop-filter')).toBe('none');
      expect(fallback).not.toMatch(/(?:^|[;\s])filter:/);
    }
    expect(token(fallbacks[3]!, '-webkit-backdrop-filter')).toBe('var(--glass-tier-filter)');
    expect(token(fallbacks[3]!, 'backdrop-filter')).toBe('var(--glass-tier-filter)');
  });

  it('hides the wash before profile resolution and in fallback modes', () => {
    expect(css).toContain(':root:not([data-glass="full"]) [data-ambient-backdrop]');
    expect(css).toContain(
      ':is([data-glass="cheap"], [data-transparency="solid"]) [data-ambient-backdrop]',
    );
    expect(css).toContain(':root:not([data-wash="on"]) [data-ambient-backdrop]');
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\[data-ambient-backdrop\]\s*\{\s*display: none;/,
    );
  });

  it('defines the detail cover glow and hides it with the same fallback resolution as the wash', () => {
    const glow = block('@utility cover-glow {');
    expect(token(glow, 'filter')).toBe('blur(70px) saturate(160%)');
    expect(token(glow, 'opacity')).toBe('0.55');
    expect(token(glow, 'object-fit')).toBe('cover');
    expect(token(glow, 'pointer-events')).toBe('none');
    expect(glow).toContain('position: absolute');

    const normalized = css.replace(/\s+/g, ' ');
    expect(normalized).toContain(':root:not([data-glass="full"]) [data-cover-glow]');
    expect(normalized).toContain(
      ':is([data-glass="cheap"], [data-transparency="solid"]) [data-cover-glow]',
    );
    // The theme flag uses its own root attribute so `[data-cover-glow]` only ever matches
    // glow elements and `<html>` is never hidden (including under reduced transparency).
    expect(normalized).toContain(':root[data-theme-cover-glow="off"] [data-cover-glow]');
    expect(normalized).not.toMatch(/:root\[data-cover-glow/);
    expect(normalized).not.toMatch(/\[data-cover-glow\]\s*\[data-cover-glow\]/);
    expect(normalized).toMatch(
      /@media \(prefers-reduced-transparency: reduce\)[\s\S]*?\[data-cover-glow\]\s*\{\s*display: none;/,
    );
  });

  it('defines the three glass status colors and exposes them to Tailwind', () => {
    expect(token(light, '--destructive-glass')).toBe('#b91c1c');
    expect(token(light, '--success-glass')).toBe('#15803d');
    expect(token(light, '--warning-glass')).toBe('#b45309');
    expect(token(dark, '--destructive-glass')).toBe('#f87171');
    expect(token(dark, '--success-glass')).toBe('#4ade80');
    expect(token(dark, '--warning-glass')).toBe('#fbbf24');
    expect(css).toContain('--color-destructive-glass: var(--destructive-glass)');
    expect(css).toContain('--color-success-glass: var(--success-glass)');
    expect(css).toContain('--color-warning-glass: var(--warning-glass)');
  });

  it('bundles the §4 faces from the fontsource packages, keeping the stacks and their fallbacks', () => {
    expect(css).toContain('@import "@fontsource-variable/inter"');
    expect(css).toContain('@import "@fontsource-variable/jetbrains-mono"');
    // Each stack name is backed by an @font-face that points at the fontsource woff2 file.
    for (const [family, file] of [
      ['Inter', 'inter-latin-wght-normal.woff2'],
      ['JetBrains Mono', 'jetbrains-mono-latin-wght-normal.woff2'],
    ]) {
      const start = css.indexOf(`font-family: "${family}";`);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(css.slice(start, css.indexOf('}', start))).toContain(file);
    }
    const theme = block('@theme inline {');
    expect(token(theme, '--font-family-sans')).toBe(
      '"Inter", ui-sans-serif, system-ui, sans-serif',
    );
    expect(token(theme, '--font-family-display')).toBe(
      '"Inter", ui-sans-serif, system-ui, sans-serif',
    );
    expect(token(theme, '--font-family-mono')).toBe('"JetBrains Mono", ui-monospace, monospace');
  });

  it('defines the ten P3 type roles as utilities, with 11px glass micro labels', () => {
    for (const role of [
      'type-display-xl',
      'type-display-lg',
      'type-title',
      'type-heading',
      'type-body',
      'type-body-lg',
      'type-label',
      'type-meta',
      'type-micro',
      'type-code',
    ]) {
      expect(css).toContain(`@utility ${role} {`);
    }
    expect(token(block('@utility type-micro {'), 'font-size')).toBe('11px');
    expect(token(block('@utility type-micro {'), 'font-weight')).toBe('500');
    expect(block('@theme inline {')).not.toContain('--text-');
  });

  it('uses four approved wash colours per theme, each painted over the canvas', () => {
    expect(washTokens.map((name) => token(light, name))).toEqual([
      '#ffd6c2',
      '#d9cffd',
      '#c9ecd9',
      '#ffe9b8',
    ]);
    expect(washTokens.map((name) => token(dark, name))).toEqual([
      '#5a2b3f',
      '#2a2f7a',
      '#1d4a52',
      '#5b3a1a',
    ]);
    const ambient = block('@utility ambient-backdrop {');
    expect(token(ambient, 'background-color')).toBe('var(--background)');
    expect(
      [
        ...token(ambient, 'background-image').matchAll(
          /radial-gradient\([^,]+, var\((--wash-\w)\)/g,
        ),
      ].map((match) => match[1]),
    ).toEqual(washTokens);
    expect(token(dark, '--wash-opacity')).toBe('0.95');
  });

  // DESIGN.md §2.6: the scale lives in `@theme` (not inline) so each theme repaints it; the
  // stylesheet holds the default theme's (Hanko Pop) values.
  it('uses the default theme shape scale, re-resolvable per theme', () => {
    const theme = block('@theme {');
    expect(token(theme, '--radius-btn')).toBe('0.875rem');
    expect(token(theme, '--radius-badge')).toBe('9999px');
    expect(token(theme, '--radius-control')).toBe('0.875rem');
    expect(token(theme, '--radius-box')).toBe('1.25rem');
    expect(token(theme, '--radius-glass')).toBe('1.5rem');
    // A 20px checkbox stays a box (never a circle) on round-control themes: capped at 6px.
    expect(token(theme, '--radius-control-sm')).toBe('min(var(--radius-control), 0.375rem)');
    expect(block('@theme inline {')).not.toContain('--radius-');
  });

  it('wires the §2.4 elevation scale onto the shadow tokens', () => {
    // Hanko Pop's steps are hard ink offsets (DESIGN.md §2.4, §2.6).
    expect(token(light, '--elevation-1')).toBe('2px 2px 0 #121010');
    expect(token(dark, '--elevation-4')).toBe('6px 6px 0 #000000');
    expect(css).toContain('--shadow-sm: var(--elevation-1)');
    expect(css).toContain('--shadow-md: var(--elevation-2)');
    expect(css).toContain('--shadow-lg: var(--elevation-3)');
    expect(css).toContain('--shadow-xl: var(--elevation-4)');
  });

  it('keeps every tier, the recipe and the wash resolvable', () => {
    for (const level of ['glass-thin', 'glass-regular', 'glass-thick', 'glass-stage']) {
      expect(css).toContain(`@utility ${level}`);
    }
    expect(css).toContain('@utility glass-refraction');
    expect(css).toContain('@utility glass-refraction-edge');
    expect(css).toContain('@utility glass-plate');
    expect(css).toContain('@utility ambient-backdrop');
  });

  it('defines the shared modal scrim as the documented backdrop-filter exception', () => {
    const scrim = block('@utility glass-scrim {');
    expect(token(scrim, 'background-color')).toBe('rgb(0 0 0 / 0.55)');
    expect(token(scrim, 'backdrop-filter')).toBe('blur(8px)');
  });

  it('carries the §2.5 resolution paths', () => {
    expect(css).toContain('[data-glass="cheap"]');
    expect(css).toContain('[data-transparency="solid"]');
    expect(css).toContain('[data-ambient-backdrop]');
    expect(css).toContain('@supports not ((backdrop-filter: blur(1px))');
    expect(css).toContain('@media (prefers-reduced-transparency: reduce)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    // The opaque resolution names the per-tier token, so the hierarchy survives.
    expect(css).toContain('background-color: var(--glass-opaque)');
    expect(css).toContain('--glass-opaque: var(--surface)');
    expect(css).toContain('--glass-opaque: var(--surface-raised)');
    expect(css).toContain('--glass-opaque: rgb(0 0 0 / 0.88)');
  });
});

describe('primary accent', () => {
  it.each([
    ['light', light, '#c8261b'],
    ['dark', dark, '#ff5a47'],
  ])('keeps normal text on the %s stamp-red fill at or above 4.5:1', (_, theme, coral) => {
    const fill = token(theme, '--primary');
    const ink = token(theme, '--primary-foreground');

    expect(fill).toBe(coral);
    expect(contrast(ink, fill), `${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
  });

  it('defines the soft accent without altering the opaque primary pair', () => {
    expect(token(light, '--primary-soft')).toBe('rgb(200 38 27 / 0.12)');
    expect(token(dark, '--primary-soft')).toBe('rgb(255 90 71 / 0.18)');
  });

  it('does not use primary as standalone text in runtime app or package source', () => {
    const root = new URL('../../../../', import.meta.url);
    const files = globSync(['apps/*/{app,src}/**/*.{ts,tsx}', 'packages/*/src/**/*.{ts,tsx}'], {
      cwd: root,
      exclude: ['**/__tests__/**', '**/*.test.*'],
    });
    const barePrimary = /\btext-primary(?![\w-])/;
    expect(files).toContain('apps/web/app/layouts/AppShellLayout.tsx');
    expect(files).toContain('packages/design-system/src/components/ui/button-variants.ts');
    expect(
      files.filter((file) => barePrimary.test(readFileSync(new URL(file, root), 'utf8'))),
    ).toEqual([]);
  });
});

describe('glass contrast floors (DESIGN.md §3.5)', () => {
  const canvasLight = token(light, '--background');
  const canvasDark = token(dark, '--background');
  const secondaryLight = token(light, '--glass-muted-foreground');
  const secondaryDark = token(dark, '--glass-muted-foreground');

  it('clears 4.5:1 for ink on every tier over the canvas', () => {
    for (const tier of ['--glass-thin', '--glass-regular', '--glass-thick'] as const) {
      expect(
        contrast('#141210', composite(token(light, tier), canvasLight)),
        `light ${tier}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast('#f5f2eb', composite(token(dark, tier), canvasDark)),
        `dark ${tier}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('clears 4.5:1 for glass secondary text on thick glass over imagery', () => {
    expect(
      contrast(secondaryLight, composite('rgb(255 255 255 / 0.82)', '#000000')),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(secondaryDark, composite('rgb(20 18 16 / 0.78)', '#ffffff')),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('clears 4.5:1 for glass status text on regular glass over the canvas', () => {
    const lightGlass = composite(token(light, '--glass-regular'), canvasLight);
    const darkGlass = composite(token(dark, '--glass-regular'), canvasDark);

    for (const status of ['destructive', 'success', 'warning'] as const) {
      expect(
        contrast(token(light, `--${status}-glass`), lightGlass),
        `light --${status}-glass`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(token(dark, `--${status}-glass`), darkGlass),
        `dark --${status}-glass`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('clears 7:1 for glass secondary text over the ambient canvas', () => {
    expect(contrast(secondaryLight, canvasLight)).toBeGreaterThanOrEqual(7);
    expect(contrast(secondaryDark, canvasDark)).toBeGreaterThanOrEqual(7);
  });

  it.each([
    ['light', light],
    ['dark', dark],
  ])('keeps %s shell text and focus legible over the four wash stops', (_, theme) => {
    // Check the opaque stops, including dark before the wash's opacity dilutes it toward the canvas.
    for (const wash of washTokens) {
      const background = token(theme, wash);
      for (const role of ['--foreground', '--muted-foreground', '--glass-muted-foreground']) {
        expect(
          contrast(token(theme, role), background),
          `${role} on ${wash}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrast(token(theme, '--ring'), background),
        `focus on ${wash}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  it.each([
    ['light', light],
    ['dark', dark],
  ])('keeps %s glass ink and focus legible over the four wash stops', (_, theme) => {
    // Dialog, palette and sheet surfaces sit on regular/thick glass over the wash, so
    // measure the composited fill, not the bare stop.
    for (const wash of washTokens) {
      const backdrop = token(theme, wash);
      for (const tier of ['--glass-regular', '--glass-thick'] as const) {
        const surface = composite(token(theme, tier), backdrop);
        for (const role of ['--foreground', '--muted-foreground', '--glass-muted-foreground']) {
          expect(
            contrast(token(theme, role), surface),
            `${role} on ${tier} over ${wash}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        expect(
          contrast(token(theme, '--ring'), surface),
          `focus on ${tier} over ${wash}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('keeps the focus ring at or above 3:1 on the canvas and on the surface (§3.3 fix)', () => {
    const ringLight = token(light, '--ring');
    const ringDark = token(dark, '--ring');

    expect(contrast(ringLight, canvasLight)).toBeGreaterThanOrEqual(3);
    expect(contrast(ringDark, canvasDark)).toBeGreaterThanOrEqual(3);
    expect(contrast(ringLight, token(light, '--surface'))).toBeGreaterThanOrEqual(3);
    expect(contrast(ringDark, token(dark, '--surface'))).toBeGreaterThanOrEqual(3);
    // The default theme's (Hanko Pop) measured values: an ink ring in light, a warm grey in dark.
    expect(contrast(ringLight, canvasLight)).toBeCloseTo(17.67, 1);
    expect(contrast(ringDark, canvasDark)).toBeCloseTo(6.6, 1);
  });

  it('keeps white stage labels above 4.5:1 over a white page at the 0.78 alpha floor', () => {
    expect(contrast('#b3b3b3', composite('rgb(0 0 0 / 0.78)', '#ffffff'))).toBeGreaterThanOrEqual(
      4.5,
    );
  });
});
