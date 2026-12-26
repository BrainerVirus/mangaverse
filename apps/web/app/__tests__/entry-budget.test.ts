// @vitest-environment node
import { brotliCompressSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { entryBrotliBytes, type EntryChunk } from '../../entry-budget.js';

function chunk(fileName: string, imports: readonly string[] = [], isEntry = false): EntryChunk {
  return { type: 'chunk', fileName, isEntry, imports, code: `export const name = '${fileName}';` };
}

const size = (file: EntryChunk) => brotliCompressSync(file.code).length;

it('Given an entry that shares chunks, Then each static import counts once and lazy chunks do not', () => {
  const entry = chunk('index.js', ['a.js', 'b.js'], true);
  const a = chunk('a.js', ['b.js']);
  const b = chunk('b.js', ['index.js']);
  const page = chunk('page.js', ['a.js']);
  const files = [entry, a, b, page];
  expect(
    entryBrotliBytes({
      ...Object.fromEntries(files.map((file) => [file.fileName, file])),
      'style.css': { type: 'asset' },
    }),
  ).toBe(size(entry) + size(a) + size(b));
});
