// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../../', import.meta.url));
const EXTENSIONS_IMPORT = /import\s*\{([^}]*)\}\s*from\s*'@app\/extensions'/g;
const EXTENSIONS_NAMESPACE_IMPORT = /import\s+\*\s+as\s+\w+\s+from\s*'@app\/extensions'/;

/**
 * The extensions package keeps English defaults for its own tests and for
 * hosts without a catalog. The named components that render user-visible copy
 * must only enter the web app through the localized wrappers, which supply the
 * catalog `labels`. Type-only imports are erased and do not count.
 */
const EXTENSIONS_COPY_EXPORTS = new Set([
  'ExtensionsPage',
  'ProviderDetailPage',
  'ProviderSettingsForm',
  'RegistryImportDialog',
  'InstallProviderDialog',
  'RecipeInstallDialog',
  'ManualPublisherKeyDialog',
  'ContentFlagsGrid',
  'KeyTrustPrompt',
  'ProviderTrustBadge',
  'ProviderTrustNotice',
]);

/** The one production web file allowed to import the raw extensions surfaces. */
const ALLOWED = new Set(['features/extensions/components/LocalizedExtensions.tsx']);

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

function bareExtensionsImports(path: string, text: string): string[] {
  if (ALLOWED.has(path)) return [];
  return [
    ...new Set(
      [...text.matchAll(EXTENSIONS_IMPORT)]
        .flatMap((match) => valueNames(match[1] ?? ''))
        .filter((name) => EXTENSIONS_COPY_EXPORTS.has(name)),
    ),
  ].map((name) => `${path}: ${name}`);
}

it('renders extensions package copy only through the localized wrappers', () => {
  const offenders = sources(APP).flatMap((absolute) => {
    const path = relative(APP, absolute);
    const text = readFileSync(absolute, 'utf8');
    return [
      ...bareExtensionsImports(path, text),
      ...(EXTENSIONS_NAMESPACE_IMPORT.test(text) ? [`${path}: namespace import`] : []),
    ];
  });
  expect(offenders).toEqual([]);
});

it('Given bare, aliased or multi-line imports, Then the guard reports them', () => {
  const text = [
    "import { ExtensionsPage } from '@app/extensions';",
    "import {\n  type ProviderDetailPageProps,\n  ProviderDetailPage as Detail,\n  InstallProviderDialog,\n} from '@app/extensions';",
    "import { type ProviderSettingsFormLabels } from '@app/extensions';",
    "import * as extensions from '@app/extensions';",
  ].join('\n');
  expect(bareExtensionsImports('features/example/Example.tsx', text)).toEqual([
    'features/example/Example.tsx: ExtensionsPage',
    'features/example/Example.tsx: ProviderDetailPage',
    'features/example/Example.tsx: InstallProviderDialog',
  ]);
  expect(
    bareExtensionsImports('features/extensions/components/LocalizedExtensions.tsx', text),
  ).toEqual([]);
  expect(EXTENSIONS_NAMESPACE_IMPORT.test(text)).toBe(true);
});
