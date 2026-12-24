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
  'UpdateReviewList',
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

const EXTENSIONS_COMPONENTS = fileURLToPath(
  new URL('../../../../../../packages/extensions/src/components', import.meta.url),
);

function componentSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : componentSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Every opening JSX tag of `name`, matching braces so arrow props do not end it early. */
function openingTags(text: string, name: string): string[] {
  const tags: string[] = [];
  const start = new RegExp(`<${name}\\b`, 'g');
  let match: RegExpExecArray | null;
  while ((match = start.exec(text)) !== null) {
    let index = start.lastIndex;
    let depth = 0;
    let quote: string | null = null;
    for (; index < text.length; index += 1) {
      const char = text[index];
      if (quote !== null) {
        if (char === '\\') index += 1;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === "'" || char === '"' || char === '`') quote = char;
      else if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) {
        index += 1;
        break;
      }
    }
    tags.push(text.slice(match.index, index));
  }
  return tags;
}

function chromeOffenders(path: string, text: string): string[] {
  const offenders: string[] = [];
  for (const tag of openingTags(text, 'DialogContent')) {
    if (!/\bcloseLabel=/.test(tag)) offenders.push(`${path}: DialogContent without closeLabel`);
  }
  for (const tag of openingTags(text, 'Select')) {
    if (!/\blabels=/.test(tag)) offenders.push(`${path}: Select without labels`);
  }
  for (const tag of openingTags(text, 'ErrorState')) {
    if (!/labels=\{\{\s*retry:/.test(tag)) {
      offenders.push(`${path}: ErrorState without labels.retry`);
    }
  }
  for (const tag of openingTags(text, 'EmptyState')) {
    if (!/\btitle=/.test(tag) || !/\bdescription=/.test(tag)) {
      offenders.push(`${path}: EmptyState without title/description`);
    }
  }
  return offenders;
}

it('threads localized chrome labels into every package design-system state and dialog', () => {
  const offenders = componentSources(EXTENSIONS_COMPONENTS).flatMap((absolute) =>
    chromeOffenders(relative(EXTENSIONS_COMPONENTS, absolute), readFileSync(absolute, 'utf8')),
  );
  expect(offenders).toEqual([]);
});

it('Given a package component omitting chrome labels, Then the chrome guard reports it', () => {
  const text = [
    '<DialogContent size="sm">',
    '<ErrorState title="x" message="y" />',
    '<EmptyState type="no-provider" />',
    '<Select value={value} />',
  ].join('\n');
  expect(chromeOffenders('Example.tsx', text)).toEqual([
    'Example.tsx: DialogContent without closeLabel',
    'Example.tsx: Select without labels',
    'Example.tsx: ErrorState without labels.retry',
    'Example.tsx: EmptyState without title/description',
  ]);
});
