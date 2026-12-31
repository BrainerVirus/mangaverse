// @vitest-environment node
// Node (not jsdom) so `import.meta.url` is a file URL: the check pins the scroll-edge
// cast-shadow recipe in the stylesheet itself, next to the tokens it consumes.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8');

function token(selector: string, name: string): string | undefined {
  const block = css.slice(css.indexOf(selector));
  return new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim();
}

describe('scroll fade overlay (Option A Cast Shadow)', () => {
  it('paints both edges as neutral black shadows in light and dark, never the page background', () => {
    expect(token(':root,\n.light {', '--scroll-fade-top-color')).toBe('rgb(0 0 0 / 0.2)');
    expect(token(':root,\n.light {', '--scroll-fade-bottom-color')).toBe('rgb(0 0 0 / 0.2)');
    expect(token('.dark {', '--scroll-fade-top-color')).toBe('rgb(0 0 0 / 0.4)');
    expect(token('.dark {', '--scroll-fade-bottom-color')).toBe('rgb(0 0 0 / 0.4)');
    // No background-coloured fade survives in the overlay utility.
    const overlay = css.slice(css.indexOf('@utility scroll-fade-overlay-y'));
    const block = overlay.slice(0, overlay.indexOf('@utility expandable-box'));
    expect(block).not.toContain('--scroll-fade-color');
    expect(block).not.toContain('var(--background)');
    expect(block).toContain('var(--scroll-fade-top-color)');
    expect(block).toContain('var(--scroll-fade-bottom-color)');
  });

  it('keeps the 24px fade scroll-linked, symmetric and eased with no bar reservation', () => {
    const overlay = css.slice(css.indexOf('@utility scroll-fade-overlay-y'));
    const block = overlay.slice(0, overlay.indexOf('@utility expandable-box'));
    expect(block).toContain('--fade: 1.5rem;');
    expect(block).not.toContain('--bar');
    expect(block).not.toContain('safe-area-inset-bottom');
    expect(block).toContain('height: var(--fade);');
    expect(block).toContain('margin-bottom: calc(var(--fade) * -1);');
    expect(block).toContain('margin-top: calc(var(--fade) * -1);');
    expect(block).not.toContain('height: calc(var(--fade) + var(--bar));');
    expect(block).toContain('animation-range: calc(100% - var(--fade)) 100%;');
    expect(block).toContain('animation-range: 0 var(--fade);');
    expect(block).toContain('&:has([data-no-bottom-fade])::after');
    expect(block).toContain('&:has([data-no-top-fade])::before');
    expect(block).toContain('&:has(> [data-app-notices] > :not([data-notice-bottom]))::before');
    expect(block).toContain('display: none;');
    // The 4-stop eased falloff: full stop, 64% at 25%, 24% at 58%, transparent at 100%.
    expect(block).toContain(
      'color-mix(in srgb, var(--scroll-fade-bottom-color) 64%, transparent) 25%',
    );
    expect(block).toContain(
      'color-mix(in srgb, var(--scroll-fade-bottom-color) 24%, transparent) 58%',
    );
    expect(block).toContain(
      'color-mix(in srgb, var(--scroll-fade-top-color) 64%, transparent) 25%',
    );
    expect(block).toContain(
      'color-mix(in srgb, var(--scroll-fade-top-color) 24%, transparent) 58%',
    );
    expect(block).not.toContain('42%');
  });

  it('draws token colour via custom utilities rather than raw colours in the components', () => {
    expect(css).toContain('@utility theme-option-selected');
    expect(css).toContain('@utility selection-tint');
    expect(css).toContain('@utility option-seal');
    expect(css).toContain('@utility appearance-radio');
  });
});
