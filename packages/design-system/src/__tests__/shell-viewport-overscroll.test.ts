// @vitest-environment node
// Node (not jsdom) so `import.meta.url` is a file URL: the check pins the CSS
// viewport and overscroll lock rules in `globals.css` (#947).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8');

function blockAfter(marker: string): string {
  const start = css.indexOf(marker);
  if (start === -1) throw new Error(`Missing CSS selector block: ${marker}`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated CSS block for: ${marker}`);
}

describe('shell viewport and overscroll lock (#947)', () => {
  it('disables root elastic overscroll on html and body without blocking public document scroll', () => {
    const htmlBlock = blockAfter('  html {\n    -webkit-text-size-adjust');
    const bodyBlock = blockAfter('  body {\n    margin: 0;');

    expect(htmlBlock).toContain('overscroll-behavior: none;');
    expect(bodyBlock).toContain('overscroll-behavior: none;');
    // Landing, Invite, and root error pages scroll the document directly, so
    // `overflow: hidden` must only activate when a shell or reader is mounted.
    expect(htmlBlock).not.toContain('overflow: hidden;');
    expect(bodyBlock).not.toContain('overflow: hidden;');
  });

  it('locks html and body to 100dvh with overflow hidden while an app, onboarding, or reader shell is mounted', () => {
    const rootLock = blockAfter(
      '  html:has([data-app-shell], [data-onboarding-shell], [data-reader-shell]),\n  body:has([data-app-shell], [data-onboarding-shell], [data-reader-shell]) {',
    );

    expect(rootLock).toContain('height: 100%;');
    expect(rootLock).toContain('height: 100dvh;');
    expect(rootLock).toContain('overflow: hidden;');
    expect(rootLock).toContain('overscroll-behavior: none;');
  });

  it('pins app and onboarding shells to a fixed 100dvh box with overscroll locked and safe-area offsets intact', () => {
    const shellBlock = blockAfter('  [data-app-shell],\n  [data-onboarding-shell] {');

    expect(shellBlock).toContain('position: fixed;');
    expect(shellBlock).toContain('inset: 0;');
    expect(shellBlock).toContain('height: 100vh;');
    expect(shellBlock).toContain('height: 100dvh;');
    expect(shellBlock).toContain('overflow: hidden;');
    expect(shellBlock).toContain('overscroll-behavior: none;');
    expect(shellBlock).toContain(
      'padding-block-start: calc(env(safe-area-inset-top) + var(--title-bar-height));',
    );
    expect(shellBlock).toContain(
      'padding-inline: env(safe-area-inset-left) env(safe-area-inset-right);',
    );
  });

  it('keeps the mobile bottom navbar flush to the viewport edge with overscroll and touch-pan disabled', () => {
    const navBlock = blockAfter('[data-mobile-bottom-nav] {');

    expect(navBlock).toContain('border-radius: 0;');
    expect(navBlock).toContain('border-top: 1px solid var(--glass-edge);');
    expect(navBlock).toContain('overscroll-behavior: none;');
    expect(navBlock).toContain('touch-action: none;');
  });

  it('preserves mobile bottom safe-area utilities and nav content clearance', () => {
    const safeBottom = blockAfter('@utility safe-area-bottom {');
    const navOffset = blockAfter('    [data-app-nav-offset] {');

    expect(safeBottom).toContain('padding-bottom: env(safe-area-inset-bottom);');
    expect(navOffset).toContain('padding-bottom: calc(3.5rem + env(safe-area-inset-bottom));');
    expect(navOffset).toContain(
      'scroll-padding-bottom: calc(3.5rem + env(safe-area-inset-bottom));',
    );
  });
});
