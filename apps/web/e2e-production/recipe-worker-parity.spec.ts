import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/**
 * S7b browser-Worker parity (proposal §S7 exit / §4 Proof): the shipped
 * `engine-worker-*.js` chunk, loaded as a real Chromium module Worker from
 * the production build, must return the Node-parity golden result for the
 * shared fixture (`packages/extensions-sdk/src/recipe/__tests__/parity-fixture.json`,
 * whose golden the Node worker-runtime unit test pins against the direct
 * engine). The web product path still refuses community recipe installs
 * (S1, see extensions-recipes.spec.ts); this harness proves only that the
 * worker machinery itself runs in a real browser — it enables no install.
 *
 * The host side below is a minimal loopback speaking the shipped RPC: it
 * answers the worker's single bounded `request` intent with the recorded
 * fixture body, exactly as the Node loopback in worker-runtime.test.ts does.
 * It never touches the network.
 */

const fixturePath = fileURLToPath(
  new URL(
    '../../../packages/extensions-sdk/src/recipe/__tests__/parity-fixture.json',
    import.meta.url,
  ),
);
const parityFixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
  recipe: Record<string, unknown> & { id: string };
  bodyText: string;
  golden: unknown;
};

/** Must match `canonicalDocumentText` in packages/extensions-sdk/src/recipe/canonical.ts. */
function canonicalText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalText).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left < right ? -1 : 1,
  );
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalText(entry)}`)
    .join(',')}}`;
}

const recipeDigest = createHash('sha256').update(canonicalText(parityFixture.recipe)).digest('hex');

/** RECIPE_ENGINE_VERSION (packages/extensions-sdk/src/recipe/constants.ts). */
const ENGINE_VERSION = '2';

/**
 * Creates the shipped worker in the page, drives one search job over RPC and
 * resolves with the outcome plus the request intent the worker emitted.
 * Serialized into the page by Playwright: keep it self-contained.
 */
async function driveShippedWorker(input: {
  recipe: Record<string, unknown>;
  recipeDigest: string;
  bodyText: string;
  engineVersion: string;
}): Promise<{
  workerUrl: string;
  helloEngineVersion: string;
  requestUrl: string;
  outcome: { ok: boolean; value?: unknown; error?: { code?: string } };
}> {
  // Locate the shipped chunk the way the app bundle references it: the entry
  // chunk names `engine-worker-<hash>.js` next to itself.
  const scriptUrls = new Set<string>();
  for (const element of document.querySelectorAll('script[src]')) {
    const src = element.getAttribute('src');
    if (src !== null) scriptUrls.add(new URL(src, location.href).href);
  }
  for (const entry of performance.getEntriesByType('resource')) {
    if (/\.js($|\?)/.test(entry.name)) scriptUrls.add(entry.name);
  }
  // The performance buffer evicts on busy pages; the shell HTML names the
  // entry scripts even then.
  const shellText = await (await fetch(new URL('/', location.href).href)).text();
  for (const match of shellText.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    scriptUrls.add(new URL(match[1]!, location.href).href);
  }
  let workerUrl: string | undefined;
  for (const scriptUrl of scriptUrls) {
    const text = await (await fetch(scriptUrl)).text();
    const match = /engine-worker-[A-Za-z0-9_-]+\.js/.exec(text);
    if (match !== null) {
      workerUrl = new URL(match[0], scriptUrl).href;
      break;
    }
  }
  if (workerUrl === undefined) throw new Error('No engine-worker chunk referenced by the app');

  const worker = new Worker(workerUrl, { type: 'module', name: 'mangaverse-recipe-runtime' });
  const fields = {
    jobId: 'parity-job-1',
    instanceGeneration: 1,
    providerId: input.recipe['id'] as string,
    recipeDigest: input.recipeDigest,
    operation: 'search',
  };
  const send = (kind: string, payload: unknown): void => {
    worker.postMessage({ rpcVersion: 1, ...fields, kind, payload });
  };
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('recipe worker parity timed out')), 20_000);
    let helloEngineVersion = '';
    let requestUrl = '';
    worker.onerror = (event) => {
      clearTimeout(timer);
      reject(new Error(`recipe worker error: ${event.message || 'unknown'}`));
    };
    worker.onmessage = (event: MessageEvent) => {
      const message = event.data as {
        kind?: string;
        engineVersion?: string;
        payload?: {
          requestId?: string;
          url?: string;
          outcome?: { ok: boolean; value?: unknown; error?: { code?: string } };
          error?: { code?: string; message?: string };
        };
      };
      if (message.kind === 'hello') {
        helloEngineVersion = message.engineVersion ?? '';
        send('load', { recipe: input.recipe, engineVersion: input.engineVersion });
      } else if (message.kind === 'loaded') {
        send('run', { params: { query: 'first' } });
      } else if (message.kind === 'request') {
        requestUrl = message.payload?.url ?? '';
        send('response', {
          requestId: message.payload?.requestId,
          outcome: { ok: true, status: 200, bodyText: input.bodyText },
        });
      } else if (message.kind === 'result') {
        clearTimeout(timer);
        const outcome = message.payload?.outcome ?? { ok: false };
        // Deliberately not terminated: the idle-heap measurement reads this
        // same worker right after the job (the page context closes it).
        resolve({ workerUrl, helloEngineVersion, requestUrl, outcome });
      } else if (message.kind === 'error') {
        clearTimeout(timer);
        reject(
          new Error(
            `recipe worker error kind: ${message.payload?.error?.code ?? 'unknown'} ${message.payload?.error?.message ?? ''}`,
          ),
        );
      }
    };
  });
}

/**
 * Idle JS heap of the captured worker target via CDP Performance metrics.
 * `performance.memory` is not exposed in dedicated workers, so the heap is
 * read from the worker's own target instead (one worker, after load+run).
 */
async function workerHeap(page: Page): Promise<{ used: number; total: number } | null> {
  const session = await page.context().newCDPSession(page);
  await session.send('Target.setDiscoverTargets', { discover: true });
  const { targetInfos } = (await session.send('Target.getTargets')) as {
    targetInfos: { targetId: string; type: string; url: string }[];
  };
  const target = targetInfos.find(
    (info) => info.type === 'worker' && info.url.includes('engine-worker-'),
  );
  if (target === undefined) return null;
  const { sessionId } = (await session.send('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: true,
  })) as { sessionId: string };
  await session.send('Performance.enable', {}, sessionId);
  const { metrics } = (await session.send('Performance.getMetrics', {}, sessionId)) as {
    metrics: { name: string; value: number }[];
  };
  const used = metrics.find((metric) => metric.name === 'JSHeapUsedSize')?.value;
  const total = metrics.find((metric) => metric.name === 'JSHeapTotalSize')?.value;
  return used === undefined || total === undefined ? null : { used, total };
}

test('Given the production build, When the shipped module worker runs a fixture search, Then it returns the Node golden result', async ({
  page,
}) => {
  test.info().annotations.push({
    type: 'recipe-digest',
    description: recipeDigest,
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });

  const result = await page.evaluate(driveShippedWorker, {
    recipe: parityFixture.recipe,
    recipeDigest,
    bodyText: parityFixture.bodyText,
    engineVersion: ENGINE_VERSION,
  });

  expect(result.helloEngineVersion).toBe(ENGINE_VERSION);
  expect(result.requestUrl).toBe('https://example.com/search?q=first');
  expect(result.outcome).toEqual({ ok: true, value: parityFixture.golden });

  // The chunk response carries the deny-connections worker CSP, and the page
  // policy that governs creating workers is same-origin only.
  const workerResponse = await page.request.get(result.workerUrl);
  expect(workerResponse.status()).toBe(200);
  expect(workerResponse.headers()['content-security-policy']).toBe(
    "default-src 'none'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'",
  );

  // Idle footprint, one worker: the shipped chunk bytes plus the live JS
  // heap read over CDP after the job. Reported as test annotations; the
  // host pool caps stay as shipped unless this evidence says otherwise
  // (see docs/overhaul/handoff.md, S7b).
  const chunkBytes = (await workerResponse.body()).byteLength;
  test.info().annotations.push({ type: 'worker-chunk-bytes', description: String(chunkBytes) });
  const heap = await workerHeap(page).catch(() => null);
  if (heap !== null) {
    test.info().annotations.push({
      type: 'worker-heap-bytes',
      description: `used=${heap.used} total=${heap.total}`,
    });
    process.stdout.write(
      `[recipe-worker-parity] idle heap used=${heap.used} total=${heap.total}\n`,
    );
  }
  process.stdout.write(
    `[recipe-worker-parity] chunk=${result.workerUrl} bytes=${chunkBytes} digest=${recipeDigest}\n`,
  );
});
