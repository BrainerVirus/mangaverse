// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, expect, it } from 'vitest';
import {
  formatServiceWorkerBuildStamp,
  stampServiceWorkerFile,
  stampServiceWorkerSource,
  stampServiceWorkerVersion,
} from '../../sw-version-stamp.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sw-version-stamp-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const SAMPLE_SW = [
  '/* MangaVerse offline shell */',
  'const SHELL_CACHE = "mangaverse-shell-v1";',
  'self.addEventListener("fetch", () => {});',
  '',
].join('\n');

it('Given an unstamped sw.js source, When stamped with a version, Then it prepends the build comment and preserves the rest intact', () => {
  const stamped = stampServiceWorkerSource(SAMPLE_SW, '0.2.3-web.20261229.18');
  expect(stamped).toBe(`/* mangaverse-build: 0.2.3-web.20261229.18 */\n${SAMPLE_SW}`);
});

it('Given an already-stamped sw.js source, When stamped again, Then it is idempotent for the same version and changes bytes for a new version', () => {
  const first = stampServiceWorkerSource(SAMPLE_SW, '0.2.3-web.20261229.18');
  const repeated = stampServiceWorkerSource(first, '0.2.3-web.20261229.18');
  expect(repeated).toBe(first);

  const next = stampServiceWorkerSource(first, '0.2.3-web.20261229.19');
  expect(next).not.toBe(first);
  expect(next).toBe(`/* mangaverse-build: 0.2.3-web.20261229.19 */\n${SAMPLE_SW}`);
});

it('Given invalid version strings, Then formatting the build stamp fails loudly', () => {
  expect(() => formatServiceWorkerBuildStamp('')).toThrow(/Invalid service worker build version/);
  expect(() => formatServiceWorkerBuildStamp('   ')).toThrow(
    /Invalid service worker build version/,
  );
  expect(() => formatServiceWorkerBuildStamp('0.2.3\nmalicious')).toThrow(
    /Invalid service worker build version/,
  );
  expect(() => formatServiceWorkerBuildStamp('0.2.3 */ alert(1)')).toThrow(
    /Invalid service worker build version/,
  );
});

it('Given a built sw.js file and precompressed copies, When stamped, Then all copies match and a missing file returns false', () => {
  const root = makeTempDir();
  const swPath = join(root, 'sw.js');
  expect(stampServiceWorkerFile(swPath, '0.2.3')).toBe(false);

  writeFileSync(swPath, SAMPLE_SW, 'utf8');
  writeFileSync(`${swPath}.gz`, 'stale-gz');
  writeFileSync(`${swPath}.br`, 'stale-br');

  expect(stampServiceWorkerFile(swPath, '0.2.3-web.20261229.18')).toBe(true);
  const expected = `/* mangaverse-build: 0.2.3-web.20261229.18 */\n${SAMPLE_SW}`;
  expect(readFileSync(swPath, 'utf8')).toBe(expected);
  expect(gunzipSync(readFileSync(`${swPath}.gz`)).toString('utf8')).toBe(expected);
  expect(brotliDecompressSync(readFileSync(`${swPath}.br`)).toString('utf8')).toBe(expected);
});

it('Given the Vite plugin, When buildApp runs, Then it stamps only the built output and fails closed if sw.js is missing', async () => {
  const root = makeTempDir();
  const publicSource = join(root, 'public');
  const outPublic = join(root, 'dist', 'static-shell', 'public');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(publicSource, { recursive: true });
  mkdirSync(outPublic, { recursive: true });
  writeFileSync(join(publicSource, 'sw.js'), SAMPLE_SW, 'utf8');
  writeFileSync(join(outPublic, 'sw.js'), SAMPLE_SW, 'utf8');

  const plugin = stampServiceWorkerVersion('0.2.3-web.20261229.18', 'dist/static-shell/public');
  const configResolved = plugin.configResolved;
  const resolveHandler =
    typeof configResolved === 'function' ? configResolved : configResolved?.handler;
  await resolveHandler?.call({} as never, { root } as never);

  const buildApp = plugin.buildApp;
  const buildHandler = typeof buildApp === 'function' ? buildApp : buildApp?.handler;
  await buildHandler?.call({} as never, {} as never);

  expect(readFileSync(join(outPublic, 'sw.js'), 'utf8')).toBe(
    `/* mangaverse-build: 0.2.3-web.20261229.18 */\n${SAMPLE_SW}`,
  );
  // Source public/sw.js is untouched.
  expect(readFileSync(join(publicSource, 'sw.js'), 'utf8')).toBe(SAMPLE_SW);

  // Missing sw.js fails closed.
  rmSync(join(outPublic, 'sw.js'));
  await expect(buildHandler?.call({} as never, {} as never)).rejects.toThrow(
    /Expected built service worker/,
  );
});
