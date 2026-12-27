import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex';
import type { ProviderNetworkRegistration } from '@app/platform';
import {
  createAppError,
  err,
  ok,
  providerAllowsHost,
  toExtensionInstallId,
  toProviderId,
  type ExtensionInstallMetadata,
} from '@app/shared';

const {
  listInstalledExtensions,
  upsertInstalledExtension,
  replaceProviders,
  revokeProvider,
  nextRevision,
  onFailure,
  state,
  registerInstalledRecipeProviders,
  policyMock,
} = vi.hoisted(() => ({
  listInstalledExtensions: vi.fn<() => Promise<ExtensionInstallMetadata[]>>(),
  upsertInstalledExtension: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  replaceProviders:
    vi.fn<
      (providers: readonly ProviderNetworkRegistration[], revision: number) => Promise<unknown>
    >(),
  revokeProvider: vi.fn<(providerId: string, revision: number) => Promise<unknown>>(),
  nextRevision: vi.fn<() => Promise<unknown>>(),
  onFailure: vi.fn<(error: unknown, input: { onRetry?: () => void }) => void>(),
  state: { desktop: false },
  registerInstalledRecipeProviders: vi.fn<(...args: unknown[]) => Promise<void>>(),
  policyMock: {
    validateManifestInstallPolicy: undefined as undefined | ((...a: unknown[]) => unknown),
    checkInstalledRecipe: undefined as undefined | ((...a: unknown[]) => unknown),
    buildRecipeTransportPolicy: undefined as undefined | ((...a: unknown[]) => unknown),
    validateRecipeDocument: undefined as undefined | ((...a: unknown[]) => unknown),
    loadInstallLifecycles: undefined as undefined | ((...a: unknown[]) => unknown),
  },
}));

vi.mock('@app/db/browser/extensions', () => ({
  listInstalledExtensions,
  upsertInstalledExtension,
}));

vi.mock('../../features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => state.desktop,
  createAppPlatformAdapter: () => ({
    providerNetwork: { replaceProviders, revokeProvider, nextRevision },
  }),
}));

vi.mock('../provider-registry.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, registerInstalledRecipeProviders };
});

vi.mock('@app/extensions/core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    checkInstalledRecipe: (...a: unknown[]) =>
      policyMock.checkInstalledRecipe?.(...a) ?? ok(undefined),
    buildRecipeTransportPolicy: (...a: unknown[]) =>
      policyMock.buildRecipeTransportPolicy?.(...a) ?? { built: true },
  };
});

vi.mock('@app/extensions/core/install-policy', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    validateManifestInstallPolicy: (...a: unknown[]) =>
      policyMock.validateManifestInstallPolicy?.(...a) ?? ok(undefined),
  };
});

vi.mock('@app/extensions/core/install-lifecycle', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    loadInstallLifecycles: (...a: unknown[]) =>
      policyMock.loadInstallLifecycles?.(...a) ?? Promise.resolve(ok(new Map())),
  };
});

vi.mock('@app/extensions-sdk/recipe/schema', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    validateRecipeDocument: (...a: unknown[]) =>
      policyMock.validateRecipeDocument?.(...a) ?? ok({ recipe: true }),
  };
});

vi.mock('../app-feedback.js', () => ({ feedback: { onFailure } }));

import { installFirstPartyProviders } from '../first-party-providers.js';
import {
  revokeProviderNetworkAccess,
  syncProviderNetworkAllowlist,
  syncProviderNetworkAllowlistReported,
} from '../provider-allowlist-sync.js';

const db = { id: 'fake-db' } as never;

function entry(overrides: Partial<ExtensionInstallMetadata> = {}): ExtensionInstallMetadata {
  return {
    id: toExtensionInstallId('mangadex'),
    manifest: MANGADEX_MANIFEST,
    sourceUrl: 'https://mangadex.org',
    installedVersion: MANGADEX_MANIFEST.version,
    enabled: true,
    installedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
    ...overrides,
  };
}

let store: ExtensionInstallMetadata[] = [];
let main = new Map<string, readonly string[]>();
let calls: { providers: readonly ProviderNetworkRegistration[]; revision: number }[] = [];

function applySnapshot(providers: readonly ProviderNetworkRegistration[]): void {
  main = new Map(providers.map((provider) => [provider.providerId, provider.domains]));
}

describe('provider allowlist sync', () => {
  beforeEach(() => {
    state.desktop = false;
    registerInstalledRecipeProviders.mockReset().mockResolvedValue(undefined);
    policyMock.validateManifestInstallPolicy = undefined;
    policyMock.checkInstalledRecipe = undefined;
    policyMock.buildRecipeTransportPolicy = undefined;
    policyMock.validateRecipeDocument = undefined;
    policyMock.loadInstallLifecycles = undefined;
    store = [];
    main = new Map();
    calls = [];
    nextRevision.mockReset();
    let revision = 0;
    nextRevision.mockImplementation(async () => ok(++revision));
    listInstalledExtensions.mockReset();
    listInstalledExtensions.mockImplementation(async () => store);
    upsertInstalledExtension.mockReset();
    upsertInstalledExtension.mockImplementation(
      async (_db: unknown, metadata: ExtensionInstallMetadata) => {
        store = [
          ...store.filter((current) => String(current.id) !== String(metadata.id)),
          metadata,
        ];
        return ok(undefined);
      },
    );
    replaceProviders.mockReset();
    replaceProviders.mockImplementation(async (providers, revision) => {
      calls.push({ providers, revision });
      applySnapshot(providers);
      return ok(undefined);
    });
    revokeProvider.mockReset();
    revokeProvider.mockImplementation(async (providerId) => {
      main.delete(providerId);
      return ok(undefined);
    });
    onFailure.mockReset();
  });

  it('Given a fresh bundled install and a stale transport entry, When the allowlist syncs, Then only MangaDex is registered with gateway approval', async () => {
    main = new Map([['stale', ['api.stale.example']]]);

    await installFirstPartyProviders(db);
    await syncProviderNetworkAllowlist(db);

    expect(main.has('stale')).toBe(false);
    expect(main.get('mangadex')).toEqual([
      'api.mangadex.org',
      'uploads.mangadex.org',
      '*.mangadex.network',
    ]);
    expect(calls.at(-1)?.providers).toEqual([
      {
        providerId: 'mangadex',
        domains: ['api.mangadex.org', 'uploads.mangadex.org', '*.mangadex.network'],
        approvedForWeb: true,
        gateway: { version: MANGADEX_MANIFEST.version },
      },
    ]);
  });

  it('keeps the signed recipe checksum separate from the reviewed Worker plan', async () => {
    const id = 'asurascans';
    const domains = ['api.asurascans.com'];
    const gateway = { version: '1.0.0', digest: 'a'.repeat(64), required: true };
    policyMock.loadInstallLifecycles = async () =>
      ok(new Map([[id, { refusal: null, webGateway: gateway }]]));
    store = [
      entry({
        id: toExtensionInstallId(id),
        checksum: 'b'.repeat(64),
        manifest: { ...MANGADEX_MANIFEST, id: toProviderId(id), network: { domains }, recipe: {} },
      }),
    ];
    await syncProviderNetworkAllowlist(db);
    expect(calls.at(-1)?.providers).toEqual([
      { providerId: id, domains, gateway, digest: 'b'.repeat(64), approvedForWeb: true },
    ]);
  });

  it('omits community domains on web even with legacy approval', async () => {
    store = [
      entry({
        id: toExtensionInstallId('comick-recipe'),
        manifest: {
          ...MANGADEX_MANIFEST,
          id: toProviderId('comick-recipe'),
          network: { domains: ['api.comick.dev', 'meo.comick.pictures'] },
          recipe: {},
          approvedForWeb: true,
        },
      }),
      entry({
        id: toExtensionInstallId('unapproved-recipe'),
        manifest: {
          ...MANGADEX_MANIFEST,
          id: toProviderId('unapproved-recipe'),
          network: { domains: ['api.example.test'] },
          recipe: {},
          approvedForWeb: undefined,
        },
      }),
    ];

    await syncProviderNetworkAllowlist(db);

    expect(calls.at(-1)?.providers).toEqual([]);
  });

  it('Given a failed sync, When the next sync runs, Then the failure rejects and the retry sends the same snapshot', async () => {
    store = [entry()];
    replaceProviders.mockResolvedValueOnce(
      err(createAppError({ code: 'platform.unexpected', message: 'main is unavailable' })),
    );

    await expect(syncProviderNetworkAllowlist(db)).rejects.toThrow('main is unavailable');
    expect(main.size).toBe(0);

    await syncProviderNetworkAllowlist(db);
    expect(main.get('mangadex')).toBeDefined();
    expect(replaceProviders).toHaveBeenCalledTimes(2);
  });

  it('Given overlapping syncs, When an older one is still in flight, Then only the newest snapshot lands last', async () => {
    store = [entry()];
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    replaceProviders.mockImplementationOnce(async (providers, revision) => {
      calls.push({ providers, revision });
      firstStarted();
      await firstGate;
      applySnapshot(providers);
      return ok(undefined);
    });

    const first = syncProviderNetworkAllowlist(db);
    await started;

    // The provider is disabled while the first (now stale) sync is still in flight.
    store = [];
    const second = syncProviderNetworkAllowlist(db);
    await Promise.resolve();

    expect(replaceProviders).toHaveBeenCalledTimes(1);
    releaseFirst();
    await Promise.all([first, second]);

    expect(calls).toHaveLength(2);
    expect(calls[1]?.providers).toEqual([]);
    expect(calls[1]?.revision).toBeGreaterThan(calls[0]?.revision ?? 0);
    expect(main.size).toBe(0);
  });

  it('Given a sync queued behind a revoke, When it runs, Then its revision is newer than the revoke', async () => {
    store = [entry()];
    const order: string[] = [];
    revokeProvider.mockImplementation(async (providerId, revision) => {
      order.push(`revoke:${revision}`);
      main.delete(providerId);
      return ok(undefined);
    });
    replaceProviders.mockImplementation(async (providers, revision) => {
      order.push(`replace:${revision}`);
      applySnapshot(providers);
      return ok(undefined);
    });

    const revoke = revokeProviderNetworkAccess('mangadex', async () => {
      order.push('commit');
    });
    const sync = syncProviderNetworkAllowlist(db);
    await Promise.all([revoke, sync]);

    const revokeRevision = Number(
      order.find((entry) => entry.startsWith('revoke:'))?.slice('revoke:'.length),
    );
    const replaceRevision = Number(
      order.find((entry) => entry.startsWith('replace:'))?.slice('replace:'.length),
    );
    expect(replaceRevision).toBeGreaterThan(revokeRevision);
    expect(order.indexOf('commit')).toBeLessThan(
      order.findIndex((entry) => entry.startsWith('replace:')),
    );
    expect(main.get('mangadex')).toBeDefined();
  });

  it('Given a renderer reload, When it syncs, Then main supplies a fresh revision', async () => {
    store = [entry()];
    await syncProviderNetworkAllowlist(db);
    await syncProviderNetworkAllowlist(db);

    expect(nextRevision).toHaveBeenCalledTimes(2);
    expect(calls[1]?.revision).toBeGreaterThan(calls[0]?.revision ?? 0);
  });

  it('Given a bundled manifest at the same version without domains, When the app starts, Then the stored manifest and allowlist gain them', async () => {
    const oldManifest = { ...MANGADEX_MANIFEST, version: '0.1.0', network: undefined };
    store = [entry({ manifest: oldManifest, installedVersion: '0.1.0' })];

    await installFirstPartyProviders(db);
    await syncProviderNetworkAllowlist(db);

    const stored = store.find((current) => String(current.id) === String(MANGADEX_MANIFEST.id));
    expect(stored).toBeDefined();
    expect(stored?.installedVersion).toBe(MANGADEX_MANIFEST.version);
    expect(stored?.manifest.network?.domains).toEqual(MANGADEX_MANIFEST.network?.domains);
    expect(providerAllowsHost(stored!.manifest, 'api.mangadex.org')).toBe(true);
    expect(providerAllowsHost(stored!.manifest, 'cmdxd98sb0x3yprd.mangadex.network')).toBe(true);
    expect(main.get('mangadex')).toEqual(MANGADEX_MANIFEST.network?.domains);
  });

  it('Given an allowed provider, When the revoke fails, Then the disable does not commit and the failure is visible', async () => {
    main = new Map([['mangadex', ['api.mangadex.org']]]);
    store = [entry()];
    const failure = err(
      createAppError({ code: 'platform.unexpected', message: 'main is unavailable' }),
    );
    revokeProvider.mockResolvedValueOnce(failure);
    const disable = vi.fn<() => Promise<void>>(async () => {
      store = [entry({ enabled: false })];
    });

    await expect(revokeProviderNetworkAccess('mangadex', disable)).rejects.toThrow(
      'main is unavailable',
    );
    // Nothing claims the provider is off while main may still let it through.
    expect(disable).not.toHaveBeenCalled();
    expect(store[0]?.enabled).toBe(true);

    await revokeProviderNetworkAccess('mangadex', disable);

    expect(main.has('mangadex')).toBe(false);
    expect(disable).toHaveBeenCalledOnce();
    expect(store[0]?.enabled).toBe(false);
  });

  it('Given a snapshot read before a disable, When it lands after the revoke, Then main fences it out', async () => {
    store = [entry()];
    const seen: number[] = [];
    replaceProviders.mockImplementation(async (providers, revision) => {
      seen.push(revision);
      calls.push({ providers, revision });
      applySnapshot(providers);
      return ok(undefined);
    });
    revokeProvider.mockImplementation(async (providerId, revision) => {
      seen.push(revision);
      main.delete(providerId);
      return ok(undefined);
    });

    const sync = syncProviderNetworkAllowlist(db);
    const revoke = revokeProviderNetworkAccess('mangadex', async () => {
      store = [entry({ enabled: false })];
    });
    await Promise.all([sync, revoke]);

    expect(seen[1]).toBeGreaterThan(seen[0] ?? Number.POSITIVE_INFINITY);
    expect(main.has('mangadex')).toBe(false);

    await syncProviderNetworkAllowlist(db);
    expect(main.has('mangadex')).toBe(false);
  });

  it('Given a failed sync after an install, When reported, Then the user sees it with a retry that succeeds', async () => {
    store = [entry()];
    replaceProviders.mockResolvedValueOnce(
      err(createAppError({ code: 'platform.unexpected', message: 'main is unavailable' })),
    );

    await syncProviderNetworkAllowlistReported(db);

    expect(main.size).toBe(0);
    expect(onFailure).toHaveBeenCalledOnce();
    const retry = onFailure.mock.calls[0]?.[1].onRetry;
    expect(retry).toBeTypeOf('function');

    retry?.();
    await syncProviderNetworkAllowlist(db);
    expect(main.get('mangadex')).toBeDefined();
  });
});

describe('provider allowlist sync desktop and failure branches', () => {
  beforeEach(() => {
    state.desktop = false;
    registerInstalledRecipeProviders.mockReset().mockResolvedValue(undefined);
    policyMock.validateManifestInstallPolicy = undefined;
    policyMock.checkInstalledRecipe = undefined;
    policyMock.buildRecipeTransportPolicy = undefined;
    policyMock.validateRecipeDocument = undefined;
    store = [];
    main = new Map();
    calls = [];
    nextRevision.mockReset();
    let revision = 0;
    nextRevision.mockImplementation(async () => ok(++revision));
    listInstalledExtensions.mockReset();
    listInstalledExtensions.mockImplementation(async () => store);
    upsertInstalledExtension.mockReset();
    replaceProviders.mockReset();
    replaceProviders.mockImplementation(async (providers, revision) => {
      calls.push({ providers, revision });
      main = new Map(providers.map((provider) => [provider.providerId, provider.domains]));
      return ok(undefined);
    });
    revokeProvider.mockReset();
    revokeProvider.mockImplementation(async (providerId) => {
      main.delete(providerId);
      return ok(undefined);
    });
    onFailure.mockReset();
  });

  it('rejects when the transport cannot assign a revision and keeps the queue usable', async () => {
    nextRevision.mockResolvedValueOnce(
      err(createAppError({ code: 'platform.unexpected', message: 'no revision' })),
    );
    await expect(syncProviderNetworkAllowlist(db)).rejects.toThrow('no revision');
    expect(replaceProviders).not.toHaveBeenCalled();

    nextRevision.mockResolvedValueOnce(
      err(createAppError({ code: 'platform.unexpected', message: 'no revision' })),
    );
    await expect(revokeProviderNetworkAccess('mangadex', async () => {})).rejects.toThrow(
      'no revision',
    );

    store = [entry()];
    await syncProviderNetworkAllowlist(db);
    expect(main.get('mangadex')).toBeDefined();
  });

  it('on desktop keeps bundled providers, filters policy and recipe failures, and attaches recipe transport', async () => {
    state.desktop = true;
    const community = (id: string, overrides: Record<string, unknown> = {}) =>
      entry({
        id: toExtensionInstallId(id),
        manifest: {
          ...MANGADEX_MANIFEST,
          id: toProviderId(id),
          network: { domains: [`api.${id}.test`] },
          recipe: { id },
          version: '2.0.0',
          checksum: undefined,
          ...overrides,
        },
        manifestUrl: `https://example.test/${id}.json`,
        checksum: `checksum-${id}`,
      });
    store = [
      entry(),
      entry({ id: toExtensionInstallId('disabled'), enabled: false }),
      community('policy-fail'),
      community('recipe-fail'),
      community('recipe-ok'),
      community('no-domains', { network: { domains: [] } }),
      community('no-network', { network: undefined }),
      community('bad-recipe-doc'),
    ];
    policyMock.validateManifestInstallPolicy = (manifest: unknown) =>
      (manifest as { id?: string }).id === 'policy-fail'
        ? err(createAppError({ code: 'extensions.invalid-manifest', message: 'bad policy' }))
        : ok(undefined);
    policyMock.checkInstalledRecipe = (install: unknown) =>
      String((install as { manifest: { id: string } }).manifest.id) === 'recipe-fail'
        ? err(createAppError({ code: 'extensions.invalid-recipe', message: 'bad recipe' }))
        : ok(undefined);
    policyMock.validateRecipeDocument = (recipe: unknown) =>
      (recipe as { id?: string }).id === 'bad-recipe-doc'
        ? err(createAppError({ code: 'extensions.invalid-recipe', message: 'bad doc' }))
        : ok({ recipe: true });
    policyMock.buildRecipeTransportPolicy = () => ({ allow: ['api'] });

    await syncProviderNetworkAllowlist(db);

    const snapshot = calls.at(-1)?.providers ?? [];
    expect(snapshot).toEqual([
      {
        providerId: 'mangadex',
        domains: MANGADEX_MANIFEST.network?.domains,
        approvedForWeb: true,
        gateway: { version: MANGADEX_MANIFEST.version },
      },
      {
        providerId: 'recipe-ok',
        domains: ['api.recipe-ok.test'],
        approvedForWeb: false,
        digest: 'checksum-recipe-ok',
        transport: { allow: ['api'] },
      },
      {
        providerId: 'bad-recipe-doc',
        domains: ['api.bad-recipe-doc.test'],
        approvedForWeb: false,
        digest: 'checksum-bad-recipe-doc',
      },
    ]);
    expect(registerInstalledRecipeProviders).toHaveBeenCalledWith(db, store);
  });

  it('omits digest when neither install nor manifest has one and skips desktop registration on replace failure', async () => {
    state.desktop = true;
    store = [
      entry({
        id: toExtensionInstallId('no-digest'),
        manifest: {
          ...MANGADEX_MANIFEST,
          id: toProviderId('no-digest'),
          network: { domains: ['api.no-digest.test'] },
          checksum: undefined,
          recipe: undefined,
        },
        manifestUrl: 'https://example.test/no-digest.json',
        checksum: undefined,
      }),
    ];
    policyMock.validateManifestInstallPolicy = () => ok(undefined);
    await syncProviderNetworkAllowlist(db);
    expect(calls.at(-1)?.providers).toEqual([
      {
        providerId: 'no-digest',
        domains: ['api.no-digest.test'],
        approvedForWeb: false,
      },
    ]);
    expect(registerInstalledRecipeProviders).toHaveBeenCalledTimes(1);

    replaceProviders.mockResolvedValueOnce(
      err(createAppError({ code: 'platform.unexpected', message: 'replace failed' })),
    );
    await expect(syncProviderNetworkAllowlist(db)).rejects.toThrow('replace failed');
    expect(registerInstalledRecipeProviders).toHaveBeenCalledTimes(1);
  });

  it('Given only bundled providers installed, When the allowlist syncs, Then recipe policy and schema validators are never called', async () => {
    store = [entry()];
    const checkInstalledRecipe = vi.fn<() => unknown>(() => ok(undefined));
    const buildRecipeTransportPolicy = vi.fn<() => unknown>(() => ({ built: true }));
    const validateRecipeDocument = vi.fn<() => unknown>(() => ok({ recipe: true }));
    policyMock.checkInstalledRecipe = checkInstalledRecipe;
    policyMock.buildRecipeTransportPolicy = buildRecipeTransportPolicy;
    policyMock.validateRecipeDocument = validateRecipeDocument;

    await syncProviderNetworkAllowlist(db);

    expect(checkInstalledRecipe).not.toHaveBeenCalled();
    expect(buildRecipeTransportPolicy).not.toHaveBeenCalled();
    expect(validateRecipeDocument).not.toHaveBeenCalled();
  });

  it('reports successful retry toast flow only when a sync fails', async () => {
    store = [entry()];
    await syncProviderNetworkAllowlistReported(db);
    expect(onFailure).not.toHaveBeenCalled();

    replaceProviders.mockResolvedValueOnce(
      err(createAppError({ code: 'platform.unexpected', message: 'offline' })),
    );
    await syncProviderNetworkAllowlistReported(db);
    expect(onFailure).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ source: 'provider-allowlist.sync' }),
    );
  });
});
