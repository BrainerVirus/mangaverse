import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';

/**
 * Shared S7b parity fixture for the desktop suites: the recipe document,
 * recorded response body and Node golden from
 * `packages/extensions-sdk/src/recipe/__tests__/parity-fixture.json` (the
 * direct-engine result the Node worker-runtime test pins).
 */
const desktopRoot = fileURLToPath(new URL('..', import.meta.url));

export const parityFixture = JSON.parse(
  readFileSync(
    join(desktopRoot, '../../packages/extensions-sdk/src/recipe/__tests__/parity-fixture.json'),
    'utf8',
  ),
) as {
  recipe: Record<string, unknown> & { id: string; name: string };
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

export const parityRecipeDigest = createHash('sha256')
  .update(canonicalText(parityFixture.recipe))
  .digest('hex');

/** RECIPE_ENGINE_VERSION (packages/extensions-sdk/src/recipe/constants.ts). */
export const parityEngineVersion = '2';

/**
 * Installs the fixture recipe the way a developer does: turn developer mode on, choose the file,
 * review it (the checksum shown must be the canonical digest the worker will bind to) and confirm.
 */
export async function installParityRecipe(page: Page): Promise<void> {
  await page.goto('app://app/advanced/developer');
  const mode = page.getByRole('switch', { name: 'Turn on developer mode' });
  await expect(mode).toBeEnabled({ timeout: 30_000 });
  await mode.click();
  await expect(page.getByRole('heading', { name: 'Your own recipe' })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'parity.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(parityFixture.recipe)),
  });
  const dialog = page.getByRole('dialog', { name: /Install recipe|Review recipe update/ });
  await expect(dialog.getByTestId('recipe-checksum')).toHaveText(parityRecipeDigest, {
    timeout: 20_000,
  });
  await dialog.getByRole('button', { name: 'Confirm install' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.getByText(`${parityFixture.recipe.name} is installed`)).toBeVisible();
}

/**
 * Creates the shipped worker in the page, drives one search job over RPC and
 * resolves with the outcome plus the request intent the worker emitted.
 * Serialized into the page by Playwright: keep it self-contained and in sync
 * with the driver in apps/web/e2e-production/recipe-worker-parity.spec.ts.
 */
export async function driveShippedWorker(input: {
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
  // The shell lazy-loads the provider registry (which references the engine
  // worker), and custom app:// chunk requests may not appear in resource
  // timing. Follow hashed chunk references from each loaded script, bounded.
  const fetchedScripts = new Set<string>();
  const pendingScripts = [...scriptUrls];
  let workerUrl: string | undefined;
  while (pendingScripts.length > 0 && fetchedScripts.size < 64) {
    const scriptUrl = pendingScripts.shift()!;
    if (fetchedScripts.has(scriptUrl)) continue;
    fetchedScripts.add(scriptUrl);
    const text = await fetch(scriptUrl).then(async (response) =>
      response.ok ? response.text() : '',
    );
    if (text.length === 0) continue;
    const match = /engine-worker-[A-Za-z0-9_-]+\.js/.exec(text);
    if (match !== null) {
      workerUrl = new URL(`/assets/${match[0]}`, location.href).href;
      break;
    }
    for (const reference of text.matchAll(/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.js/g)) {
      const next = new URL(`/assets/${reference[0]}`, location.href).href;
      if (!fetchedScripts.has(next)) pendingScripts.push(next);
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
