// @vitest-environment node
// Node (not jsdom) so `import.meta.url` is a file URL and the stylesheet can be read directly.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CSS_EASING } from '../tokens/css-easing.js';
import { DURATION } from '../tokens/duration.js';
import { STAGGER } from '../tokens/stagger.js';

const css = readFileSync(new URL('../../styles/globals.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

function bodyAt(start: number): string {
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error(`unclosed block at ${start}`);
}

/** The body of the first block opened by `opener` (and holding `needle`, when given). */
function block(opener: string, needle?: string): string {
  for (let start = css.indexOf(opener); start !== -1; start = css.indexOf(opener, start + 1)) {
    const body = bodyAt(start);
    if (needle === undefined || body.includes(needle)) return body;
  }
  throw new Error(`missing block: ${opener} ${needle ?? ''}`);
}

function declarations(source: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of source.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    map.set(match[1]!, match[2]!.replace(/\s+/g, ' ').trim());
  }
  return map;
}

const kebab = (key: string) => key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);

const theme = declarations(block('@theme static {'));
const root = declarations(block(':root {', '--motion-stagger-step: 30ms'));
const reducedByMedia = declarations(
  block('@media (prefers-reduced-motion: reduce) {', '--motion-stagger-step'),
);
const reducedInApp = declarations(block(':root[data-motion="reduce"] {'));

/** The CSS twins: every shared duration except the reader's own pair, every easing except the rail. */
const cssDurations = Object.entries(DURATION).filter(([key]) => !key.startsWith('reader'));
const cssEasings = Object.entries(CSS_EASING).filter(([key]) => key !== 'readerRail');

describe('motion tokens: the CSS twins match the GSAP scale', () => {
  it.each(cssDurations)('duration %s has the same value in CSS', (key, ms) => {
    expect(theme.get(`--transition-duration-${kebab(key)}`)).toBe(`${ms}ms`);
  });

  it.each(cssEasings)('easing %s has the same curve in CSS', (key, curve) => {
    expect(theme.get(`--ease-${kebab(key)}`)).toBe(curve);
  });

  it('the stagger law has the same step and cap in CSS', () => {
    expect(root.get('--motion-stagger-step')).toBe(`${STAGGER.step}ms`);
    expect(root.get('--motion-stagger-cap')).toBe(`${STAGGER.cap}`);
  });
});

describe.each([
  ['the OS query', reducedByMedia],
  ['the in-app root attribute', reducedInApp],
])('reduced motion through %s', (_source, reduced) => {
  it.each(cssDurations.filter(([, ms]) => ms > 0))('resolves %s to 0ms', (key) => {
    expect(reduced.get(`--transition-duration-${kebab(key)}`)).toBe('0ms');
  });

  it('removes the stagger step and the press travel and scale', () => {
    expect(reduced.get('--motion-stagger-step')).toBe('0ms');
    expect(reduced.get('--press-depth')).toBe('0px');
    expect(reduced.get('--press-scale')).toBe('1');
  });
});

describe('the motion-reduce variant', () => {
  it('honours the in-app root attribute as well as the media query', () => {
    const variant = block('@custom-variant motion-reduce {');
    expect(variant).toContain('@media (prefers-reduced-motion: reduce)');
    expect(variant).toContain('[data-motion="reduce"]');
  });

  it('keeps motion-safe off when the in-app preference reduces motion', () => {
    const variant = block('@custom-variant motion-safe {');
    expect(variant).toContain(':not([data-motion="reduce"], [data-motion="reduce"] *)');
  });
});

describe('the press utilities', () => {
  it.each(['press-stamp', 'press-card', 'press-soft'])(
    '%s stays still when disabled and never tweens the shadow',
    (utility) => {
      const body = block(`@utility ${utility} {`);
      expect(body).toContain(':active:not(:disabled, [aria-disabled="true"])');
      expect(body).toContain('var(--transition-duration-press)');
      const property = /transition-property:([^;]+);/.exec(body)?.[1] ?? '';
      expect(property).not.toMatch(/box-shadow|all/);
    },
  );
});

describe('the theme-switch guard', () => {
  it('zeroes every transition under the root attribute', () => {
    const guard = block('[data-theme-switching] *::after {');
    expect(guard).toContain('transition-duration: 0s !important');
  });
});
