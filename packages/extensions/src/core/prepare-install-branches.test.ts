import { describe, expect, it, vi } from 'vitest';
import { ok, err, createAppError, type AppResult } from '@app/shared';

import {
  prepareManualExtensionInstall,
  prepareProtocolExtensionInstall,
  prepareRegistryExtensionInstall,
} from './prepare-install.js';

const validJson = {
  id: 'demo',
  name: 'Demo Provider',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['web', 'desktop'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

const recipeJson = {
  schemaVersion: 1,
  id: 'recipe-demo',
  name: 'Recipe Demo',
  version: '1.0.0',
  source: 'https://example.com',
  domains: ['api.example.com'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['search'],
  operations: {
    search: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.example.com/search?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
  },
};

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function fetchJson(value: unknown, status = 200) {
  return vi.fn<FetchLike>(async () => new Response(JSON.stringify(value), { status }));
}

function adapter(pending: AppResult<string>) {
  return {
    protocol: {
      getPendingInstallUrl: vi.fn<() => Promise<AppResult<string>>>(async () => pending),
    },
  } as never;
}

describe('prepare install manifest branches', () => {
  it('maps fetch failures and recipe documents through manual preparation', async () => {
    const failed = await prepareManualExtensionInstall('https://example.com/m.json', {
      fetch: fetchJson({}, 500),
    });
    expect(failed).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.fetch.http_error' },
      },
    });

    const webRecipe = await prepareManualExtensionInstall(
      'https://example.com/recipe.json',
      { fetch: fetchJson(recipeJson) },
      { runtime: 'web' },
    );
    expect(webRecipe).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.policy.recipe_desktop_only' },
      },
    });

    const desktopInvalid = await prepareManualExtensionInstall(
      'https://example.com/recipe.json',
      { fetch: fetchJson({ ...recipeJson, schemaVersion: 3 }) },
      { runtime: 'desktop' },
    );
    expect(desktopInvalid).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.recipe.unsupported_version' },
      },
    });

    const desktopValid = await prepareManualExtensionInstall(
      'https://example.com/recipe.json',
      { fetch: fetchJson(recipeJson) },
      { runtime: 'desktop', appVersion: '0.0.3' },
    );
    expect(desktopValid.ok).toBe(true);
    if (!desktopValid.ok) return;
    expect(desktopValid.value.step).toBe('awaitingConfirmation');
    expect(desktopValid.value.manifest?.recipe).toBeDefined();
    expect(desktopValid.value.manifest?.permissions).toEqual(['network.http', 'storage.local']);
  });

  it('validates registry entry manifest URLs and maps fetch/policy failures', async () => {
    const missing = await prepareRegistryExtensionInstall(
      'https://reg.example/index.json',
      { name: 'No URL', manifestUrl: '   ' },
      { fetch: fetchJson(validJson) },
    );
    expect(missing).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.registry.missing_manifest_url' },
    });

    const badOrigin = await prepareRegistryExtensionInstall(
      'https://reg.example/index.json',
      { name: 'Bad', manifestUrl: 'file:///tmp/m.json' },
      { fetch: fetchJson(validJson) },
    );
    expect(badOrigin.ok).toBe(false);

    const fetchFailed = await prepareRegistryExtensionInstall(
      'https://reg.example/index.json',
      { name: 'Offline', manifestUrl: 'https://example.com/m.json' },
      { fetch: fetchJson({}, 503) },
    );
    expect(fetchFailed).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.fetch.http_error' },
      },
    });

    const policyFailed = await prepareRegistryExtensionInstall(
      'https://reg.example/index.json',
      { name: 'Unsupported', manifestUrl: 'https://example.com/m.json' },
      { fetch: fetchJson({ ...validJson, permissions: ['network.websocket'] }) },
    );
    expect(policyFailed).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.policy.unsupported_permission' },
      },
    });
  });

  it('handles protocol pending url errors, malformed handoffs, policy failures, and fetch failures', async () => {
    const pendingError = await prepareProtocolExtensionInstall(
      adapter(err(createAppError({ code: 'platform.protocol.failed', message: 'no protocol' }))),
      { fetch: fetchJson(validJson) },
    );
    expect(pendingError).toMatchObject({
      ok: false,
      error: { code: 'platform.protocol.failed' },
    });

    const malformedHandoff = await prepareProtocolExtensionInstall(
      adapter(ok('mangaverse://install-extension?url=ftp%3A%2F%2Fexample.com')),
      { fetch: fetchJson(validJson) },
    );
    expect(malformedHandoff).toMatchObject({
      ok: true,
      value: { step: 'manifestInvalid' },
    });

    const unsafeUrl = await prepareProtocolExtensionInstall(adapter(ok('javascript:alert(1)')), {
      fetch: fetchJson(validJson),
    });
    expect(unsafeUrl).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.protocol.bad_url' },
      },
    });

    const unsafeOrigin = await prepareProtocolExtensionInstall(
      adapter(ok('https://127.0.0.1/m.json')),
      { fetch: fetchJson(validJson) },
    );
    expect(unsafeOrigin).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.policy.unsafe_origin' },
      },
    });

    const fetchFailed = await prepareProtocolExtensionInstall(
      adapter(ok('https://example.com/m.json')),
      { fetch: fetchJson({}, 500) },
    );
    expect(fetchFailed).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.fetch.http_error' },
      },
    });

    const policyFailed = await prepareProtocolExtensionInstall(
      adapter(ok('https://example.com/m.json')),
      { fetch: fetchJson({ ...validJson, permissions: ['network.websocket'] }) },
    );
    expect(policyFailed).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.policy.unsupported_permission' },
      },
    });
  });
});
