// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExtensionsModule from '@app/extensions';
import { toMangaId, toProviderId } from '@app/shared';

const mocks = vi.hoisted(() => ({
  getMangaIdentity: vi.fn<(...args: never[]) => Promise<unknown>>(),
  listInstalledExtensions: vi.fn<(...args: never[]) => Promise<unknown>>(),
  loadProviderSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  recordProviderFailure: vi.fn<(...args: never[]) => Promise<void>>(),
  getProviderBinding: vi.fn<(...args: never[]) => unknown>(),
  currentProviderRefusal: vi.fn<(...args: never[]) => Promise<unknown>>(),
  reportBackgroundProviderFailure: vi.fn<(...args: never[]) => void>(),
  markProviderReachable: vi.fn<(providerId: string) => void>(),
  recordSourceSuccess: vi.fn<(...args: never[]) => Promise<void>>(async () => {}),
  recordSourceFailure: vi.fn<(...args: never[]) => Promise<void>>(async () => {}),
}));

vi.mock('@app/db/browser', () => ({
  getMangaIdentity: mocks.getMangaIdentity,
  listInstalledExtensions: mocks.listInstalledExtensions,
}));

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return {
    ...actual,
    loadProviderSettings: mocks.loadProviderSettings,
    recordProviderFailure: mocks.recordProviderFailure,
    recordSourceSuccess: mocks.recordSourceSuccess,
    recordSourceFailure: mocks.recordSourceFailure,
  };
});

vi.mock('../provider-registry.js', () => ({
  getProviderBinding: mocks.getProviderBinding,
  currentProviderRefusal: mocks.currentProviderRefusal,
}));

vi.mock('../provider-failure-report.js', () => ({
  reportBackgroundProviderFailure: mocks.reportBackgroundProviderFailure,
}));

vi.mock('../provider-reachability.js', () => ({
  markProviderReachable: mocks.markProviderReachable,
}));

import { createLibraryUpdateProviderResolver } from '../library-update-provider.js';

const db = { id: 'fake-db' } as never;
const MANGA_ID = toMangaId('manga-1');

function installedEntry(overrides: Record<string, unknown> = {}) {
  return {
    manifest: {
      id: toProviderId('fake'),
      name: 'Fake Source',
      capabilities: { 'metadata.chapters': true },
      capabilityDetails: [{ key: 'metadata.chapters', rateLimitRpm: 30 }],
    },
    enabled: true,
    ...overrides,
  };
}

function makeProvider(overrides: Record<string, unknown> = {}) {
  return {
    getChapters: vi.fn<() => Promise<unknown>>(async () => [
      { id: 'rpc-1', title: 'One', index: 1, publishedAt: '2026-01-01' },
      { id: 'rpc-2', title: 'Two', index: 2 },
    ]),
    ...overrides,
  };
}

let provider: ReturnType<typeof makeProvider>;

beforeEach(() => {
  provider = makeProvider();
  mocks.getMangaIdentity.mockReset().mockResolvedValue(undefined);
  mocks.listInstalledExtensions.mockReset().mockResolvedValue([installedEntry()]);
  mocks.loadProviderSettings.mockReset().mockResolvedValue({});
  mocks.recordProviderFailure.mockReset().mockResolvedValue(undefined);
  mocks.getProviderBinding.mockReset().mockReturnValue({
    createProvider: () => provider,
    toChapter: (_providerMangaId: string, chapter: { id: string }) => ({
      id: `app-${chapter.id}`,
    }),
  });
  mocks.currentProviderRefusal.mockReset().mockResolvedValue(null);
  mocks.reportBackgroundProviderFailure.mockReset();
  mocks.markProviderReachable.mockReset();
});

describe('createLibraryUpdateProviderResolver availability', () => {
  it('not installed providers are unavailable without touching runtime or settings', async () => {
    mocks.listInstalledExtensions.mockResolvedValue([]);
    const resolve = createLibraryUpdateProviderResolver(db);

    await expect(resolve(toProviderId('fake'))).resolves.toEqual({
      status: 'unavailable',
      reason: 'Provider is not installed.',
    });
    expect(mocks.getProviderBinding).not.toHaveBeenCalled();
    expect(mocks.loadProviderSettings).not.toHaveBeenCalled();
  });

  it('a disabled provider is unavailable', async () => {
    mocks.listInstalledExtensions.mockResolvedValue([installedEntry({ enabled: false })]);
    const resolve = createLibraryUpdateProviderResolver(db);

    await expect(resolve(toProviderId('fake'))).resolves.toEqual({
      status: 'unavailable',
      reason: 'Provider is disabled.',
    });
  });

  it('a provider without the chapters capability is unavailable', async () => {
    mocks.listInstalledExtensions.mockResolvedValue([
      installedEntry({
        manifest: {
          id: toProviderId('fake'),
          name: 'Fake Source',
          capabilities: {},
        },
      }),
    ]);
    const resolve = createLibraryUpdateProviderResolver(db);

    await expect(resolve(toProviderId('fake'))).resolves.toEqual({
      status: 'unavailable',
      reason: 'Provider does not expose chapter lists.',
    });
    expect(mocks.getProviderBinding).not.toHaveBeenCalled();
  });

  it('a held or revoked provider (S15) is unavailable with its refusal and never builds a runtime', async () => {
    const createProvider = vi.fn<() => unknown>(() => provider);
    mocks.getProviderBinding.mockReturnValue({ createProvider });
    mocks.currentProviderRefusal.mockResolvedValue({
      code: 'extensions.install.held',
      message: 'This unsigned provider is on hold.',
    });
    const resolve = createLibraryUpdateProviderResolver(db);

    await expect(resolve(toProviderId('fake'))).resolves.toEqual({
      status: 'unavailable',
      reason: 'This unsigned provider is on hold.',
    });
    expect(createProvider).not.toHaveBeenCalled();
  });

  it('a missing runtime binding is unavailable', async () => {
    mocks.getProviderBinding.mockReturnValue(null);
    const resolve = createLibraryUpdateProviderResolver(db);

    await expect(resolve(toProviderId('fake'))).resolves.toEqual({
      status: 'unavailable',
      reason: 'Provider runtime is not available.',
    });
  });

  it('a runtime without getChapters is unavailable with the capability reason', async () => {
    provider = makeProvider({ getChapters: undefined });
    const resolve = createLibraryUpdateProviderResolver(db);

    await expect(resolve(toProviderId('fake'))).resolves.toEqual({
      status: 'unavailable',
      reason: 'Provider does not expose chapter lists.',
    });
    expect(mocks.loadProviderSettings).not.toHaveBeenCalled();
  });

  it('a zero (or negative) rate limit override is unavailable', async () => {
    const resolve = createLibraryUpdateProviderResolver(db);
    mocks.loadProviderSettings.mockResolvedValue({ rateLimitOverrideRpm: 0 });
    await expect(resolve(toProviderId('fake'))).resolves.toEqual({
      status: 'unavailable',
      reason: 'Provider rate limit is set to zero.',
    });

    const resolving = createLibraryUpdateProviderResolver(db);
    mocks.loadProviderSettings.mockResolvedValue({ rateLimitOverrideRpm: -5 });
    await expect(resolving(toProviderId('fake'))).resolves.toEqual({
      status: 'unavailable',
      reason: 'Provider rate limit is set to zero.',
    });
  });

  it('the install table is read once across resolutions', async () => {
    const resolve = createLibraryUpdateProviderResolver(db);

    await resolve(toProviderId('fake'));
    await resolve(toProviderId('fake'));
    await resolve(toProviderId('other'));

    expect(mocks.listInstalledExtensions).toHaveBeenCalledTimes(1);
    expect(mocks.listInstalledExtensions).toHaveBeenCalledWith(db);
  });
});

describe('content selection at run time', () => {
  const NO_MATCH = {
    status: 'unavailable',
    reason: 'No chapters match the selected content languages for this provider.',
  };

  beforeEach(() => {
    mocks.listInstalledExtensions.mockResolvedValue([
      installedEntry({ manifest: { ...installedEntry().manifest, languages: ['en'] } }),
    ]);
  });

  it('resolves selection again whenever the queue resolves a title', async () => {
    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['en'] },
    });
    const resolve = createLibraryUpdateProviderResolver(db);
    await expect(resolve(toProviderId('fake'), MANGA_ID)).resolves.toMatchObject({
      status: 'available',
    });

    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
    });
    await expect(resolve(toProviderId('fake'), MANGA_ID)).resolves.toEqual(NO_MATCH);
    expect(mocks.loadProviderSettings).toHaveBeenCalledTimes(2);
    expect(provider.getChapters).not.toHaveBeenCalled();
  });

  it('Given settings that match no source language, Then only a title without its own matching choice is refused', async () => {
    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
    });
    const resolve = createLibraryUpdateProviderResolver(db);
    // Without a title the source stays usable: some title may read a language it has.
    await expect(resolve(toProviderId('fake'))).resolves.toMatchObject({ status: 'available' });
    await expect(resolve(toProviderId('fake'), MANGA_ID)).resolves.toEqual(NO_MATCH);

    mocks.getMangaIdentity.mockResolvedValue({ chapterSelection: { kind: 'only', tags: ['en'] } });
    const outcome = await resolve(toProviderId('fake'), MANGA_ID);
    if (outcome.status !== 'available') throw new Error('expected available');
    await outcome.provider.listChapters('remote-1', { signal: new AbortController().signal });
    expect(provider.getChapters).toHaveBeenCalledWith(
      expect.objectContaining({ contentSelection: { kind: 'only', tags: ['en'] } }),
      'remote-1',
    );
  });

  it('Given a title language the source does not declare, Then the title is refused with a reason', async () => {
    mocks.loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['en'] },
    });
    mocks.getMangaIdentity.mockResolvedValue({ chapterSelection: { kind: 'only', tags: ['ko'] } });
    const resolve = createLibraryUpdateProviderResolver(db);
    await expect(resolve(toProviderId('fake'), MANGA_ID)).resolves.toEqual(NO_MATCH);
  });
});

describe('rate budget', () => {
  it('an override wins and the interval rounds up', async () => {
    mocks.loadProviderSettings.mockResolvedValue({ rateLimitOverrideRpm: 7 });
    const resolve = createLibraryUpdateProviderResolver(db);

    const outcome = await resolve(toProviderId('fake'));

    expect(outcome.status).toBe('available');
    if (outcome.status !== 'available') return;
    expect(outcome.provider.requestIntervalMs).toBe(Math.ceil(60_000 / 7));
  });

  it('falls back to the declared chapters budget', async () => {
    const resolve = createLibraryUpdateProviderResolver(db);

    const outcome = await resolve(toProviderId('fake'));

    expect(outcome.status).toBe('available');
    if (outcome.status !== 'available') return;
    expect(outcome.provider.requestIntervalMs).toBe(2000);
  });

  it('falls back to the network budget, then to the calm default', async () => {
    mocks.listInstalledExtensions.mockResolvedValue([
      installedEntry({
        manifest: {
          id: toProviderId('fake'),
          name: 'Fake Source',
          capabilities: { 'metadata.chapters': true },
          capabilityDetails: [{ key: 'ops.officialApi', rateLimitRpm: 120 }],
        },
      }),
    ]);
    let resolve = createLibraryUpdateProviderResolver(db);
    let outcome = await resolve(toProviderId('fake'));
    expect(outcome.status).toBe('available');
    expect(
      (outcome as { provider: { requestIntervalMs: number } }).provider.requestIntervalMs,
    ).toBe(500);

    mocks.listInstalledExtensions.mockResolvedValue([
      installedEntry({
        manifest: {
          id: toProviderId('fake'),
          name: 'Fake Source',
          capabilities: { 'metadata.chapters': true },
        },
      }),
    ]);
    resolve = createLibraryUpdateProviderResolver(db);
    outcome = await resolve(toProviderId('fake'));
    expect(outcome.status).toBe('available');
    expect(
      (outcome as { provider: { requestIntervalMs: number } }).provider.requestIntervalMs,
    ).toBe(1000);
  });
});

describe('listChapters', () => {
  it('maps chapters, forwards releaseId, marks reachable, and omits absent optional fields', async () => {
    provider.getChapters = vi.fn<() => Promise<unknown>>(async () => [
      {
        id: 'series/chapter-1',
        releaseId: 'asura-rel-1',
        title: 'One',
        index: 1,
        publishedAt: '2026-01-01',
      },
      { id: 'rpc-2', title: 'Two', index: 2 },
    ]);
    const resolve = createLibraryUpdateProviderResolver(db);
    const outcome = await resolve(toProviderId('fake'));
    if (outcome.status !== 'available') throw new Error('expected available');
    const signal = new AbortController().signal;

    const chapters = await outcome.provider.listChapters('remote-1' as never, {
      signal,
    });

    expect(provider.getChapters).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'fake',
        settings: { nsfwAllowed: false },
        signal,
        manifest: expect.objectContaining({ name: 'Fake Source' }),
      }),
      'remote-1',
    );
    expect(chapters).toEqual([
      {
        id: 'series/chapter-1',
        releaseId: 'asura-rel-1',
        appChapterId: 'app-series/chapter-1',
        title: 'One',
        index: 1,
        publishedAt: '2026-01-01',
      },
      { id: 'rpc-2', appChapterId: 'app-rpc-2', title: 'Two', index: 2 },
    ]);
    expect(chapters[1]).not.toHaveProperty('publishedAt');
    expect(chapters[1]).not.toHaveProperty('releaseId');
    expect(mocks.markProviderReachable).toHaveBeenCalledWith('fake');
    expect(mocks.recordSourceSuccess).toHaveBeenCalledWith(db, 'fake');
  });

  it("Given the gateway's old copy, Then the source gets no success", async () => {
    mocks.recordSourceSuccess.mockClear();
    provider.getChapters = vi.fn<(ctx: { onAnswerAge: (ageMs: number) => void }) => unknown>(
      async (ctx) => {
        ctx.onAnswerAge(60_000);
        return [];
      },
    ) as never;
    const outcome = await createLibraryUpdateProviderResolver(db)(toProviderId('fake'));
    if (outcome.status !== 'available') throw new Error('expected available');
    const { signal } = new AbortController();
    expect(await outcome.provider.listChapters('remote-1' as never, { signal })).toEqual([]);
    await Promise.resolve();
    expect(mocks.recordSourceSuccess).not.toHaveBeenCalled();
  });

  it("Given a title read in its own language, Then the check asks for that language and keeps each chapter's", async () => {
    mocks.listInstalledExtensions.mockResolvedValue([
      installedEntry({ manifest: { ...installedEntry().manifest, languages: ['en', 'es'] } }),
    ]);
    provider.getChapters = vi.fn<() => Promise<unknown>>(async () => [
      { id: 'rpc-1', title: 'Uno', index: 1, language: 'es' },
    ]);
    mocks.getMangaIdentity.mockResolvedValue({ chapterSelection: { kind: 'only', tags: ['es'] } });
    const outcome = await createLibraryUpdateProviderResolver(db)(toProviderId('fake'), MANGA_ID);
    if (outcome.status !== 'available') throw new Error('expected available');

    const { signal } = new AbortController();
    expect(await outcome.provider.listChapters('remote-1' as never, { signal })).toEqual([
      { id: 'rpc-1', appChapterId: 'app-rpc-1', title: 'Uno', index: 1, language: 'es' },
    ]);
    expect(provider.getChapters).toHaveBeenCalledWith(
      expect.objectContaining({ contentSelection: { kind: 'only', tags: ['es'] } }),
      'remote-1',
    );
  });

  it('a failure records, reports in the background, and rethrows the original error', async () => {
    const failure = new Error('upstream exploded');
    provider.getChapters = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    const resolve = createLibraryUpdateProviderResolver(db);
    const outcome = await resolve(toProviderId('fake'));
    if (outcome.status !== 'available') throw new Error('expected available');
    const signal = new AbortController().signal;

    await expect(outcome.provider.listChapters('remote-1' as never, { signal })).rejects.toBe(
      failure,
    );
    expect(mocks.recordProviderFailure).toHaveBeenCalledWith(db, {
      providerId: 'fake',
      operation: 'chapters',
      error: failure,
      signal,
    });
    expect(mocks.recordSourceFailure).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ providerId: 'fake', operation: 'chapters', error: failure }),
    );
    expect(mocks.reportBackgroundProviderFailure).toHaveBeenCalledWith({
      providerId: 'fake',
      providerName: 'Fake Source',
      error: failure,
    });
    expect(mocks.markProviderReachable).not.toHaveBeenCalled();
  });

  it('Given app explicit content off, Then provider explicit settings are ceiling-gated', async () => {
    mocks.loadProviderSettings.mockResolvedValue({
      rateLimitOverrideRpm: 30,
      nsfwAllowed: true,
      contentRatingFilters: ['safe', 'suggestive', 'explicit'],
    });
    const resolve = createLibraryUpdateProviderResolver(db, false);
    const outcome = await resolve(toProviderId('fake'));
    if (outcome.status !== 'available') throw new Error('expected available');
    await outcome.provider.listChapters('remote-1' as never, {
      signal: new AbortController().signal,
    });

    expect(provider.getChapters).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: {
          rateLimitOverrideRpm: 30,
          nsfwAllowed: false,
          contentRatingFilters: ['safe', 'suggestive'],
        },
      }),
      'remote-1',
    );
  });

  it('Given app explicit content on, Then provider explicit settings pass through', async () => {
    const stored = {
      rateLimitOverrideRpm: 30,
      nsfwAllowed: true,
      contentRatingFilters: ['safe', 'explicit'],
    };
    mocks.loadProviderSettings.mockResolvedValue(stored);
    const resolve = createLibraryUpdateProviderResolver(db, true);
    const outcome = await resolve(toProviderId('fake'));
    if (outcome.status !== 'available') throw new Error('expected available');
    await outcome.provider.listChapters('remote-1' as never, {
      signal: new AbortController().signal,
    });

    expect(provider.getChapters).toHaveBeenCalledWith(
      expect.objectContaining({ settings: stored }),
      'remote-1',
    );
  });

  it('a failure without a signal records none', async () => {
    provider.getChapters = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('boom');
    });
    const resolve = createLibraryUpdateProviderResolver(db);
    const outcome = await resolve(toProviderId('fake'));
    if (outcome.status !== 'available') throw new Error('expected available');

    await expect(outcome.provider.listChapters('remote-1' as never, {} as never)).rejects.toThrow(
      'boom',
    );

    const call = mocks.recordProviderFailure.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(call).not.toHaveProperty('signal');
  });
});
