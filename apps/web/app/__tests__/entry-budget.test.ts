// @vitest-environment node
import { brotliCompressSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { entryBrotliBytes, entryBudget, type EntryChunk } from '../../entry-budget.js';

function chunk(fileName: string, imports: readonly string[] = [], isEntry = false): EntryChunk {
  return { type: 'chunk', fileName, isEntry, imports, code: `export const name = '${fileName}';` };
}

const size = (file: EntryChunk) => brotliCompressSync(file.code).length;

async function runWriteBundle(
  limitBytes: number | undefined,
  bundle: Record<string, EntryChunk | { readonly type: 'asset' }>,
) {
  const plugin = entryBudget(limitBytes);
  const error = vi.fn<(message: string) => never>();
  const writeBundle = plugin.writeBundle;
  const handler = typeof writeBundle === 'function' ? writeBundle : writeBundle?.handler;
  await handler?.call({ error } as never, {} as never, bundle as never);
  return error;
}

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

it('Given a bundle with 0 entry chunks, Then entryBrotliBytes and entryBudget fail closed', async () => {
  const emptyBundle = {
    'lazy.js': chunk('lazy.js'),
    'style.css': { type: 'asset' as const },
  };
  expect(() => entryBrotliBytes(emptyBundle)).toThrow(/0 entry chunks/);

  const error = await runWriteBundle(420_000, emptyBundle);
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0]?.[0]).toMatch(/0 entry chunks/);
});

it('Given an entry over or within the limit, Then entryBudget reports only over-budget bundles', async () => {
  const entry = chunk('index.js', [], true);
  const bytes = size(entry);

  expect(await runWriteBundle(bytes, { 'index.js': entry })).not.toHaveBeenCalled();

  const error = await runWriteBundle(bytes - 1, { 'index.js': entry });
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0]?.[0]).toContain(`${bytes} brotli bytes`);
});
