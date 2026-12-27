import { brotliCompressSync } from 'node:zlib';
import type { Plugin } from 'vite';

/**
 * What every first visit downloads before the app starts, in brotli bytes (#777). It was 604 kB
 * before the split and 405 kB after it; the difference to the limit is room for ordinary work.
 */
const ENTRY_BUDGET_BYTES = 420_000;

export interface EntryChunk {
  readonly type: 'chunk';
  readonly fileName: string;
  readonly isEntry: boolean;
  readonly imports: readonly string[];
  readonly code: string;
}

type Bundle = Readonly<Record<string, EntryChunk | { readonly type: 'asset' }>>;

function entryChunkNames(bundle: Bundle): string[] {
  return Object.values(bundle).flatMap((file) =>
    file.type === 'chunk' && file.isEntry ? [file.fileName] : [],
  );
}

/**
 * Brotli size of the entry with every chunk it imports statically. Counting the imports keeps the
 * limit honest: cutting the entry into files that all still load at once does not lower it.
 * Fails closed when no entry chunks match so a renamed output or layout change cannot silently
 * bypass the budget.
 */
export function entryBrotliBytes(bundle: Bundle): number {
  const pending = entryChunkNames(bundle);
  if (pending.length === 0) {
    throw new Error(
      'Entry budget check matched 0 entry chunks in the client bundle; cannot verify the first-visit budget.',
    );
  }
  const seen = new Set<string>();
  let bytes = 0;
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    const file = bundle[name];
    if (seen.has(name) || file?.type !== 'chunk') continue;
    seen.add(name);
    bytes += brotliCompressSync(file.code).length;
    pending.push(...file.imports);
  }
  return bytes;
}

/** Fails the web client build when its first download outgrows the budget or matches no entry. */
export function entryBudget(limitBytes = ENTRY_BUDGET_BYTES): Plugin {
  return {
    name: 'entry-budget',
    applyToEnvironment: (environment) => environment.name === 'client',
    writeBundle(_options, bundle) {
      if (entryChunkNames(bundle).length === 0) {
        this.error(
          'Entry budget check matched 0 entry chunks in the client bundle; cannot verify the first-visit budget.',
        );
        return;
      }
      const bytes = entryBrotliBytes(bundle);
      if (bytes <= limitBytes) return;
      this.error(
        `The first download is ${bytes} brotli bytes; the limit is ${limitBytes}. Load what the shell does not need at start with a page or a dynamic import.`,
      );
    },
  };
}
