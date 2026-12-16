// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../../', import.meta.url));
const READER_IMPORT = /import\s*\{([^}]*)\}\s*from\s*'@app\/reader(?:\/(?:react|ui))?'/g;
const READER_NAMESPACE_IMPORT = /import\s+\*\s+as\s+\w+\s+from\s*'@app\/reader(?:\/(?:react|ui))?'/;

/**
 * The reader package keeps English defaults for its own tests and for hosts
 * without a catalog. The named exports that render or format user-visible copy
 * must only enter the web app through the localized wrapper, which supplies
 * the catalog `labels`. Type-only imports are erased and do not count.
 */
const READER_COPY_EXPORTS = new Set([
  'ReaderScreen',
  'ReaderChrome',
  'ReaderProgressRail',
  'ReaderBackPill',
  'CachedPageImage',
  'readingLabel',
  'chapterNumberLabel',
  'compactReadingLabel',
]);

/** The one production web file allowed to import the raw reader screen. */
const ALLOWED = new Set(['features/reader/components/LocalizedReaderScreen.tsx']);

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

function bareReaderImports(path: string, text: string): string[] {
  if (ALLOWED.has(path)) return [];
  return [
    ...new Set(
      [...text.matchAll(READER_IMPORT)]
        .flatMap((match) => valueNames(match[1] ?? ''))
        .filter((name) => READER_COPY_EXPORTS.has(name)),
    ),
  ].map((name) => `${path}: ${name}`);
}

it('renders reader package copy only through the localized wrapper', () => {
  const offenders = sources(APP).flatMap((absolute) => {
    const path = relative(APP, absolute);
    const text = readFileSync(absolute, 'utf8');
    return [
      ...bareReaderImports(path, text),
      ...(READER_NAMESPACE_IMPORT.test(text) ? [`${path}: namespace import`] : []),
    ];
  });
  expect(offenders).toEqual([]);
});

it('Given bare, aliased or multi-line imports, Then the guard reports them', () => {
  const text = [
    "import { ReaderScreen } from '@app/reader/react';",
    "import {\n  type ReaderScreenProps,\n  ReaderChrome as Chrome,\n  CachedPageImage,\n} from '@app/reader/ui';",
    "import { type CachedPageImageLabels } from '@app/reader';",
    "import * as reader from '@app/reader/react';",
  ].join('\n');
  expect(bareReaderImports('features/example/Example.tsx', text)).toEqual([
    'features/example/Example.tsx: ReaderScreen',
    'features/example/Example.tsx: ReaderChrome',
    'features/example/Example.tsx: CachedPageImage',
  ]);
  expect(bareReaderImports('features/reader/components/LocalizedReaderScreen.tsx', text)).toEqual(
    [],
  );
  expect(READER_NAMESPACE_IMPORT.test(text)).toBe(true);
});

const READER_SOURCE = fileURLToPath(
  new URL('../../../../../../packages/reader/src', import.meta.url),
);

function componentSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : componentSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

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
  for (const tag of openingTags(text, 'SheetContent')) {
    if (!/\bcloseLabel=/.test(tag)) offenders.push(`${path}: SheetContent without closeLabel`);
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

it('threads localized chrome labels into every reader design-system dialog and gate', () => {
  const offenders = componentSources(READER_SOURCE).flatMap((absolute) =>
    chromeOffenders(relative(READER_SOURCE, absolute), readFileSync(absolute, 'utf8')),
  );
  expect(offenders).toEqual([]);
});

it('Given a reader component omitting chrome labels, Then the chrome guard reports it', () => {
  const text = [
    '<DialogContent tone="reader" size="md">',
    '<SheetContent side="right">',
    '<ErrorState title="x" message="y" />',
    '<EmptyState type="no-chapters" />',
  ].join('\n');
  expect(chromeOffenders('Example.tsx', text)).toEqual([
    'Example.tsx: DialogContent without closeLabel',
    'Example.tsx: SheetContent without closeLabel',
    'Example.tsx: ErrorState without labels.retry',
    'Example.tsx: EmptyState without title/description',
  ]);
});
