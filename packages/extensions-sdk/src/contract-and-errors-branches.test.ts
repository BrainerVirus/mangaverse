import { describe, expect, it } from 'vitest';
import { toProviderId, type ProviderManifest } from '@app/shared';

import { assertProviderSupports, getRequiredMethodsForCapabilities } from './capabilities.js';
import { runProviderContractTests } from './contract-tests.js';
import type { ProviderContract, ProviderMethodName } from './contract-types.js';
import { normalizeProviderError, redactUrlForErrorDetails } from './errors.js';
import { validateProviderContract } from './validate-contract.js';

function manifest(
  capabilities: ProviderManifest['capabilities'],
  id = 'contract-provider',
): ProviderManifest {
  return {
    id: toProviderId(id),
    name: 'Contract',
    version: '1.0.0',
    source: { url: 'https://example.com' },
    compatibility: { platforms: ['web'] },
    capabilities,
    permissions: ['network.http'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
  };
}

function allProvider(manifestValue: ProviderManifest) {
  const calls: Array<{ method: ProviderMethodName; args: readonly unknown[] }> = [];
  const make =
    (method: ProviderMethodName) =>
    async (...args: unknown[]) => {
      calls.push({ method, args });
      return undefined;
    };
  const provider = {
    manifest: manifestValue,
    search: make('search'),
    advancedSearch: make('advancedSearch'),
    browseLatest: make('browseLatest'),
    browsePopular: make('browsePopular'),
    getDetails: make('getDetails'),
    getChapters: make('getChapters'),
    getPages: make('getPages'),
    getRecommendations: make('getRecommendations'),
    getRelatedTitles: make('getRelatedTitles'),
    getTags: make('getTags'),
    login: make('login'),
    logout: make('logout'),
    getDownloadInfo: make('getDownloadInfo'),
  };
  return { provider: provider as unknown as ProviderContract, calls };
}

describe('provider contract harness behavior', () => {
  it('runs every required method and passes context plus typed fixture arguments', async () => {
    const capabilities = {
      'discovery.search': true,
      'discovery.advancedSearch': true,
      'discovery.latest': true,
      'discovery.popular': true,
      'metadata.details': true,
      'metadata.chapters': true,
      'metadata.pages': true,
      'metadata.recommendations': true,
      'metadata.relatedTitles': true,
      'metadata.tags': true,
      'auth.login': true,
      'auth.logout': true,
      'download.chapters': true,
      'download.pages': false,
    } satisfies ProviderManifest['capabilities'];
    const m = manifest(capabilities);
    expect(getRequiredMethodsForCapabilities(m)).toHaveLength(13);
    const { provider, calls } = allProvider(m);
    const result = await runProviderContractTests({ manifest: m, provider });
    expect(result).toEqual({ ok: true, failures: [] });
    expect(calls.map((c) => c.method)).toEqual([
      'search',
      'advancedSearch',
      'browseLatest',
      'browsePopular',
      'getDetails',
      'getChapters',
      'getPages',
      'getRecommendations',
      'getRelatedTitles',
      'getTags',
      'login',
      'logout',
      'getDownloadInfo',
    ]);
    const byMethod = new Map(calls.map((c) => [c.method, c.args]));
    expect(byMethod.get('search')).toEqual([
      { manifest: m, providerId: String(m.id) },
      { query: 'test', page: 1, limit: 10 },
    ]);
    expect(byMethod.get('getPages')).toEqual([
      { manifest: m, providerId: String(m.id) },
      'contract-test-manga',
      'chapter-1',
    ]);
    expect(byMethod.get('getDownloadInfo')).toEqual([
      { manifest: m, providerId: String(m.id) },
      'contract-test-manga',
      'chapter-1',
    ]);
    expect(byMethod.get('getTags')).toEqual([{ manifest: m, providerId: String(m.id) }]);
    expect(byMethod.get('login')).toEqual([{ manifest: m, providerId: String(m.id) }, {}]);
  });

  it('reports manifest mismatch, missing methods, and runtime errors with method details', async () => {
    const m = manifest({ 'discovery.search': true });
    const mismatched = await runProviderContractTests({
      manifest: m,
      provider: {
        manifest: manifest({ 'discovery.search': true }, 'other'),
      } as unknown as ProviderContract,
    });
    expect(mismatched).toMatchObject({
      ok: false,
      failures: [{ code: 'extensions.sdk.contract.mismatch' }],
    });

    const missing = await runProviderContractTests({
      manifest: m,
      provider: { manifest: m } as unknown as ProviderContract,
    });
    expect(missing).toMatchObject({
      ok: false,
      failures: [{ method: 'search', code: 'extensions.sdk.contract.missing_method' }],
    });

    const errorProvider = {
      manifest: m,
      search: async () => {
        throw new Error('boom');
      },
    } as unknown as ProviderContract;
    const failed = await runProviderContractTests({ manifest: m, provider: errorProvider });
    expect(failed).toMatchObject({
      ok: false,
      failures: [
        { method: 'search', code: 'extensions.sdk.contract.runtime_error', message: 'boom' },
      ],
    });

    const throwsString = {
      manifest: m,
      search: async () => {
        throw 'raw';
      },
    } as unknown as ProviderContract;
    const stringFailure = await runProviderContractTests({ manifest: m, provider: throwsString });
    expect(stringFailure).toMatchObject({
      ok: false,
      failures: [
        { method: 'search', code: 'extensions.sdk.contract.runtime_error', message: 'raw' },
      ],
    });
  });

  it('covers download.pages support and false capability flags', () => {
    const m = manifest({ 'download.pages': true, 'discovery.search': false });
    expect(assertProviderSupports(m, 'getDownloadInfo')).toBe(true);
    expect(getRequiredMethodsForCapabilities(m)).toEqual(['getDownloadInfo']);
    expect(assertProviderSupports(m, 'search')).toBe(false);

    const validate = validateProviderContract(m, { manifest: m } as unknown as ProviderContract);
    expect(validate.ok).toBe(false);
    if (validate.ok) throw new Error('expected invalid contract');
    expect(validate.error.code).toBe('extensions.sdk.contract.missing_method');
  });
});

describe('provider error normalization branches', () => {
  it('redacts invalid URLs and keeps or omits details as appropriate', () => {
    expect(redactUrlForErrorDetails('not a url')).toBe('');
    const invalidContext = normalizeProviderError(new Error('x'), { url: 'not a url' });
    expect(invalidContext.details).toBeUndefined();
    const nonErrorWithUrl = normalizeProviderError('plain failure', {
      url: 'https://api.example.com/path?token=secret',
      providerId: 'p1',
    });
    expect(nonErrorWithUrl).toMatchObject({
      code: 'extensions.sdk.unknown',
      details: { url: 'https://api.example.com/path' },
    });
    const nonErrorNoUrl = normalizeProviderError('plain failure');
    expect(nonErrorNoUrl.code).toBe('extensions.sdk.unknown');

    const errorWithUrl = normalizeProviderError(new Error('boom'), {
      url: 'https://api.example.com/path?q=1',
    });
    expect(errorWithUrl.details).toEqual({ url: 'https://api.example.com/path' });
    const errorNoUrl = normalizeProviderError(new Error('boom'));
    expect(errorNoUrl.details).toBeUndefined();

    const withProvider = normalizeProviderError(new Error('timeout'), { providerId: 'p1' });
    expect(withProvider).toMatchObject({ code: 'extensions.sdk.request.timeout' });
  });

  it('normalizes AppError-like objects with optional fields and drops non-diagnostics', () => {
    const normalized = normalizeProviderError({
      code: 'upstream',
      message: 'bad',
      providerId: 'p1',
      retryable: true,
      details: { status: 429, ignored: { nested: true } },
    });
    expect(normalized).toMatchObject({
      code: 'upstream',
      message: 'bad',
      retryable: true,
      details: { status: 429 },
    });
    const noDetails = normalizeProviderError({ code: 'upstream', message: 'bad', details: {} });
    expect(noDetails.details).toBeUndefined();
    const badCode = normalizeProviderError({ code: 5, message: 'bad' });
    expect(badCode.code).toBe('extensions.sdk.unknown');
  });
});
