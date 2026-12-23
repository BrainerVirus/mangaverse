import { describe, expect, it } from 'vitest';
import { toExtensionInstallId, toProviderId } from '@app/shared';
import { upsertInstalledExtension } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';

import {
  clearProviderActivity,
  fetchProviderActivity,
  fetchProviderActivitySummary,
  prepareManualProviderInstall,
  confirmProviderInstall,
  createExtensionInstallSession,
  transitionExtensionInstall,
} from './index.js';
import { extensionsQueryKeys } from './query-keys.js';
import { fetchExtensionsPage, demoInstallMetadata } from './fetch-extensions-page.js';
import { fetchProviderDetail } from './fetch-provider-detail.js';
import { fetchProviderUiInfo } from './fetch-provider-ui-info.js';
import { loadProviderSettings, updateProviderSettings } from './provider-settings.js';
import { buildCapabilityDisplay, buildPermissionDisplay } from './core/display.js';
import {
  currentExtensionInstallPolicy,
  validateManifestInstallPolicy,
  type ExtensionInstallPolicy,
} from './core/install-policy.js';
import { saveProviderSettings, getProviderSettings } from './core/settings-persistence.js';
import {
  settingsFromDraft,
  draftFromSettings,
  providerSettingsSelectionPreview,
  emptyProviderSettingsDraft,
} from './settings-draft.js';
import {
  recordExtensionLog,
  recordProviderFailure,
  listProviderActivity,
  resetExtensionLogThrottle,
} from './core/extension-logs.js';
import {
  loadCatalogTrustState,
  saveCatalogTrustState,
  loadTrustStateFor,
  saveTrustStateFor,
  verificationOptionsFor,
} from './core/catalog-trust-store.js';
import { emptyCatalogTrustState } from './core/registry-signatures.js';
import { buildRecipeTransportPolicy } from './core/recipe-transport.js';
import { validateRecipeDocument } from '@app/extensions-sdk';
import { runProviderHealthCheck } from './core/health-check.js';
import { applyProviderUpdate, checkProviderUpdate } from './core/update-check.js';
import { confirmExtensionInstall } from './core/confirm-install.js';
import { transitionExtensionInstall as transitionSession } from './core/install-session.js';
import type { ExtensionInstallPreview } from './core/install-types.js';
import type { ProviderManifest } from '@app/shared';
import { OFFICIAL_CATALOG_TRUST_ROOT } from './core/catalog-trust.js';

type JsonObject = Record<string, unknown>;

function manifest(overrides: Partial<ProviderManifest> = {}): ProviderManifest {
  return {
    id: toProviderId('wire-demo'),
    name: 'Wire demo',
    version: '1.0.0',
    source: { url: 'https://example.com/provider' },
    compatibility: { platforms: ['web', 'desktop'] },
    capabilities: {
      'discovery.search': true,
      'metadata.languages': true,
      'content.nsfw': true,
      'content.tagFilter': true,
      'content.ratingFilter': true,
      'auth.login': true,
    },
    permissions: ['network.http', 'storage.local'],
    languages: ['en', 'es'],
    contentFlags: { nsfw: true, suggestive: false, violence: false },
    ...overrides,
  };
}

function preview(
  m: ProviderManifest,
  url = 'https://example.com/provider.json',
): ExtensionInstallPreview {
  return {
    providerName: m.name,
    providerId: m.id,
    version: m.version,
    sourceUrl: m.source.url,
    manifestUrl: url,
    domains: m.network?.domains ?? [],
    platforms: m.compatibility.platforms,
    capabilities: m.capabilities,
    capabilityLimitations: [],
    permissions: m.permissions,
    languages: m.languages,
    contentFlags: m.contentFlags,
    checksumStatus: 'absent',
    signatureStatus: 'absent',
    warnings: [],
  };
}

function reviewedSession(m: ProviderManifest, url: string, signedDescriptor?: unknown) {
  let session = createExtensionInstallSession();
  session = transitionSession(session, { type: 'startFromManualUrl', url });
  return transitionSession(session, {
    type: 'manifestFetched',
    manifest: m,
    preview: preview(m, url),
    source: { kind: 'manual', manifestUrl: url },
    ...(signedDescriptor !== undefined ? { signedDescriptor: signedDescriptor as never } : {}),
  });
}

describe('query keys and thin wrapper entry points', () => {
  it('builds every extension query key prefix and level variant', () => {
    expect(extensionsQueryKeys.page()).toEqual(['extensions', 'page']);
    expect(extensionsQueryKeys.ui()).toEqual(['extensions', 'ui']);
    expect(extensionsQueryKeys.detail('p')).toEqual(['extensions', 'detail', 'p']);
    expect(extensionsQueryKeys.providerSettings('p')).toEqual(['extensions', 'settings', 'p']);
    expect(extensionsQueryKeys.activity('p')).toEqual(['extensions', 'activity', 'p']);
    expect(extensionsQueryKeys.activity('p', 'warn')).toEqual([
      'extensions',
      'activity',
      'p',
      'warn',
    ]);
    expect(extensionsQueryKeys.activity('p', 'summary')).toEqual([
      'extensions',
      'activity',
      'p',
      'summary',
    ]);
  });

  it('delegates install session and activity helpers to core', async () => {
    const initial = createExtensionInstallSession();
    expect(initial.step).toBe('idle');
    expect(transitionExtensionInstall(initial, { type: 'cancel' }).step).toBe('cancelled');
    expect(transitionExtensionInstall(initial, { type: 'installSucceeded' }).step).toBe('idle');
    // Unknown actions return the session unchanged (default branch).
    expect(transitionExtensionInstall(initial, { type: 'unknown' } as never)).toBe(initial);

    const { db } = await createSqlJsHarness();
    await recordExtensionLog(db, {
      providerId: 'p',
      level: 'error',
      code: 'extensions.test',
      message: 'Boom',
    });
    const listed = await fetchProviderActivity(db, 'p', 'error');
    expect(listed).toHaveLength(1);
    const summary = await fetchProviderActivitySummary(db, 'p');
    expect(summary.counts.errors).toBe(1);
    await clearProviderActivity(db, 'p');
    expect(await fetchProviderActivity(db, 'p')).toHaveLength(0);

    const prepared = await prepareManualProviderInstall('not-a-url', {
      fetch: async () => new Response('{}', { status: 200 }),
    });
    expect(prepared.ok).toBe(false);
    const confirmed = await confirmProviderInstall(db, initial);
    expect(confirmed).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.install.bad_state' },
    });
  });

  it('rejects detail/page reads and keeps settings helpers honest when the db fails', async () => {
    const failing = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    let selects = 0;
    const partial = {
      select() {
        selects += 1;
        if (selects === 1) throw new Error('db offline');
        return { from: () => ({ all: () => [] }) };
      },
    } as never;
    await expect(fetchExtensionsPage(partial)).rejects.toMatchObject({
      code: 'extensions.core.providers.list_failed',
    });
    await expect(
      fetchProviderDetail(failing, toExtensionInstallId('missing')),
    ).rejects.toMatchObject({
      code: 'extensions.core.providers.list_failed',
    });
    expect(await loadProviderSettings(failing, 'p')).toEqual({});
    const updated = await updateProviderSettings(failing, 'p', { enabled: false });
    expect(updated).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.providers.list_failed' },
    });
  });

  it('lists provider UI info sorted by name', async () => {
    const { db } = await createSqlJsHarness();
    const base = demoInstallMetadata();
    const zeta = {
      ...base,
      id: toExtensionInstallId('z-provider'),
      manifest: { ...base.manifest, id: toProviderId('z-provider'), name: 'Z provider' },
    };
    const alpha = {
      ...base,
      id: toExtensionInstallId('a-provider'),
      manifest: { ...base.manifest, id: toProviderId('a-provider'), name: 'A provider' },
    };
    await upsertInstalledExtension(db, zeta);
    await upsertInstalledExtension(db, alpha);
    const info = await fetchProviderUiInfo(db);
    expect(info.map((entry) => entry.name)).toEqual(['A provider', 'Z provider']);
    expect(info[0]?.capabilities).toBeDefined();
  });
});

describe('display, policy, settings draft and persistence edges', () => {
  it('falls back for unknown capability and permission keys', () => {
    const m = manifest({
      capabilities: { 'unknown.cap': true } as never,
      permissions: ['unknown.permission'] as never,
    });
    expect(buildCapabilityDisplay(m)[0]).toMatchObject({ key: 'unknown.cap', enabled: true });
    expect(buildPermissionDisplay(m)[0]).toMatchObject({ key: 'unknown.permission' });
  });

  it('detects desktop policy from the platform bridge and validates version edges', () => {
    const global = globalThis as { mangaversePlatform?: unknown };
    const previous = global.mangaversePlatform;
    try {
      global.mangaversePlatform = undefined;
      expect(currentExtensionInstallPolicy()).toEqual({ runtime: 'web' });
      global.mangaversePlatform = { getCapabilities: () => ({}), appVersion: '0.0.3' };
      expect(currentExtensionInstallPolicy()).toMatchObject({
        runtime: 'desktop',
        appVersion: '0.0.3',
      });
    } finally {
      global.mangaversePlatform = previous;
    }
    const base = manifest();
    expect(
      validateManifestInstallPolicy(base, {
        runtime: 'web',
        appVersion: '99999999999999999999',
      }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.policy.invalid_version' } });
    expect(
      validateManifestInstallPolicy(
        manifest({ compatibility: { platforms: ['web'], maxAppVersion: 'bad' } }),
        { runtime: 'web', appVersion: '1.0.0' },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.policy.invalid_version' } });
    const policy: ExtensionInstallPolicy = { runtime: 'web', appVersion: '1.0.0' };
    expect(validateManifestInstallPolicy(base, policy, 'not-a-url')).toMatchObject({ ok: false });
  });

  it('converts provider option values, previews inherit with all/only app choices, and saves every field', async () => {
    const draft = draftFromSettings({
      providerOptions: { count: 5 as unknown as string, bool: true as unknown as string },
      contentSelection: { kind: 'inherit' },
    });
    expect(draft.providerOptions).toEqual({ count: '5', bool: 'true' });

    const baseDraft = { ...emptyProviderSettingsDraft(), contentSelection: 'inherit' as const };
    expect(providerSettingsSelectionPreview(baseDraft, { kind: 'all' }, ['en'])).toMatchObject({
      languages: undefined,
      source: 'app',
    });
    expect(
      providerSettingsSelectionPreview(baseDraft, { kind: 'only', tags: ['en'] }, ['en']),
    ).toMatchObject({ languages: ['en'] });

    const m = manifest();
    const { db } = await createSqlJsHarness();
    const full = {
      enabled: false,
      contentSelection: { kind: 'inherit' as const },
      nsfwAllowed: true,
      includedTags: ['action'],
      excludedTags: ['horror'],
      contentRatingFilters: ['safe', 'suggestive'] as const,
      regionLocale: 'en-US',
      authStatePlaceholder: 'anonymous' as const,
      providerOptions: { quality: 'high' },
      rateLimitOverrideRpm: 30,
      defaultSort: 'popularity',
    };
    const saved = await saveProviderSettings(m, full, { db });
    expect(saved.ok).toBe(true);
    const read = await getProviderSettings(String(m.id), { db });
    expect(read).toMatchObject({ ok: true, value: full });

    const draftResult = settingsFromDraft(
      {
        ...emptyProviderSettingsDraft(),
        contentSelection: 'only',
        contentLanguages: 'en',
        nsfwAllowed: true,
        contentRatingFilters: ['safe'],
        includedTags: 'a',
        excludedTags: 'b',
        regionLocale: 'en-US',
        defaultSort: 'popular',
        rateLimitOverrideRpm: '30',
        providerOptions: { quality: ' high ' },
        authStatePlaceholder: 'session',
      },
      {
        languages: true,
        nsfw: true,
        ratings: true,
        tags: true,
        auth: true,
        rateLimit: true,
        regionLocales: ['en-US'],
        defaultSorts: ['popular'],
        providerOptionKeys: ['quality'],
      },
    );
    expect(draftResult.ok).toBe(true);
  });
});

describe('extension logs and trust store edges', () => {
  it('logs without details, tolerates malformed error details and uses default time', async () => {
    resetExtensionLogThrottle();
    const { db } = await createSqlJsHarness();
    await recordExtensionLog(db, {
      providerId: 'p',
      level: 'info',
      code: 'extensions.test',
      message: 'No details',
    });
    for (const details of [null, [], 'bad', { errno: 'E', address: true, retryAfterMs: null }]) {
      await recordProviderFailure(db, {
        providerId: 'p',
        operation: 'discover',
        error: { code: 'x', message: 'bad', details },
      });
    }
    await recordProviderFailure(db, {
      providerId: 'p',
      operation: 'pages',
      error: { code: 'p', message: 'page' },
      now: 0,
    });
    await recordProviderFailure(db, {
      providerId: 'p',
      operation: 'pages',
      error: { code: 'p2', message: 'page2' },
    });
    const entries = await listProviderActivity(db, 'p');
    expect(entries.length).toBeGreaterThanOrEqual(6);
  });

  it('loads empty/saved trust state and fills verification defaults', async () => {
    const { db } = await createSqlJsHarness();
    const empty = await loadCatalogTrustState(db);
    expect(empty).toMatchObject({ ok: true, value: emptyCatalogTrustState() });
    expect(await saveCatalogTrustState(db, { bogus: true } as never)).toMatchObject({ ok: false });
    const state = emptyCatalogTrustState();
    expect(await saveCatalogTrustState(db, state)).toMatchObject({ ok: true });
    expect(await loadCatalogTrustState(db)).toMatchObject({ ok: true });

    expect(await loadTrustStateFor({})).toMatchObject({ ok: true });
    expect(await saveTrustStateFor({}, state)).toMatchObject({ ok: true });
    const defaults = await verificationOptionsFor({}, state);
    if (!defaults.ok) throw new Error(defaults.error.message);
    expect(defaults.value.options.trustRoot).toBe(OFFICIAL_CATALOG_TRUST_ROOT);
    expect(Number.isFinite(defaults.value.options.nowMs)).toBe(true);
    expect(defaults.value.options).not.toHaveProperty('subtle');
    const explicit = await verificationOptionsFor({ now: () => 123, subtle: null }, state);
    expect(explicit).toMatchObject({ value: { options: { nowMs: 123, subtle: null } } });
  });
});

describe('recipe transport and health/update/confirm edges', () => {
  function v2Recipe(request: JsonObject, state?: JsonObject): JsonObject {
    const requestWithState = state !== undefined ? { ...request, state } : request;
    return {
      schemaVersion: 2,
      id: 'transport-edges',
      name: 'Transport edges',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          request: requestWithState,
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    };
  }

  it('mirrors param bounds, optional query/state slots and empty operations', () => {
    const parsed = validateRecipeDocument(
      v2Recipe({
        method: 'GET',
        url: 'https://api.example.com/search?a={a}&b={b}',
        params: {
          a: { type: 'string', minLength: 1, maxLength: 10, enum: ['x'] },
          b: { type: 'integer', min: 1, max: 5 },
        },
      }),
    );
    if (!parsed.ok) throw new Error(parsed.error.message);
    const policy = buildRecipeTransportPolicy(parsed.value);
    expect(policy?.operations.search).toMatchObject({
      params: {
        a: { minLength: 1, maxLength: 10, enum: ['x'] },
        b: { min: 1, max: 5 },
      },
      query: { a: {}, b: {} },
    });

    const plain = validateRecipeDocument(
      v2Recipe({ method: 'GET', url: 'https://api.example.com/search' }),
    );
    if (!plain.ok) throw new Error(plain.error.message);
    expect(buildRecipeTransportPolicy(plain.value)?.operations.search).not.toHaveProperty('query');

    const cookiesOnly = validateRecipeDocument(
      v2Recipe({ method: 'GET', url: 'https://api.example.com/search' }, { cookies: 'isolated' }),
    );
    if (!cookiesOnly.ok) throw new Error(cookiesOnly.error.message);
    expect(buildRecipeTransportPolicy(cookiesOnly.value)?.operations.search).toMatchObject({
      state: { cookies: 'isolated' },
    });
    const tokenOnly = validateRecipeDocument(
      v2Recipe(
        { method: 'GET', url: 'https://api.example.com/search' },
        { token: { slot: 'api', header: 'authorization', scheme: 'bearer' } },
      ),
    );
    if (!tokenOnly.ok) throw new Error(tokenOnly.error.message);
    expect(buildRecipeTransportPolicy(tokenOnly.value)?.operations.search).toMatchObject({
      state: { token: { slot: 'api', header: 'authorization', scheme: 'bearer' } },
    });

    const emptyOps = { ...plain.value, operations: {} } as unknown as typeof plain.value;
    expect(buildRecipeTransportPolicy(emptyOps)).toBeUndefined();
  });

  it('health check degrades with a plain-string probe failure', async () => {
    const { db: db2 } = await createSqlJsHarness();
    const healthy = demoInstallMetadata({
      id: toExtensionInstallId('healthy-provider'),
      manifest: {
        ...demoInstallMetadata().manifest,
        id: toProviderId('healthy-provider'),
        name: 'Healthy Provider',
      },
    });
    await upsertInstalledExtension(db2, healthy);
    const degraded = await runProviderHealthCheck(healthy.id, {
      db: db2,
      includeNetwork: true,
      runtimeAvailable: () => true,
      networkProbe: async () => {
        throw 'plain failure';
      },
    });
    expect(degraded.status).toBe('degraded');
    expect(degraded.checks.find((item) => item.id === 'network')?.reason).toBe(
      'Provider request failed.',
    );
  });

  it('update check covers missing provider, deps forwards, abort and remote policy refusal', async () => {
    const { db } = await createSqlJsHarness();
    const missing = await checkProviderUpdate(toExtensionInstallId('missing'), {
      db,
      fetch: async () => new Response('{}', { status: 200 }),
    });
    expect(missing).toMatchObject({ status: 'invalid', currentVersion: '' });

    const m = manifest({ id: toProviderId('update-edge') });
    const url = 'https://example.com/update-edge.json';
    const session = reviewedSession(m, url);
    const installed = await confirmExtensionInstall(session, { db });
    expect(installed.ok).toBe(true);
    const providerId = toExtensionInstallId(String(m.id));
    const controller = new AbortController();
    const cancelled = await checkProviderUpdate(providerId, {
      db,
      fetch: async () => new Response('{}', { status: 200 }),
      signal: controller.signal,
      timeoutMs: 1_000,
      policy: { runtime: 'web', appVersion: '0.0.1' },
      trustRoot: OFFICIAL_CATALOG_TRUST_ROOT,
      verificationNow: () => 123,
      subtle: null,
    });
    expect(cancelled.status).toBe('invalid');
    controller.abort();
    const aborted = await checkProviderUpdate(providerId, {
      db,
      fetch: async () => new Response('{}', { status: 200 }),
      signal: controller.signal,
    });
    expect(aborted.status).toBe('cancelled');

    const remoteRefused = await checkProviderUpdate(providerId, {
      db,
      fetch: async () =>
        new Response(
          JSON.stringify({
            ...m,
            version: '2.0.0',
            compatibility: { platforms: ['web'] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      policy: { runtime: 'desktop', appVersion: '0.0.3' },
    });
    expect(remoteRefused.status).toBe('invalid');

    const notInstalled = await applyProviderUpdate(
      toExtensionInstallId('missing'),
      { ...m, version: '2.0.0' },
      { db },
    );
    expect(notInstalled).toMatchObject({
      ok: false,
      error: { code: 'extensions.update.not_installed' },
    });
    const unreviewed = await applyProviderUpdate(providerId, { ...m, version: '2.0.0' }, { db });
    expect(unreviewed).toMatchObject({
      ok: false,
      error: { code: 'extensions.update.review_changed' },
    });
    const badVersion = await applyProviderUpdate(providerId, { ...m, version: '2.0' }, { db });
    expect(badVersion).toMatchObject({ ok: false, error: { code: 'extensions.update.not_newer' } });
  });

  it('confirm rejects bad state, changed review, invalid recipe, origin and recipe conflict', async () => {
    const { db } = await createSqlJsHarness();
    const idle = createExtensionInstallSession();
    expect(await confirmExtensionInstall(idle, { db })).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.install.bad_state' },
    });

    const m = manifest({ id: toProviderId('confirm-edge') });
    const url = 'https://example.com/confirm-edge.json';
    const session = reviewedSession(m, url);
    const tampered = { ...session, manifest: { ...session.manifest!, name: 'Changed' } };
    expect(await confirmExtensionInstall(tampered, { db })).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.install.review_changed' },
    });

    const badRecipe = manifest({
      id: toProviderId('confirm-recipe'),
      recipe: { schemaVersion: 1 } as never,
    });
    const signedSession = reviewedSession(badRecipe, 'https://example.com/confirm-recipe.json', {
      fake: true,
    });
    expect(await confirmExtensionInstall(signedSession, { db })).toMatchObject({ ok: false });

    const badOrigin = reviewedSession(m, 'chrome://bad');
    expect(await confirmExtensionInstall(badOrigin, { db })).toMatchObject({ ok: false });

    const registryBad = transitionSession(
      transitionSession(createExtensionInstallSession(), {
        type: 'startFromRegistryEntry',
        registryUrl: 'chrome://bad-registry',
        entryName: 'Entry',
        manifestUrl: url,
      }),
      {
        type: 'manifestFetched',
        manifest: m,
        preview: preview(m, url),
        source: {
          kind: 'registry',
          registryUrl: 'chrome://bad-registry',
          entryName: 'Entry',
          manifestUrl: url,
        },
      },
    );
    expect(await confirmExtensionInstall(registryBad, { db })).toMatchObject({ ok: false });

    const existing = demoInstallMetadata({
      id: toExtensionInstallId('confirm-conflict'),
      manifest: {
        ...demoInstallMetadata().manifest,
        id: toProviderId('confirm-conflict'),
        name: 'Conflict',
        recipe: { schemaVersion: 1, id: 'demo-recipe' } as never,
      },
    });
    await upsertInstalledExtension(db, existing);
    const conflict = reviewedSession(
      manifest({ id: toProviderId('confirm-conflict'), name: 'Conflict' }),
      'https://example.com/confirm-conflict.json',
    );
    expect(await confirmExtensionInstall(conflict, { db })).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.install.recipe_conflict' },
    });
  });
});
