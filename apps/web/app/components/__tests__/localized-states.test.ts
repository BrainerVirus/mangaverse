// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const BARE_IMPORT = /import\s*\{([^}]*)\}\s*from\s*'@app\/design-system'/g;
const NAMESPACE_IMPORT = /import\s*\*\s*as\s+\w+\s+from\s*'@app\/design-system'/;

/**
 * Each design-system component with built-in English copy, and the web file
 * that renders it with catalog copy. `ComboboxChips` has no wrapper yet: a web
 * surface that needs it adds one (its remove and trigger labels) first.
 */
const WRAPPED: Readonly<Record<string, string | null>> = {
  ErrorState: 'components/LocalizedStates.tsx',
  EmptyState: 'components/LocalizedStates.tsx',
  DialogContent: 'components/LocalizedChrome.tsx',
  SheetContent: 'components/LocalizedChrome.tsx',
  Combobox: 'components/LocalizedChrome.tsx',
  ComboboxInput: 'components/LocalizedChrome.tsx',
  ComboboxContent: 'components/LocalizedChrome.tsx',
  ComboboxChips: 'components/LocalizedChrome.tsx',
  Command: 'components/LocalizedChrome.tsx',
  Select: 'components/LocalizedChrome.tsx',
  SaveStatus: 'components/LocalizedChrome.tsx',
  RailControls: 'components/LocalizedChrome.tsx',
  ExpandableText: 'components/LocalizedChrome.tsx',
  FileInput: 'components/LocalizedChrome.tsx',
  TokenInput: 'components/LocalizedChrome.tsx',
  TabsList: 'components/LocalizedChrome.tsx',
};

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** `type Foo` entries are erased at build time, so only value imports count. */
function valueNames(specifiers: string): string[] {
  return specifiers
    .split(',')
    .map((specifier) => specifier.trim())
    .filter((specifier) => specifier !== '' && !specifier.startsWith('type '))
    .map((specifier) => specifier.split(/\s+as\s+/)[0]?.trim() ?? '');
}

function bareImports(path: string, text: string): string[] {
  return [...text.matchAll(BARE_IMPORT)]
    .flatMap((match) => valueNames(match[1] ?? ''))
    .filter((name) => name in WRAPPED && WRAPPED[name] !== path)
    .map((name) => `${path}: ${name}`);
}

/**
 * The design system keeps English defaults (close buttons, Retry, Show more,
 * the file picker and so on) for stories and catalog-less packages. A web
 * surface must render the localized wrappers, or that copy would stay English.
 */
it('renders design-system components with built-in copy only through the localized wrappers', () => {
  const offenders = sources(APP).flatMap((absolute) => {
    const path = relative(APP, absolute);
    const text = readFileSync(absolute, 'utf8');
    return [
      ...bareImports(path, text),
      ...(NAMESPACE_IMPORT.test(text) ? [`${path}: namespace import`] : []),
    ];
  });
  expect(offenders).toEqual([]);
});

it('Given a bare import of a wrapped component, Then the guard reports it', () => {
  const text = [
    "import { Button, DialogContent, type DialogSize } from '@app/design-system';",
    "import {\n  SheetContent as Sheet,\n  TabsList,\n} from '@app/design-system';",
    "import { Combobox, Command, SaveStatus, Select } from '@app/design-system';",
    "import { type ExpandableTextProps } from '@app/design-system';",
  ].join('\n');
  expect(bareImports('features/example/Example.tsx', text)).toEqual([
    'features/example/Example.tsx: DialogContent',
    'features/example/Example.tsx: SheetContent',
    'features/example/Example.tsx: TabsList',
    'features/example/Example.tsx: Combobox',
    'features/example/Example.tsx: Command',
    'features/example/Example.tsx: SaveStatus',
    'features/example/Example.tsx: Select',
  ]);
  expect(bareImports('components/LocalizedChrome.tsx', text)).toEqual([]);
});
