// @vitest-environment node
import { ALL_CONTENT_LANGUAGES } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { BROKEN, build, install, listing, NOW, update } from './store-fixtures.js';
import { selectOthers, selectStreets, type StoreStreet } from './streets.js';

const reader = (...tags: string[]) => ({
  contentLanguages: { kind: 'only', tags } as const,
  locale: 'es',
});
const shops = (street: StoreStreet | undefined) =>
  street?.blocks.flatMap((block) => block.sources.map((source) => source.id)) ?? [];
const layout = (streets: readonly StoreStreet[]) =>
  streets.map((street) => [street.language, shops(street)]);

const KINDS = ['comic', 'webtoon', 'manga', 'manhwa'] as const;
const many = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    listing(`s${String(index).padStart(3, '0')}`, { kind: KINDS[index % 4]! }),
  );

describe('selectStreets', () => {
  it('has no streets without sources', () => {
    expect(selectStreets([], reader('es'))).toEqual([]);
  });

  it('puts each source once, on the first reader language it has', () => {
    const sources = build({
      listings: [
        listing('both', { languages: ['en', 'es'] }),
        listing('english', { languages: ['en'] }),
        listing('french', { languages: ['fr'] }),
        listing('unknown', { languages: ['und'] }),
      ],
    });
    expect(layout(selectStreets(sources, reader('es', 'ja', 'en')))).toEqual([
      ['es', ['mangadex', 'both']],
      ['en', ['english']],
      [null, ['french', 'unknown']],
    ]);
  });

  it('joins regional variants in one street', () => {
    const sources = build({
      listings: [
        listing('brazil', { languages: ['pt-BR'] }),
        listing('portugal', { languages: ['pt'] }),
      ],
    });
    expect(layout(selectStreets(sources, reader('pt-BR', 'pt', 'und')))).toEqual([
      ['pt', ['mangadex', 'brazil', 'portugal']],
    ]);
  });

  it('uses the app language, then English, for a reader of every language', () => {
    const sources = build({
      listings: [
        listing('english', { languages: ['en'] }),
        listing('french', { languages: ['fr'] }),
        listing('spanish', { languages: ['es-419'] }),
      ],
    });
    const streets = selectStreets(sources, {
      contentLanguages: ALL_CONTENT_LANGUAGES,
      locale: 'es-MX',
    });
    expect(layout(streets)).toEqual([
      ['es', ['mangadex', 'spanish']],
      ['en', ['english']],
      [null, ['french']],
    ]);
  });

  it('keeps MangaDex first even when it lacks the first language', () => {
    const sources = build({ listings: [listing('basque', { languages: ['eu'] })] });
    expect(layout(selectStreets(sources, reader('eu', 'es')))).toEqual([
      ['eu', ['mangadex', 'basque']],
    ]);
  });

  it('orders by attention, installed, new, then name', () => {
    const recent = new Date(NOW - 86_400_000).toISOString();
    const sources = build({
      listings: [
        listing('a-plain', { name: 'álbum' }),
        listing('b-plain', { name: 'Zeta' }),
        listing('c-plain', { name: 'beta 10' }),
        listing('d-plain', { name: 'Beta 2' }),
        listing('new', { publishedAt: recent }),
        listing('mine', { publishedAt: recent }),
        listing('off'),
        listing('update'),
        listing('broken'),
      ],
      installed: ['mine', 'update', 'broken']
        .map((id) => install(id))
        .concat(install('off', { enabled: false })),
      updates: [update('update')],
      statuses: { broken: BROKEN },
    });
    expect(shops(selectStreets(sources, reader('es'))[0])).toEqual([
      'mangadex',
      'broken',
      'update',
      'mine',
      'off',
      'new',
      'a-plain',
      'd-plain',
      'c-plain',
      'b-plain',
    ]);
  });

  // Counts include MangaDex.
  it.each([
    [1, [null]],
    [5, [null]],
    [12, [null]],
    [13, ['manga', 'manhwa', 'webtoon', 'comic']],
    [40, ['manga', 'manhwa', 'webtoon', 'comic']],
    [100, ['manga', 'manhwa', 'webtoon', 'comic']],
  ])('splits %i shops into the right blocks', (count, kinds) => {
    const streets = selectStreets(build({ listings: many(count - 1) }), reader('es'));
    expect(streets).toHaveLength(1);
    expect(streets[0]?.blocks.map((block) => block.kind)).toEqual(kinds);
    expect(new Set(shops(streets[0])).size).toBe(count);
    expect(shops(streets[0])[0]).toBe('mangadex');
  });

  it('puts sources without a known type in a last block', () => {
    const sources = build({
      listings: many(12),
      installed: [install('mine', { publisher: null })],
    });
    expect(selectStreets(sources, reader('es'))[0]?.blocks.at(-1)).toMatchObject({
      kind: 'other',
      sources: [{ id: 'mine' }],
    });
  });

  it('does not split a long street of one type', () => {
    const listings = Array.from({ length: 20 }, (_, index) => listing(`s${index}`));
    const [street] = selectStreets(build({ listings }), reader('es'));
    expect(street?.blocks.map((block) => block.kind)).toEqual([null]);
  });
});

describe('selectOthers', () => {
  const others = (id: string, input: Parameters<typeof build>[0]) => {
    const sources = build(input);
    const found = selectOthers(
      sources.find((source) => source.id === id)!,
      sources,
      'es',
    );
    return found && [found.language, found.first.id];
  };

  it('leads to a usable shop of the same language, before MangaDex', () => {
    const listings = [
      listing('broken', { languages: ['es-419'] }),
      listing('english', { languages: ['en'] }),
      listing('paused', { pausedReason: { en: 'Why', es: 'Motivo' } }),
      listing('spanish'),
    ];
    const installed = [install('mangadex'), install('broken')];
    const statuses = { broken: BROKEN };
    expect(others('broken', { listings, installed, statuses })).toEqual(['es', 'spanish']);
    expect(others('broken', { listings: listings.slice(0, 3), installed, statuses })).toEqual([
      'es',
      'mangadex',
    ]);
  });

  it('passes over a source that is broken too, also behind an update', () => {
    expect(
      others('broken', {
        listings: [listing('broken'), listing('fresh'), listing('stale')],
        installed: [install('broken'), install('fresh'), install('stale')],
        statuses: { broken: BROKEN, stale: BROKEN },
        updates: [update('fresh'), update('stale')],
      }),
    ).toEqual(['es', 'fresh']);
  });
});
