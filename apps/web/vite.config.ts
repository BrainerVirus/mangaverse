import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import viteReact, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { entryBudget } from './entry-budget.js';
import { webLingui } from './lingui-plugin.js';
import { nitro } from 'nitro/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import tailwindcss from '@tailwindcss/vite';

// React Compiler through Babel: the experimental `compiler` option skips SSR, so use the
// documented preset and apply it to every environment. `panicThreshold: none` skips a
// component the compiler cannot handle instead of failing the build.
// Keep @babel/core on 7. Babel 8 dropped AssignmentPattern and RestElement from the `LVal`
// alias, so babel-plugin-react-compiler 1.0.0's `path.isLVal()` check rejects a props
// default (`{ size = 'md' }`) and skips the component:
//   (BuildHIR::lowerAssignment) Expected object property value to be an LVal, got: AssignmentPattern
// With `panicThreshold: none` that is silent: 52 of 147 app/design-system .tsx files lose
// memoization under 8.1.5 (Babel 7.29.17: 5 unrelated bailouts). Revisit when a
// react-compiler release stops relying on the v7 LVal alias; the plugin peers already
// accept @babel/core 8 (@rolldown/plugin-babel 0.3.2 allows ^7.29.0 || ^8.0.0-rc.1).
const reactCompiler = reactCompilerPreset({
  target: '19',
  panicThreshold: 'none',
});
reactCompiler.rolldown.applyToEnvironmentHook = () => true;

// The Electron target is a static client shell served from the app:// protocol
// (dist/static-shell/public). The web deployment can also emit that static shell
// (`MANGAVERSE_WEB_STATIC=1`) or stay SSR on Nitro (.output).
const staticShell = process.env.MANGAVERSE_STATIC_SHELL === '1';
const desktopShell = staticShell && process.env.MANGAVERSE_WEB_STATIC !== '1';

// The release version lives in the desktop package: tags match it and nightly.yml rewrites it.
const { version: appVersion } = JSON.parse(
  readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8'),
) as { version: string };
// Anything but `nightly` is stable, so a typo cannot open nightly features in production.
// `resolveChannel` in scripts/check-deploy-config.mjs reads it the same way and warns.
const channel = process.env.MANGAVERSE_CHANNEL?.trim() === 'nightly' ? 'nightly' : 'stable';

// Start prerenders the shell through Nitro's preview server, whose close never settles, so
// `vite build` would hang after writing the output. Close without waiting, then exit.
function staticShellBuildExit(): Plugin {
  return {
    name: 'static-shell-build-exit',
    // Runs after Start's own `enforce: 'post'` prerender step.
    enforce: 'post',
    configurePreviewServer(server) {
      server.close = async () => {
        server.httpServer.close();
      };
    },
    buildApp: {
      order: 'post',
      handler() {
        process.exit(0);
      },
    },
  };
}

// The full build-profile contract lives in `scripts/check-deploy-config.mjs`; this only
// refuses the half-configured build, which silently compiled sync and the account gate out
// of one process while the other kept them.
function deployConfigGuard(): Plugin {
  return {
    name: 'deploy-config-guard',
    buildStart() {
      const url = (process.env.SUPABASE_URL ?? '').trim();
      const anonKey = (process.env.SUPABASE_ANON_KEY ?? '').trim();
      if ((url === '') !== (anonKey === '')) {
        throw new Error(
          `SUPABASE_URL and SUPABASE_ANON_KEY must be set together (${url === '' ? 'SUPABASE_URL is missing' : 'SUPABASE_ANON_KEY is missing'}); a half-configured build silently disables sync. Run scripts/check-deploy-config.mjs for the full profile contract.`,
        );
      }
    },
  };
}

export default defineConfig({
  server: {
    port: 5173,
  },
  // Keep the deployed browser bundle on Vite's Baseline preset (see docs/browser-compat.md).
  // This is a syntax target, not a runtime API polyfill or an Electron version policy.
  environments: {
    client: {
      build: {
        ...(staticShell ? {} : { target: 'baseline-widely-available' }),
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                // Keep initial icons and design-system modules out of lazy consolidation groups
                // so merging tiny lazy subgroups never pulls non-initial code into the entry.
                {
                  name: 'initial-ui',
                  test: /(?:node_modules[\\/]lucide-react|packages[\\/]design-system)[\\/]/,
                  tags: ['$initial'],
                  priority: 30,
                },
                // Consolidate lazy-only icons shared across routes instead of emitting one file per icon.
                {
                  name: 'lazy-icons',
                  test: /node_modules[\\/]lucide-react[\\/]/,
                  minShareCount: 2,
                  priority: 20,
                },
                // Consolidate small lazy-only design-system primitives by route affinity.
                {
                  name: 'lazy-ui',
                  test: /packages[\\/]design-system[\\/]/,
                  minShareCount: 2,
                  maxModuleSize: 16_384,
                  entriesAware: true,
                  entriesAwareMergeThreshold: 12_288,
                  priority: 15,
                },
              ],
            },
          },
        },
      },
    },
  },
  define: {
    // Off in the stable site, where the bundler then drops the developer tools altogether.
    'import.meta.env.DEVELOPER_TOOLS': JSON.stringify(desktopShell || channel === 'nightly'),
    __MANGAVERSE_APP_VERSION__: JSON.stringify(appVersion),
    // The prefix lets check-deploy-config.mjs find it in the built output.
    __MANGAVERSE_CHANNEL__: JSON.stringify(`mangaverse-channel:${channel}`),
  },
  // Sync config is build-time and public by design: the anon key is public in Supabase,
  // and the RLS in `supabase/migrations` is the boundary. Prefixes are exact names, not
  // `SUPABASE_`, so a service-role key in the build environment can never be inlined.
  envPrefix: ['VITE_', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'GATEWAY_URL'],
  resolve: {
    tsconfigPaths: true,
  },
  assetsInclude: ['**/*.wasm'],
  ssr: {
    // sql.js ships a browser WASM build; keep it out of Nitro/unwasm SSR transforms.
    // Keep tslib external to avoid CJS helper interop in the SSR bundle.
    external: [
      'sql.js',
      'tslib',
      'use-sync-external-store/shim',
      'use-sync-external-store/shim/with-selector',
    ],
  },
  optimizeDeps: {
    // Pre-bundle sql.js so Vite emits a browser ESM default export (raw CJS has no ESM exports).
    include: ['sql.js'],
  },
  plugins: [
    tailwindcss(),
    deployConfigGuard(),
    tanstackStart({
      srcDirectory: 'app',
      ...(staticShell ? { spa: { enabled: true, prerender: { outputPath: '/index' } } } : {}),
    }),
    viteReact(),
    webLingui(),
    babel({ presets: [reactCompiler] }),
    // Nitro still bundles the server that prerenders the shell, then build.mjs leaves it behind.
    // The web server precompresses public assets (gzip + brotli, negotiated per request):
    // uncompressed, the 2.7 MB entry chunk alone cost ~14 s of LCP on throttled mobile (#492).
    // The web-only security headers live in `server/plugins`; Nitro's Vite integration does not
    // auto-scan that directory, so the plugin is registered explicitly (#515).
    nitro(
      staticShell
        ? // Pinned: Nitro auto-selects its `vercel` preset when the host sets VERCEL=1, which
          // writes `.vercel/output` instead of `dist/static-shell/public` and breaks every
          // step after the build. The shell is only prerendered here; no host preset applies.
          { preset: 'node-server', output: { dir: 'dist/static-shell' } }
        : {
            compressPublicAssets: { gzip: true, brotli: true },
            plugins: [
              './server/plugins/security-headers.ts',
              './server/plugins/invite-admin.ts',
              './server/plugins/auth.ts',
            ],
          },
    ),
    ...(desktopShell ? [] : [entryBudget()]),
    ...(staticShell ? [staticShellBuildExit()] : []),
  ],
});
