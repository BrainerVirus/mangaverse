import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const testDir = dirname(fileURLToPath(import.meta.url));

describe('root route styles', () => {
  it('imports design-system globals.css', () => {
    const rootRoutePath = join(testDir, '../routes/__root.tsx');
    const source = readFileSync(rootRoutePath, 'utf8');

    expect(source).toContain('@app/design-system/styles/globals.css');
  });

  it('opts out of browser auto-translation so translated DOM rewrites cannot crash React', () => {
    const rootRoutePath = join(testDir, '../routes/__root.tsx');
    const source = readFileSync(rootRoutePath, 'utf8');

    expect(source).toContain("{ name: 'google', content: 'notranslate' }");
    expect(source).toContain('translate="no"');
  });

  it('sources monorepo templates from design-system globals.css', () => {
    const workspaceRoot = join(testDir, '../../../..');
    const globalsPath = join(workspaceRoot, 'packages/design-system/src/styles/globals.css');
    const source = readFileSync(globalsPath, 'utf8');

    expect(source).toContain('@source');
    expect(source).toContain('apps/web/app');
    expect(source).toContain('packages/*/src');
  });

  it('keeps accessibility pinch-to-zoom enabled in the viewport meta tag', () => {
    const rootRoutePath = join(testDir, '../routes/__root.tsx');
    const source = readFileSync(rootRoutePath, 'utf8');

    expect(source).toContain(
      "{ name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' }",
    );
    expect(source).not.toMatch(/maximum-scale/i);
    expect(source).not.toMatch(/user-scalable\s*=\s*no/i);
  });

  it('floors unwrapped native editable controls to 1rem on mobile and coarse pointers to prevent iOS Safari auto-zoom', () => {
    const workspaceRoot = join(testDir, '../../../..');
    const globalsPath = join(workspaceRoot, 'packages/design-system/src/styles/globals.css');
    const source = readFileSync(globalsPath, 'utf8');

    expect(source).toMatch(
      /@media\s*\(pointer:\s*coarse\),\s*\(width\s*<\s*48rem\)\s*\{[\s\S]*?select,[\s\S]*?textarea,[\s\S]*?input:not\([\s\S]*?\[contenteditable\]:not\(\[contenteditable="false"\]\)[\s\S]*?font-size:\s*1rem;/,
    );
  });
});
