/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import type * as Extensions from '@app/extensions';
import type { RecipeInstallReview, RecipeWorkerTransport } from '@app/extensions';
import {
  createRecipeWorkerRuntime,
  RECIPE_ENGINE_VERSION,
  recipeDocumentDigest,
  validateRecipeDocument,
} from '@app/extensions-sdk';
import type * as Platform from '@app/platform';
import type { GatewayRequestOptions, WebGatewayConfig } from '@app/platform';
import { createAppError, err, ok } from '@app/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  readRequestLog,
  recordRecipeEvent,
  setRequestRecording,
} from '@/lib/recipe-request-log.js';

import { DeveloperPage } from './DeveloperPage.js';

function createLoopbackWorker(): RecipeWorkerTransport {
  const workerListeners = new Set<(message: unknown) => void>();
  const hostListeners = new Set<(message: unknown) => void>();
  const deliver = (listeners: Set<(message: unknown) => void>, message: unknown): void => {
    void Promise.resolve().then(() => {
      for (const listener of listeners) listener(message);
    });
  };
  const runtime = createRecipeWorkerRuntime({
    engineVersion: String(RECIPE_ENGINE_VERSION),
    port: {
      post: (message) => deliver(hostListeners, message),
      subscribe: (handler) => {
        workerListeners.add(handler);
        return () => workerListeners.delete(handler);
      },
    },
  });
  return {
    post: (message) => deliver(workerListeners, message),
    subscribe: (handler) => {
      hostListeners.add(handler);
      return () => hostListeners.delete(handler);
    },
    terminate: () => runtime.dispose(),
  };
}

const mocks = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
  isDesktop: false,
  flush: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  prepare: vi.fn<(...args: unknown[]) => unknown>(),
  confirm: vi.fn<(...args: unknown[]) => unknown>(),
  gatewayConfig: {
    url: 'https://gateway-nightly.mangaverse.moe',
    getAccessToken: () => 'tok-test',
    preferGateway: true,
  } as WebGatewayConfig | null,
  fetchThroughGateway:
    vi.fn<(config: WebGatewayConfig, options: GatewayRequestOptions) => Promise<Response>>(),
}));
vi.mock('@/data/settings-repository', () => ({
  getAppSetting: async (_db: unknown, key: string) => mocks.settings.get(key),
  upsertAppSetting: async (_db: unknown, key: string, value: unknown) => {
    mocks.settings.set(key, value);
  },
}));
vi.mock('@app/extensions', async (importOriginal) => ({
  ...(await importOriginal<typeof Extensions>()),
  prepareRecipeInstall: mocks.prepare,
  confirmRecipeInstall: mocks.confirm,
}));
vi.mock('@app/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof Platform>()),
  fetchThroughGateway: mocks.fetchThroughGateway,
}));
vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => ({}),
  useLocalDbStatus: () => 'ready',
}));
vi.mock('@/features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => mocks.isDesktop,
}));
vi.mock('@/lib/gateway-routing.js', () => ({
  readGatewayConfig: () => mocks.gatewayConfig,
}));
vi.mock('@/lib/local-db.js', () => ({ flushLocalDb: mocks.flush }));
vi.mock('@/lib/provider-fetch.js', () => ({ createUserInitiatedFetch: vi.fn<() => void>() }));
vi.mock('@/lib/provider-registry.js', () => ({
  refreshRecipeProviderBindings: vi.fn<() => void>(),
  gateFor: () => ({
    acquire: async () => undefined,
    noteResponse: () => undefined,
    blockedUntilMs: () => undefined,
    remainingWaitMs: () => 0,
  }),
  loadRecipeRuntimeHostModule: async () => {
    const ext = await import('@app/extensions');
    return {
      RECIPE_DEFAULT_RATE_LIMIT_RPM: ext.RECIPE_DEFAULT_RATE_LIMIT_RPM,
      createRecipeRuntimeHost: ext.createRecipeRuntimeHost,
    };
  },
}));
vi.mock('@/lib/recipe-worker/module-worker.js', () => ({
  createModuleRecipeWorker: () => createLoopbackWorker(),
}));
vi.mock('@/lib/provider-allowlist-sync.js', () => ({
  syncProviderNetworkAllowlistReported: vi.fn<() => void>(),
}));

const RECIPE_JSON = {
  schemaVersion: 2,
  id: 'mine',
  name: 'Mine',
  version: '1.0.0',
  source: 'https://mine.example',
  domains: ['mine.example'],
  languages: ['es'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['search', 'browseLatest'],
  sections: { latest: { operation: 'browseLatest' } },
  operations: {
    search: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://mine.example/search?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
    browseLatest: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://mine.example/latest',
        params: {},
      },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
  },
} as const;

async function buildReview(): Promise<RecipeInstallReview> {
  const parsed = validateRecipeDocument(RECIPE_JSON);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const checksum = await recipeDocumentDigest(parsed.value);
  return {
    state: 'install',
    recipe: parsed.value,
    providerId: 'mine',
    name: 'Mine',
    version: '1.0.0',
    previousVersion: null,
    sourceUrl: 'https://mine.example',
    manifestUrl: null,
    checksum,
    domains: ['mine.example'],
    permissions: ['network'],
    languages: ['es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search', 'browseLatest'],
    update: null,
    authenticity: { status: 'unverified', reason: 'unsigned-manual' },
  };
}

let REVIEW!: RecipeInstallReview;

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DeveloperPage />
    </QueryClientProvider>,
  );
}
const theSwitch = () => screen.findByRole('switch', { name: 'Turn on developer mode' });
const choose = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(['{}'], 'mine.json', { type: 'application/json' });
  fireEvent.change(input, { target: { files: [file] } });
};

beforeEach(async () => {
  REVIEW = await buildReview();
  mocks.settings.clear();
  mocks.isDesktop = false;
  mocks.gatewayConfig = {
    url: 'https://gateway-nightly.mangaverse.moe',
    getAccessToken: () => 'tok-test',
    preferGateway: true,
  };
  mocks.flush.mockClear();
  mocks.prepare.mockReset().mockResolvedValue(ok(REVIEW));
  mocks.confirm.mockReset().mockResolvedValue(ok(undefined));
  mocks.fetchThroughGateway.mockReset().mockResolvedValue(
    new Response(
      JSON.stringify({
        data: [
          { id: 'm1', title: 'One Piece' },
          { id: 'm2', title: 'One-Punch Man' },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  );
  setRequestRecording(false);
});
afterEach(cleanup);

describe('DeveloperPage', () => {
  it('is off until the reader turns it on, and remembers it on this device', async () => {
    open();
    expect(await theSwitch()).not.toBeChecked();
    expect(screen.queryByRole('heading', { name: 'Requests' })).toBeNull();
    await userEvent.click(await theSwitch());
    expect(await screen.findByRole('heading', { name: 'Requests' })).toBeVisible();
    expect(mocks.settings.get('extensions.developer')).toBe(true);
    expect(mocks.flush).toHaveBeenCalledTimes(1);
  });

  it('lists what sources ask for while it is on', async () => {
    mocks.settings.set('extensions.developer', true);
    setRequestRecording(true);
    open();
    await screen.findByText(/Nothing yet/);
    act(() => {
      recordRecipeEvent({
        kind: 'request',
        providerId: 'kumo',
        operation: 'search',
        at: 1,
        step: 0,
        method: 'GET',
        url: 'https://kumo.example/find?q=one&token=s3cret',
        status: 403,
        durationMs: 120,
        bytes: 2_048,
        bodyPreview: 'Forbidden here',
        errorCode: 'http_error',
        errorMessage: 'HTTP 403.',
      });
    });
    const row = within(screen.getByRole('listitem'));
    expect(row.getByText('403')).toBeVisible();
    expect(row.getByText('kumo · search · 1')).toBeVisible();
    expect(row.getByText('120 ms · 2 KB')).toBeVisible();
    expect(row.getByText(/find\?q=one/)).toBeVisible();
    expect(document.body).not.toHaveTextContent('s3cret');
    await userEvent.click(row.getByText('Start of the answer'));
    expect(row.getByText('Forbidden here')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(readRequestLog()).toEqual([]);
  });

  it('checks a recipe on nightly web, runs a live test through the gateway, and logs redacted entries', async () => {
    mocks.settings.set('extensions.developer', true);
    open();
    await theSwitch();
    await screen.findByRole('heading', { name: 'Your own recipe' });
    choose();

    expect(await screen.findByText('The recipe is valid')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Test through nightly gateway' })).toBeVisible();
    expect(screen.getByLabelText('Search query')).toHaveValue('one');

    await userEvent.click(screen.getByRole('button', { name: 'Run live test' }));

    expect(await screen.findByText('Returned 2 items')).toBeVisible();
    expect(screen.getByText('One Piece · One-Punch Man')).toBeVisible();
    expect(screen.getByText('Full redacted details are in Requests below.')).toBeVisible();
    expect(mocks.fetchThroughGateway).toHaveBeenCalledTimes(1);
    expect(mocks.fetchThroughGateway.mock.calls[0]?.[1]).toMatchObject({
      providerId: 'mine',
      operation: 'search',
      targetUrl: 'https://mine.example/search?q=one',
      accessToken: 'tok-test',
    });

    const rows = await screen.findAllByRole('listitem');
    expect(rows.length).toBe(2);
    expect(screen.getByText('mine · search · 1')).toBeVisible();
    expect(screen.getByText('Results: 2')).toBeVisible();
    expect(document.body).not.toHaveTextContent('tok-test');

    // Choosing another file clears the previous live test outcome.
    choose();
    expect(await screen.findByText('The recipe is valid')).toBeVisible();
    expect(screen.queryByText('Returned 2 items')).toBeNull();
  });

  it('surfaces a nightly gateway refusal cleanly in the alert', async () => {
    mocks.settings.set('extensions.developer', true);
    mocks.fetchThroughGateway.mockResolvedValue(
      new Response(JSON.stringify({ error: 'plan_not_found' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    );
    open();
    await screen.findByRole('heading', { name: 'Your own recipe' });
    choose();
    await screen.findByRole('button', { name: 'Run live test' });

    await userEvent.click(screen.getByRole('button', { name: 'Run live test' }));

    const failedAlert = await screen.findByRole('alert');
    expect(within(failedAlert).getByText('Live test failed')).toBeVisible();
    expect(within(failedAlert).getByText(/no active reviewed plan for "mine"/i)).toBeVisible();
    expect(
      within(failedAlert).getByText('Full redacted details are in Requests below.'),
    ).toBeVisible();
    const requestRow = within(screen.getAllByRole('listitem')[1]!);
    expect(requestRow.getByText(/platform\.gateway-refused/)).toBeVisible();
  });

  it('says what is wrong with a recipe', async () => {
    mocks.settings.set('extensions.developer', true);
    mocks.prepare.mockResolvedValue(
      err(createAppError({ code: 'x', message: 'Map field "title" is missing.' })),
    );
    open();
    await screen.findByRole('heading', { name: 'Your own recipe' });
    choose();
    expect(await screen.findByText('This recipe has a problem')).toBeVisible();
  });

  it('installs a recipe on desktop only after its review and hides web gateway controls', async () => {
    mocks.isDesktop = true;
    mocks.settings.set('extensions.developer', true);
    open();
    await screen.findByRole('heading', { name: 'Your own recipe' });
    choose();
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('mine.example')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Test through nightly gateway' })).toBeNull();
    expect(mocks.confirm).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: 'Confirm install' }));
    expect(await screen.findByText('Mine is installed')).toBeVisible();
  });
});
