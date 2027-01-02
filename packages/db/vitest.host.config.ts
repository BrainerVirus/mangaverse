// Runs the repository suite over the data host (ADR 0001): test files keep their source, but
// their repository imports resolve to the routed procedures and their harness to the host
// harness, so every repository call crosses a MessageChannel into node:sqlite.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vitest/config';

const src = fileURLToPath(new URL('./src/', import.meta.url));
const routedFile = resolve(src, 'routed.gen.ts');
const sqlJsHarness = resolve(src, 'testing/sqljs-harness.ts');
const hostHarness = resolve(src, 'testing/host-harness.ts');
const ROUTED = '\0routed:';

const procedureModules = new Set(
  [
    ...readFileSync(resolve(src, 'procedure-sources.ts'), 'utf8').matchAll(/from '(\.[^']+)\.js'/g),
  ].map((match) => resolve(src, `${match[1]}.ts`)),
);

function dbFirstNames(file: string): string[] {
  return [
    ...readFileSync(file, 'utf8').matchAll(
      /^export (?:async )?function (\w+)(?:<[^(]*>)?\(\s*db\b/gm,
    ),
  ].map((match) => match[1] as string);
}

const routeOverHost: Plugin = {
  name: 'route-repositories-over-host',
  enforce: 'pre',
  resolveId(source, importer) {
    if (importer === undefined || !/\.test\.ts$/.test(importer) || !source.startsWith('.')) {
      return null;
    }
    const target = resolve(dirname(importer), source.replace(/\.js$/, '.ts'));
    if (target === sqlJsHarness) return hostHarness;
    return procedureModules.has(target) ? `${ROUTED}${target}` : null;
  },
  load(id) {
    if (!id.startsWith(ROUTED)) return null;
    const file = id.slice(ROUTED.length);
    return [
      `export * from ${JSON.stringify(file)};`,
      `export { ${dbFirstNames(file).join(', ')} } from ${JSON.stringify(routedFile)};`,
    ].join('\n');
  },
};

export default defineConfig({
  plugins: [routeOverHost],
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.d.ts',
        '**/__tests__/**',
        '**/*.test.{ts,tsx}',
        '**/*.stories.{ts,tsx}',
        '**/stories/**',
        '**/e2e*/**',
        '**/dist/**',
      ],
      // Branches measured 83.85% (data-host suite); threshold is measured minus a ~3pt margin.
      thresholds: { statements: 75, branches: 81, functions: 80, lines: 80 },
    },

    // Concurrent runs race on node_modules/.vitest-cache cleanup (ENOTEMPTY, #261).
    fsModuleCache: false,
    // Local runs share the machine with other work; CI sizes itself to its runner.
    ...(process.env.CI === undefined ? { maxWorkers: 4 } : {}),
    environment: 'node',
    // Every repository call crosses a MessageChannel into node:sqlite, and the Windows runner takes
    // 7-16 s for single tests that finish in well under 1 s elsewhere: the default 5 s fails them.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    include: ['src/**/*.{test,spec}.ts'],
    // These test the renderer's sql.js session and migrator, which the host replaces.
    exclude: [
      'src/browser.test.ts',
      'src/bundled-migrations.test.ts',
      // Inspects sql.js PRAGMAs, Drizzle journal files, and native node:sqlite helpers directly.
      'src/dbdeslop-invariants.test.ts',
      'src/persistent-database.test.ts',
      'src/persistent-database-title-fold.test.ts',
      'src/persistent-database-unread.test.ts',
      'src/host/**',
      // Query plans are read from the sql.js connection's prepared statements; the host
      // suite still runs the same page queries and their results.
      'src/repositories/library-page-plan.test.ts',
      // The sign-in bookkeeping and first-sign-in snapshot tests read and write the local
      // Drizzle handle directly (no routed repository call), so the host harness would
      // report them as bypassing the data host.
      'src/sync/account.test.ts',
      'src/sync/snapshot.test.ts',
      // Reads and writes `sync_state` through the local-state helpers on a Drizzle handle and
      // reopens the sql.js bytes; there is no routed procedure to cross the host with.
      'src/sync/local-state.test.ts',
      // Likewise: it calls the operation itself on the local handle. The routed procedure
      // over a MessageChannel is covered by host-operations.integration.test.ts.
      'src/sync/gateway-access.test.ts',
      'src/sync/catalog.test.ts',
      // Drives the sync lifecycle against a local sql.js handle and a direct fetch/transport
      // seam. The procedure-level host flows over MessageChannel live in
      // host-operations.integration.test.ts (session heartbeat cadence/revocation/outage,
      // 401 refresh vs 503 retryable, session list/rename/revoke, remove-previous clearing,
      // replaced and scoped preview retirement). Only in-process interleavings stay
      // local-only: superseding an attempt mid-verify needs overlapping calls or a db handle
      // inside authStore callbacks, which the serialized host port does not expose.
      'src/sync/operations.test.ts',
      // Merges progress between two sql.js byte snapshots; the data host has no sql.js
      // Database or byte export to merge into.
      'src/merge-uncommitted-progress.test.ts',
    ],
    // sql.js-only tests: one runs the sql.js migrator on `raw`; four patch sql.js's
    // `raw.prepare` to fake a lower variable limit, which cannot reach the host's connection.
    // All five still run on sql.js in vitest.config.ts.
    testNamePattern: new RegExp(
      `^(?!.*(${[
        'applies migrations idempotently on sql\\.js',
        'deletes across the SQL ceiling',
        'Given identities and tags across two chunks',
        'statement count does not grow with the list',
        'sets categories across the SQL ceiling',
      ].join('|')}))`,
    ),
    setupFiles: ['./vitest.host.setup.ts'],
  },
});
