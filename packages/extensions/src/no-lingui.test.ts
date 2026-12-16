/// <reference types="node" />
// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

it('keeps Lingui out of the extensions package; the host supplies localized labels', () => {
  const imports = sources(join(ROOT, 'src')).flatMap((path) => {
    const text = readFileSync(path, 'utf8');
    return /from\s+['"](?:@lingui\/[^'"]+|lingui[^'"]*)['"]/.test(text) ? [path] : [];
  });
  expect(imports).toEqual([]);
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const deps = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ];
  expect(deps.filter((name) => name === 'lingui' || name.startsWith('@lingui/'))).toEqual([]);
});
