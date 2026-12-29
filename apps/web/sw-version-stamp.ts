import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const BUILD_STAMP_PREFIX = '/* mangaverse-build: ';
const BUILD_STAMP_LINE_RE = /^\/\* mangaverse-build: [^\r\n]* \*\/\r?\n/;

/** Formats the single-line comment prepended to the built `/sw.js` output. */
export function formatServiceWorkerBuildStamp(version: string): string {
  const trimmed = version.trim();
  if (trimmed.length === 0 || /[\r\n]|\*\//.test(trimmed)) {
    throw new Error(`Invalid service worker build version: ${JSON.stringify(version)}`);
  }
  return `${BUILD_STAMP_PREFIX}${trimmed} */\n`;
}

/**
 * Prepends (or replaces) the `/* mangaverse-build: <version> *\/` header on a service worker
 * script so every release with a new version changes `/sw.js` bytes and triggers browser
 * `updatefound` checks without mutating the tracked `public/sw.js` source.
 */
export function stampServiceWorkerSource(source: string, version: string): string {
  const stamp = formatServiceWorkerBuildStamp(version);
  const body = source.replace(BUILD_STAMP_LINE_RE, '');
  return `${stamp}${body}`;
}

/**
 * Stamps a built `sw.js` file in place and refreshes any sibling `.gz` / `.br` precompressed
 * assets if they already exist so every representation carries the stamp.
 */
export function stampServiceWorkerFile(filePath: string, version: string): boolean {
  if (!existsSync(filePath)) return false;
  const source = readFileSync(filePath, 'utf8');
  const stamped = stampServiceWorkerSource(source, version);
  writeFileSync(filePath, stamped, 'utf8');
  const gzPath = `${filePath}.gz`;
  if (existsSync(gzPath)) {
    writeFileSync(gzPath, gzipSync(stamped));
  }
  const brPath = `${filePath}.br`;
  if (existsSync(brPath)) {
    writeFileSync(brPath, brotliCompressSync(stamped));
  }
  return true;
}

/**
 * Nitro `vite:compile:before` hook that stamps the copied `sw.js` inside Nitro's output
 * public directory BEFORE Nitro compresses public assets and builds its server asset manifest
 * (`size` / `etag` in `.output/server/index.mjs`), so `Content-Length` matches the stamped bytes.
 */
export function createNitroServiceWorkerStampHook(
  version: string,
): (nitro: { readonly options: { readonly output: { readonly publicDir: string } } }) => void {
  formatServiceWorkerBuildStamp(version);
  return (nitro) => {
    const swPath = resolve(nitro.options.output.publicDir, 'sw.js');
    if (!stampServiceWorkerFile(swPath, version)) {
      throw new Error(
        `Expected built service worker at ${swPath} so the build version stamp could be written.`,
      );
    }
  };
}
