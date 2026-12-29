// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  createMangaIdentityWithInitialMapping,
  getMangaIdentity,
  listChaptersForManga,
  setMangaChapterSelection,
  upsertChapterWithPages,
} from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import type { ProviderContext, ProviderContract } from '@app/extensions-sdk';
import { toChapterId, toMangaId, toProviderId } from '@app/shared';

const mocks = vi.hoisted(() => ({
  resolveInstalledProvider: vi.fn<(db: unknown, providerId: string) => Promise<unknown>>(),
  getProviderBinding: vi.fn<(providerId: string) => unknown>(),
}));

vi.mock('../../lib/provider-registry.js', () => ({
  currentProviderRefusal: async () => null,
  getProviderBinding: mocks.getProviderBinding,
  getBindingForChapterId: () => null,
  listProviderBindings: () => [],
  readInstalledExtensions: async () => [],
  resolveInstalledProvider: mocks.resolveInstalledProvider,
}));

vi.mock('@app/extensions', () => ({
  loadProviderSettings: async () => ({}),
  applyExplicitContentGate: <T>(settings: T): T => settings,
}));

import { hydrateProviderChaptersForMapping } from '../provider-query-options.js';

/** A source with one chapter in each language, which answers with the ones it is asked for. */
function source() {
  const asked: unknown[] = [];
  const provider = {
    manifest: {
      id: 'prov-a',
      name: 'Provider A',
      capabilities: { 'metadata.chapters': true },
      languages: ['es', 'en'],
    },
    getChapters: async (ctx: ProviderContext) => {
      asked.push(ctx.contentSelection);
      const wanted =
        ctx.contentSelection?.kind === 'only' ? ctx.contentSelection.tags : ['es', 'en'];
      return wanted.map((language) => ({
        id: `${language}-1`,
        title: `${language} 1`,
        index: 1,
        language,
      }));
    },
  } as unknown as ProviderContract;
  mocks.resolveInstalledProvider.mockResolvedValue(provider);
  mocks.getProviderBinding.mockReturnValue({
    providerId: 'prov-a',
    toChapter: (_providerMangaId: string, item: { id: string }) => ({
      ...item,
      id: toChapterId(item.id),
      mangaId: toMangaId('manga-1'),
      releaseId: item.id,
      pages: [],
    }),
  });
  return asked;
}

async function spanishTitle() {
  const { db } = await createSqlJsHarness();
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Two languages',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('prov-a'),
    providerMangaId: 'remote-a',
  });
  if (!created.ok) throw new Error(created.error.message);
  const { mangaId, mappingId } = created.value;
  // Chapter 1 in Spanish, the number the English release also has.
  await upsertChapterWithPages(db, {
    chapterId: toChapterId('es-saved'),
    mangaId,
    providerMappingId: mappingId,
    providerId: 'prov-a',
    providerChapterId: 'es-saved',
    releaseId: 'es-saved',
    language: 'es',
    title: 'Saved ES',
    index: 1,
    pages: [],
  });
  await setMangaChapterSelection(db, mangaId, { kind: 'only', tags: ['es'] });
  const mapping = {
    id: mappingId,
    providerId: toProviderId('prov-a'),
    providerMangaId: 'remote-a',
  };
  const saved = async () =>
    (await listChaptersForManga(db, mangaId))
      .map((chapter) => `${chapter.id} ${chapter.language} ${chapter.title}`)
      .sort();
  return { db, mangaId, mapping, saved };
}

describe('asking a source for one language of a title', () => {
  it('Given a title set to Spanish only, When English is asked for, Then English is saved beside Spanish and the choice stays', async () => {
    const asked = source();
    const { db, mangaId, mapping, saved } = await spanishTitle();

    await hydrateProviderChaptersForMapping(db, mangaId, mapping, undefined, {
      kind: 'only',
      tags: ['en'],
    });

    expect(asked).toEqual([{ kind: 'only', tags: ['en'] }]);
    expect(await saved()).toEqual(['en-1 en en 1', 'es-saved es Saved ES']);
    expect((await getMangaIdentity(db, mangaId))?.chapterSelection).toEqual({
      kind: 'only',
      tags: ['es'],
    });
  });

  it('Given no language argument, Then the source is asked for the title choice as before', async () => {
    const asked = source();
    const { db, mangaId, mapping, saved } = await spanishTitle();

    await hydrateProviderChaptersForMapping(db, mangaId, mapping);

    expect(asked).toEqual([{ kind: 'only', tags: ['es'] }]);
    expect(await saved()).toEqual(['es-1 es es 1', 'es-saved es Saved ES']);
  });
});
