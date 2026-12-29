// @vitest-environment node
// Node (not jsdom) so `import.meta.url` is a file URL and the stylesheet can be read directly.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8');

/** The utility's body, up to the first closing brace at its own nesting level. */
function utilityBody(name: string): string {
  const start = css.indexOf(`@utility ${name} {`);
  expect(start, `missing utility: ${name}`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('\n}\n', start));
}

describe('slider track styles', () => {
  const body = utilityBody('slider-track');

  it('paints a visible track without relying on engine-specific range pseudo-elements', () => {
    expect(body).not.toMatch(/::-(webkit|moz)/);
    expect(body).toContain('height: 0.375rem');
  });

  it('uses the ring and secondary tokens for the track boundary and trough', () => {
    expect(body).toContain('inset 0 0 0 1px var(--ring)');
    expect(body).toContain('var(--secondary)');
  });

  it('allows vertical page scrolling over horizontal slider controls on touch devices', () => {
    expect(css).toMatch(
      /\[data-slot="slider-control"\]\[data-orientation="horizontal"\]\s*\{\s*touch-action:\s*pan-y\s*!important;/,
    );
  });
});
