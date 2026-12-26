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

/**
 * Brotli size of the entry with every chunk it imports statically. Counting the imports keeps the
 * limit honest: cutting the entry into files that all still load at once does not lower it.
 */
export function entryBrotliBytes(bundle: Bundle): number {
  const pending = Object.values(bundle).flatMap((file) =>
    file.type === 'chunk' && file.isEntry ? [file.fileName] : [],
  );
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

/** Fails the web client build when its first download outgrows the budget. */
export function entryBudget(): Plugin {
  return {
    name: 'entry-budget',
    applyToEnvironment: (environment) => environment.name === 'client',
    writeBundle(_options, bundle) {
      const bytes = entryBrotliBytes(bundle);
      if (bytes <= ENTRY_BUDGET_BYTES) return;
      this.error(
        `The first download is ${bytes} brotli bytes; the limit is ${ENTRY_BUDGET_BYTES}. Load what the shell does not need at start with a page or a dynamic import.`,
      );
    },
  };
}
