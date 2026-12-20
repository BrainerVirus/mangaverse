import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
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

const assetsDir = fileURLToPath(new URL('../.output/public/assets', import.meta.url));
const ENGINE_WORKER_REF = /engine-worker-[A-Za-z0-9_-]+\.js/g;

/**
 * The shipped worker is referenced by a lazy chunk (`provider-registry-*.js`)
 * now that the shell loads the provider registry on demand, so the entry HTML
 * alone no longer names it. Scan the emitted app chunks the same way the
 * bundle references it and hand the page the served `/assets/…` URL.
 */
function locateShippedWorker(): string {
  const referenced = new Set<string>();
  for (const name of readdirSync(assetsDir).filter((entry) => entry.endsWith('.js'))) {
    const text = readFileSync(join(assetsDir, name), 'utf8');
    for (const match of text.matchAll(ENGINE_WORKER_REF)) referenced.add(match[0]);
  }
  expect(
    [...referenced],
    'shipped app chunks must reference exactly one engine-worker chunk',
  ).toHaveLength(1);
  const [workerChunk] = referenced;
  if (workerChunk === undefined) throw new Error('No engine-worker chunk referenced by the app');
  if (!existsSync(join(assetsDir, workerChunk))) {
    throw new Error(`Referenced engine-worker chunk ${workerChunk} is not shipped`);
  }
  return `/assets/${workerChunk}`;
}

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
  workerUrl?: string;
}): Promise<{
  workerUrl: string;
  helloEngineVersion: string;
  requestUrl: string;
  outcome: { ok: boolean; value?: unknown; error?: { code?: string } };
}> {
  let workerUrl: string | undefined =
    input.workerUrl === undefined ? undefined : new URL(input.workerUrl, location.href).href;
  if (workerUrl === undefined) {
    // Fallback for a server whose assets were not emitted next to this spec:
    // locate the chunk through the scripts the page has already loaded.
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
    for (const scriptUrl of scriptUrls) {
      const text = await (await fetch(scriptUrl)).text();
      const match = /engine-worker-[A-Za-z0-9_-]+\.js/.exec(text);
      if (match !== null) {
        workerUrl = new URL(match[0], scriptUrl).href;
        break;
      }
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

interface WorkerHeap {
  /** True only when the attached target really is a worker global scope. */
  readonly workerGlobal: boolean;
  readonly hasDocument: boolean;
  readonly used: number;
  readonly total: number;
  readonly embedderUsed: number;
  readonly backingStorage: number;
}

/**
 * Idle JS heap of the shipped worker target. `performance.memory` is not
 * exposed in dedicated workers, and the page CDP session measures the page
 * heap, so this attaches to the worker's own target and reads
 * `Runtime.getHeapUsage` from inside that target (one worker, after load+run).
 *
 * Playwright's `CDPSession.send(method, params, options)` has no session id
 * parameter (its third argument is options), so a flattened child session
 * cannot be addressed directly. The session attaches non-flattened and routes
 * messages to the worker with `Target.sendMessageToTarget` /
 * `Target.receivedMessageFromTarget`. `Runtime.evaluate` in the same session
 * proves the target is a WorkerGlobalScope with no `document` before the heap
 * is trusted.
 */
async function workerHeap(page: Page): Promise<WorkerHeap | null> {
  const session = await page.context().newCDPSession(page);
  try {
    const { targetInfos } = (await session.send('Target.getTargets')) as {
      targetInfos: { targetId: string; type: string; url: string }[];
    };
    const target = targetInfos.find(
      (info) => info.type === 'worker' && info.url.includes('engine-worker-'),
    );
    if (target === undefined) return null;
    const { sessionId } = (await session.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: false,
    })) as { sessionId: string };
    let nextId = 0;
    const sendToWorker = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          session.off('Target.receivedMessageFromTarget', onMessage);
          reject(new Error(`Worker CDP ${method} timed out`));
        }, 10_000);
        const onMessage = (payload: { sessionId: string; message: string }): void => {
          if (payload.sessionId !== sessionId) return;
          const parsed = JSON.parse(payload.message) as {
            id?: number;
            result?: T;
            error?: { message?: string };
          };
          if (parsed.id !== id) return;
          clearTimeout(timer);
          session.off('Target.receivedMessageFromTarget', onMessage);
          if (parsed.error !== undefined) {
            reject(new Error(parsed.error.message ?? `Worker CDP ${method} failed`));
          } else {
            resolve(parsed.result as T);
          }
        };
        session.on('Target.receivedMessageFromTarget', onMessage);
        void session
          .send('Target.sendMessageToTarget', {
            sessionId,
            message: JSON.stringify({ id, method, params }),
          })
          .catch((error: unknown) => {
            clearTimeout(timer);
            session.off('Target.receivedMessageFromTarget', onMessage);
            reject(error);
          });
      });
    const scope = await sendToWorker<{
      result: { value?: { kind?: string; hasDocument?: string } };
    }>('Runtime.evaluate', {
      expression:
        '({ kind: typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope ? "worker-global" : "other", hasDocument: typeof document })',
      returnByValue: true,
    });
    const heap = await sendToWorker<{
      usedSize: number;
      totalSize: number;
      embedderHeapUsedSize?: number;
      backingStorageSize?: number;
    }>('Runtime.getHeapUsage');
    return {
      workerGlobal: scope.result.value?.kind === 'worker-global',
      hasDocument: scope.result.value?.hasDocument !== 'undefined',
      used: heap.usedSize,
      total: heap.totalSize,
      embedderUsed: heap.embedderHeapUsedSize ?? 0,
      backingStorage: heap.backingStorageSize ?? 0,
    };
  } finally {
    await session.detach().catch(() => undefined);
  }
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
    workerUrl: locateShippedWorker(),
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
  // heap of the worker target itself (after the job). The measurement must be
  // a real worker global scope and within sane bounds; a page-target reading
  // (tens of MB, with a document) cannot satisfy these. Reported as test
  // annotations; the host pool caps stay as shipped unless this evidence says
  // otherwise (see docs/overhaul/handoff.md, S7b).
  const chunkBytes = (await workerResponse.body()).byteLength;
  test.info().annotations.push({ type: 'worker-chunk-bytes', description: String(chunkBytes) });
  const heap = await workerHeap(page);
  expect(heap, 'worker target attached for heap measurement').not.toBeNull();
  if (heap === null) throw new Error('worker heap target missing');
  expect(heap.workerGlobal, 'heap read from a WorkerGlobalScope').toBe(true);
  expect(heap.hasDocument, 'worker scope has no document').toBe(false);
  expect(heap.used).toBeGreaterThan(0);
  // Observed ~3 MiB used for this 593 KB chunk; 16 MiB is a generous ceiling
  // that still rejects measuring the page heap instead of the worker's.
  expect(heap.used).toBeLessThan(16 * 1024 * 1024);
  expect(heap.total).toBeGreaterThanOrEqual(heap.used);
  test.info().annotations.push({
    type: 'worker-heap-bytes',
    description: `used=${heap.used} total=${heap.total} embedder=${heap.embedderUsed} backing=${heap.backingStorage}`,
  });
  process.stdout.write(
    `[recipe-worker-parity] worker heap used=${heap.used} total=${heap.total} embedder=${heap.embedderUsed} backing=${heap.backingStorage} workerGlobal=${heap.workerGlobal}\n`,
  );
  process.stdout.write(
    `[recipe-worker-parity] chunk=${result.workerUrl} bytes=${chunkBytes} digest=${recipeDigest}\n`,
  );
});
