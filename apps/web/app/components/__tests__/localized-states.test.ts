// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const WRAPPER = 'components/LocalizedStates.tsx';
const BARE_IMPORT = /import\s*\{([^}]*)\}\s*from\s*'@app\/design-system'/g;

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/**
 * The design system's ErrorState and EmptyState keep English defaults for
 * stories and catalog-less packages. A web surface must render the localized
 * wrappers, or its Retry, Go Back and empty-state copy would stay English.
 */
it('renders ErrorState and EmptyState only through the localized wrappers', () => {
  const offenders = sources(APP)
    .map((path) => relative(APP, path))
    .filter((path) => path !== WRAPPER)
    .filter((path) =>
      [...readFileSync(join(APP, path), 'utf8').matchAll(BARE_IMPORT)].some((match) =>
        /\b(ErrorState|EmptyState)\b/.test(match[1] ?? ''),
      ),
    );
  expect(offenders).toEqual([]);
});
