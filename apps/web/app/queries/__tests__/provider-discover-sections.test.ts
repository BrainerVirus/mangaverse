import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDrizzleDb } from '@app/db/browser';
import { activateLocale } from '@/i18n/runtime';

const mocks = vi.hoisted(() => ({
  bindings: [] as unknown[],
  resolveInstalledProvider: vi.fn<(...args: never[]) => Promise<unknown>>(),
  loadProviderSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  loadProviderCallSelection: vi.fn<(...args: never[]) => Promise<unknown>>(),
  recordProviderFailure: vi.fn<(...args: never[]) => Promise<void>>(),
  markProviderReachable: vi.fn<(providerId: string) => void>(),
}));

vi.mock('../../lib/provider-registry.js', () => ({
  listProviderBindings: () => mocks.bindings,
  resolveInstalledProvider: mocks.resolveInstalledProvider,
  readInstalledExtensions: vi.fn<() => Promise<unknown>>(async () => []),
  resolveInstalledProviderFrom: () => null,
}));

vi.mock('@app/extensions', () => ({
  loadProviderSettings: mocks.loadProviderSettings,
  applyExplicitContentGate: (settings: unknown, explicit: unknown) => ({
    ...(settings as Record<string, unknown>),
    gatedWith: explicit,
  }),
  recordProviderFailure: mocks.recordProviderFailure,
}));

vi.mock('../../lib/provider-reachability.js', () => ({
  markProviderReachable: mocks.markProviderReachable,
}));

vi.mock('../../lib/provider-selection.js', () => ({
  loadProviderCallSelection: mocks.loadProviderCallSelection,
}));

import {
  fetchProviderSectionPage,
  fetchProviderSectionPreview,
  getEnabledSections,
  getSectionTitle,
  localizeSectionTitle,
} from '../provider-discover.js';
import type { ProviderAppBinding } from '../../lib/provider-registry.js';

const db = { id: 'fake-db' } as AppDrizzleDb;

function makeBinding(overrides: Record<string, unknown> = {}) {
  return {
    providerId: 'fake',
    sections: [
      { id: 'latest', title: 'Latest', capability: 'discovery.latest', browse: 'browseLatest' },
      { id: 'popular', title: 'Popular', capability: 'discovery.popular', browse: 'browsePopular' },
    ],
    toSearchIdentities: (items: readonly unknown[]) => items,
    ...overrides,
  };
}

function makeProvider(overrides: Record<string, unknown> = {}) {
  return {
    manifest: { id: 'fake', name: 'Fake', capabilities: { 'discovery.latest': true } },
    browseLatest: vi.fn<() => Promise<unknown>>(async () => ({
      items: Array.from({ length: 30 }, (_, index) => ({ id: `item-${index}` })),
      hasMore: true,
    })),
    ...overrides,
  };
}

const binding = makeBinding() as unknown as ProviderAppBinding;
let provider: ReturnType<typeof makeProvider>;

beforeEach(() => {
  provider = makeProvider();
  mocks.bindings = [binding];
  mocks.resolveInstalledProvider.mockReset().mockResolvedValue(provider);
  mocks.loadProviderSettings.mockReset().mockResolvedValue({ lang: 'en' });
  mocks.loadProviderCallSelection.mockReset().mockResolvedValue({
    contentSelection: { kind: 'all' },
    resolution: {
      selection: { kind: 'all' },
      source: 'app',
      languages: undefined,
      noMatch: false,
      available: ['en'],
    },
  });
  mocks.recordProviderFailure.mockReset().mockResolvedValue(undefined);
  mocks.markProviderReachable.mockReset();
});

afterEach(async () => {
  await activateLocale('en');
});

describe('section metadata helpers', () => {
  function callSelection(tags: readonly string[] | 'all') {
    return {
      contentSelection: tags === 'all' ? { kind: 'all' } : { kind: 'only', tags },
      resolution: {
        selection: tags === 'all' ? { kind: 'all' } : { kind: 'only', tags },
        source: 'app',
        languages: tags === 'all' ? undefined : tags,
        noMatch: false,
        available: ['en', 'es', 'es-419'],
      },
    };
  }

  it('Given a required-language section, Then it is offered only for an explicit selection covering that language', () => {
    const curatedBinding = makeBinding({
      sections: [
        ...makeBinding().sections,
        {
          id: 'spanish-webtoons',
          title: 'Spanish webtoons',
          capability: 'discovery.browse',
          browse: 'browseSpanishWebtoons',
          requiresLanguage: 'es',
        },
      ],
    }) as unknown as ProviderAppBinding;
    const capabilities = {
      'discovery.latest': true,
      'discovery.popular': true,
      'discovery.browse': true,
    };
    const idsFor = (tags: readonly string[] | 'all') =>
      getEnabledSections(curatedBinding, capabilities, callSelection(tags)).map(
        (section) => section.id,
      );

    expect(idsFor('all')).not.toContain('spanish-webtoons');
    expect(idsFor(['en'])).not.toContain('spanish-webtoons');
    expect(idsFor(['es'])).toContain('spanish-webtoons');
    expect(idsFor(['es-419'])).toContain('spanish-webtoons');
    // Without a supplied selection the capability list stays backward-compatible.
    expect(getEnabledSections(curatedBinding, capabilities).map((section) => section.id)).toContain(
      'spanish-webtoons',
    );
  });

  it('finds a section title by id and returns null for an unknown section', () => {
    expect(getSectionTitle(binding, 'popular')).toBe('Popular');
    expect(getSectionTitle(binding, 'nope')).toBeNull();
  });

  it('localizes known section ids from the catalog and leaves unknown provider titles untouched', async () => {
    expect(localizeSectionTitle('latest', 'Provider latest')).toBe('Latest updates');
    expect(localizeSectionTitle('trending', 'Provider trending')).toBe('Trending this month');
    expect(localizeSectionTitle('popular', 'Provider popular')).toBe('Popular');
    expect(localizeSectionTitle('recent', 'Provider recent')).toBe('Recently added');
    expect(localizeSectionTitle('top-rated', 'Provider top rated')).toBe('Top rated');
    expect(localizeSectionTitle('spanish-webtoons', 'Provider webtoons')).toBe('Spanish webtoons');
    expect(localizeSectionTitle('spanish-webtoons-new', 'Provider webtoons')).toBe(
      'New Spanish webtoons',
    );
    expect(localizeSectionTitle('editor-picks', 'Editor picks')).toBe('Editor picks');

    await activateLocale('es');
    expect(getSectionTitle(binding, 'latest')).toBe('Recientes');
    expect(getSectionTitle(binding, 'popular')).toBe('Populares');
    expect(localizeSectionTitle('trending', 'Trending this month')).toBe('Tendencias del mes');
    expect(localizeSectionTitle('recent', 'Recently added')).toBe('Añadidos recientemente');
    expect(localizeSectionTitle('top-rated', 'Top rated')).toBe('Mejor valorados');
    expect(localizeSectionTitle('spanish-webtoons', 'Spanish webtoons')).toBe(
      'Webtoons en español',
    );
    expect(localizeSectionTitle('spanish-webtoons-new', 'New Spanish webtoons')).toBe(
      'Nuevos webtoons en español',
    );
    expect(localizeSectionTitle('editor-picks', 'Editor picks')).toBe('Editor picks');

    const customBinding = {
      ...binding,
      sections: [
        {
          id: 'editor-picks',
          title: 'Editor picks',
          capability: 'discovery.browse',
          browse: 'browseLatest',
        },
      ],
    } as unknown as ProviderAppBinding;
    expect(getSectionTitle(customBinding, 'editor-picks')).toBe('Editor picks');
  });

  it('enabled sections are exactly those whose capability is true', () => {
    expect(
      getEnabledSections(binding, { 'discovery.latest': true, 'discovery.popular': false }),
    ).toEqual([binding.sections[0]]);
    expect(getEnabledSections(binding, {})).toEqual([]);
  });
});

describe('fetchProviderSectionPage', () => {
  it('Given the provider cannot be resolved, Then it returns an empty page at the same offset', async () => {
    mocks.resolveInstalledProvider.mockResolvedValue(null);

    await expect(fetchProviderSectionPage(db, binding, 'latest', 48, 24)).resolves.toEqual({
      results: [],
      hasMore: false,
      offset: 48,
    });
    expect(mocks.loadProviderSettings).not.toHaveBeenCalled();
  });

  it('Given an unknown section, Then it returns an empty page', async () => {
    await expect(fetchProviderSectionPage(db, binding, 'nope', 24, 24)).resolves.toEqual({
      results: [],
      hasMore: false,
      offset: 24,
    });
    expect(provider.browseLatest).not.toHaveBeenCalled();
  });

  it('Given the provider lacks the section browse method, Then it returns an empty page', async () => {
    provider = makeProvider({ browseLatest: undefined });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(fetchProviderSectionPage(db, binding, 'latest', 0, 24)).resolves.toEqual({
      results: [],
      hasMore: false,
      offset: 0,
    });
  });

  it('pages by offset, bounds discover timing, slices to the limit and marks reachable', async () => {
    const signal = new AbortController().signal;

    const page = await fetchProviderSectionPage(db, binding, 'latest', 30, 24, signal, true);

    expect(provider.browseLatest).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'fake',
        signal,
        timeoutMs: 15_000,
        maxGateWaitMs: 10_000,
        settings: expect.objectContaining({ lang: 'en', gatedWith: true }),
      }),
      { page: 2, limit: 24 },
    );
    expect(page.results).toHaveLength(24);
    expect(page.hasMore).toBe(true);
    expect(page.offset).toBe(30);
    expect(mocks.markProviderReachable).toHaveBeenCalledWith('fake');
  });

  it('a zero limit still pages from one and slices to nothing', async () => {
    provider.browseLatest = vi.fn<() => Promise<unknown>>(async () => ({ items: [{ id: 'x' }] }));
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    const page = await fetchProviderSectionPage(db, binding, 'latest', 0, 0);

    expect(provider.browseLatest).toHaveBeenCalledWith(expect.anything(), { page: 1, limit: 0 });
    expect(page).toEqual({ results: [], hasMore: false, offset: 0 });
  });

  it('a browse failure is recorded and normalized, with the signal when one was given', async () => {
    const failure = new Error('discover exploded');
    provider.browseLatest = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    const signal = new AbortController().signal;

    await expect(fetchProviderSectionPage(db, binding, 'latest', 0, 24, signal)).rejects.toThrow(
      'An unexpected error occurred.',
    );
    expect(mocks.recordProviderFailure).toHaveBeenCalledWith(db, {
      providerId: 'fake',
      operation: 'discover',
      error: failure,
      signal,
    });
  });

  it('a browse failure without a signal records no signal key', async () => {
    const failure = new Error('discover exploded');
    provider.browseLatest = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(fetchProviderSectionPage(db, binding, 'latest', 0, 24)).rejects.toThrow(
      'An unexpected error occurred.',
    );
    const call = mocks.recordProviderFailure.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(call).not.toHaveProperty('signal');
  });
});

describe('fetchProviderSectionPreview', () => {
  it('Given no binding for the provider, Then it throws section_unavailable', async () => {
    mocks.bindings = [];

    await expect(fetchProviderSectionPreview(db, 'fake', 'latest')).rejects.toMatchObject({
      code: 'extensions.discover.section_unavailable',
      message: 'That Discover section is not available for this provider.',
    });
  });

  it('Given an unknown section id, Then it throws section_unavailable', async () => {
    await expect(fetchProviderSectionPreview(db, 'fake', 'nope')).rejects.toMatchObject({
      code: 'extensions.discover.section_unavailable',
    });
  });

  it('Given a required-language section outside the selection, Then it throws section_unavailable without browsing', async () => {
    mocks.bindings = [
      makeBinding({
        sections: [
          {
            id: 'spanish-webtoons',
            title: 'Spanish webtoons',
            capability: 'discovery.browse',
            browse: 'browseSpanishWebtoons',
            requiresLanguage: 'es',
          },
        ],
      }),
    ];
    mocks.loadProviderCallSelection.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['en'] },
      resolution: {
        selection: { kind: 'only', tags: ['en'] },
        source: 'app',
        languages: ['en'],
        noMatch: false,
        available: ['en', 'es'],
      },
    });
    provider = makeProvider({
      browseSpanishWebtoons: vi.fn<() => Promise<unknown>>(async () => ({
        items: [],
        hasMore: false,
      })),
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(fetchProviderSectionPreview(db, 'fake', 'spanish-webtoons')).rejects.toMatchObject(
      { code: 'extensions.discover.section_unavailable' },
    );
    expect(provider.browseSpanishWebtoons).not.toHaveBeenCalled();
  });

  it('Given the provider cannot be resolved, Then it throws provider_missing', async () => {
    mocks.resolveInstalledProvider.mockResolvedValue(null);

    await expect(fetchProviderSectionPreview(db, 'fake', 'latest')).rejects.toMatchObject({
      code: 'extensions.discover.provider_missing',
      message: 'This provider is not installed or is disabled.',
    });
  });

  it('fetches a two-row preview (16 covers) on page one and reports ok', async () => {
    const preview = await fetchProviderSectionPreview(db, 'fake', 'latest');

    expect(provider.browseLatest).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'fake' }),
      { page: 1, limit: 16 },
    );
    expect(preview).toMatchObject({ id: 'latest', title: 'Latest updates', status: 'ok' });
    expect(preview.results).toHaveLength(16);
  });

  it('an empty browse result reports the empty status', async () => {
    provider.browseLatest = vi.fn<() => Promise<unknown>>(async () => ({
      items: [],
      hasMore: false,
    }));
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    const preview = await fetchProviderSectionPreview(db, 'fake', 'latest');

    expect(preview).toMatchObject({ id: 'latest', status: 'empty', results: [] });
  });

  it('Given the browse method is missing, Then the preview throws section_unavailable', async () => {
    provider = makeProvider({ browseLatest: undefined });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);

    await expect(fetchProviderSectionPreview(db, 'fake', 'latest')).rejects.toMatchObject({
      code: 'extensions.discover.section_unavailable',
    });
  });

  it('Given a typed content no-match, Then the section is empty without any browse call', async () => {
    mocks.loadProviderCallSelection.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
      resolution: {
        selection: { kind: 'only', tags: ['ko'] },
        source: 'app',
        languages: [],
        noMatch: true,
        available: ['en', 'ja'],
      },
    });

    const preview = await fetchProviderSectionPreview(db, 'fake', 'latest');

    expect(preview).toMatchObject({
      id: 'latest',
      title: 'Latest updates',
      status: 'empty',
      results: [],
    });
    expect(provider.browseLatest).not.toHaveBeenCalled();
  });

  it('a preview browse failure is recorded and normalized', async () => {
    const failure = new Error('preview exploded');
    provider.browseLatest = vi.fn<() => Promise<unknown>>(async () => {
      throw failure;
    });
    mocks.resolveInstalledProvider.mockResolvedValue(provider);
    const signal = new AbortController().signal;

    await expect(fetchProviderSectionPreview(db, 'fake', 'latest', signal)).rejects.toThrow(
      'An unexpected error occurred.',
    );
    expect(mocks.recordProviderFailure).toHaveBeenCalledWith(db, {
      providerId: 'fake',
      operation: 'discover',
      error: failure,
      signal,
    });
  });

  it('localizes the preview title by stable section id and keeps the id', async () => {
    await activateLocale('es');

    const preview = await fetchProviderSectionPreview(db, 'fake', 'latest');

    expect(preview).toMatchObject({ id: 'latest', title: 'Recientes', status: 'ok' });
  });

  it('localizes a no-match empty preview title too', async () => {
    await activateLocale('es');
    mocks.loadProviderCallSelection.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
      resolution: {
        selection: { kind: 'only', tags: ['ko'] },
        source: 'app',
        languages: [],
        noMatch: true,
        available: ['en', 'ja'],
      },
    });

    const preview = await fetchProviderSectionPreview(db, 'fake', 'popular');

    expect(preview).toMatchObject({ id: 'popular', title: 'Populares', status: 'empty' });
  });
});
