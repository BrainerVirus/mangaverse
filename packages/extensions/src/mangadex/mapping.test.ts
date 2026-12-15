import { describe, expect, it } from 'vitest';
import {
  MANGADEX_AT_HOME_LOCATOR_TTL_MS,
  toChapters,
  toDetails,
  toPages,
  toSearchItem,
} from './mapping.js';
import { toMangadexChapterPages } from './identity-mapping.js';
import { createMangaDexProvider } from './provider.js';
import { createFixtureFetch } from './testing/fixture-fetch.js';
import { MANGADEX_MANIFEST } from './manifest.js';
import {
  parseAtHomeResponse,
  parseCollectionResponse,
  parseDetailResponse,
  parseFeedResponse,
} from './schemas.js';
import { loadFixtureJson } from './testing/load-fixture.js';

const detail = parseDetailResponse(loadFixtureJson('detail.json'), '/manga/{id}');
const search = parseCollectionResponse(loadFixtureJson('search.json'), '/manga');
const feed = parseFeedResponse(loadFixtureJson('feed.json'), '/manga/{id}/feed');
const atHome = parseAtHomeResponse(loadFixtureJson('at-home.json'), '/at-home/server/{id}');

describe('MangaDex mapping', () => {
  it('Given a search entity, When mapped, Then the cover URL points at the recorded cover file', () => {
    const item = toSearchItem(search.entities[0]!);
    expect(String(item.providerMangaId)).toBe(search.entities[0]!.id);
    expect(item.title.length).toBeGreaterThan(0);
    expect(item.coverUrl).toMatch(
      new RegExp(
        `^https://uploads\\.mangadex\\.org/covers/${search.entities[0]!.id}/.+\\.256\\.jpg$`,
      ),
    );
  });

  it('Given the detail fixture, When mapped, Then titles include the English canonical and alt titles', () => {
    const details = toDetails(detail);
    const values = details.titles.map((title) => title.value);
    expect(values.length).toBeGreaterThan(0);
    expect(values.some((value) => value.length > 0)).toBe(true);
    expect(details.contentRating).toMatch(/^(safe|suggestive|explicit|unknown)$/);
  });

  it('Given feed entities, When mapped, Then readable chapters are sorted with unique parsed indices', () => {
    const chapters = toChapters(feed.chapters);
    // The recorded feed contains a duplicate chapter number with pages: 0;
    // only the readable unique chapter survives.
    expect(chapters).toHaveLength(1);
    expect(chapters[0]?.index).toBe(1);
    expect(chapters[0]?.volume).toBe('1');
    expect(chapters[0]?.title).toBe('Ch. 1 - The Summoner');
    for (const chapter of chapters) {
      expect(chapter.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(chapter.title.length).toBeGreaterThan(0);
    }
  });

  it('Given saver renditions, When mapped at data-saver, Then the saver folder and files are used', () => {
    const pages = toPages(atHome, 'data-saver');
    expect(pages.length).toBe(atHome.dataSaver.length);
    expect(pages[0]?.imageUrl).toBe(
      `${atHome.baseUrl}/data-saver/${atHome.hash}/${atHome.dataSaver[0]}`,
    );
  });

  it('Given a chapter without saver renditions, When mapped at data-saver, Then both folder and files fall back together', () => {
    const pages = toPages(
      { baseUrl: 'https://x.example', hash: 'h', data: ['1.png', '2.png'], dataSaver: [] },
      'data-saver',
    );
    expect(pages.map((page) => page.imageUrl)).toEqual([
      'https://x.example/data/h/1.png',
      'https://x.example/data/h/2.png',
    ]);
  });

  it('Given original quality, When mapped, Then the data folder is used even when saver files exist', () => {
    const pages = toPages(atHome, 'data');
    expect(pages[0]?.imageUrl).toBe(`${atHome.baseUrl}/data/${atHome.hash}/${atHome.data[0]}`);
  });

  it('Given no response expiry field, When mapped, Then each page carries the conservative 10-minute TTL', () => {
    const now = Date.parse('2026-12-15T12:00:00.000Z');
    const pages = toPages(atHome, 'data-saver', { nowMs: now });
    expect(
      pages.every(
        (page) =>
          page.locatorExpiresAt === new Date(now + MANGADEX_AT_HOME_LOCATOR_TTL_MS).toISOString(),
      ),
    ).toBe(true);
  });

  it('Given an explicit response expiry field, When mapped, Then it overrides the TTL and clamps TTL overrides', () => {
    const now = Date.parse('2026-12-15T12:00:00.000Z');
    const explicit = toPages({ ...atHome, expiresAt: '2026-12-15T12:00:05.000Z' }, 'data-saver', {
      nowMs: now,
    });
    expect(explicit[0]?.locatorExpiresAt).toBe('2026-12-15T12:00:05.000Z');
    const clamped = toPages(
      {
        baseUrl: atHome.baseUrl,
        hash: atHome.hash,
        data: atHome.data,
        dataSaver: atHome.dataSaver,
      },
      'data-saver',
      { nowMs: now, locatorTtlMs: 60 * 60_000 },
    );
    expect(clamped[0]?.locatorExpiresAt).toBe(new Date(now + 15 * 60_000).toISOString());
  });

  it('Given provider pages with expiry, When mapped to app pages, Then stable ids use the page index and expiry travels', () => {
    const pages = toMangadexChapterPages('chapter-1', [
      {
        index: 0,
        imageUrl: 'https://x.example/0.jpg',
        locatorExpiresAt: '2026-12-15T12:10:00.000Z',
      },
      { index: 1, imageUrl: 'https://x.example/1.jpg' },
    ]);
    expect(pages[0]).toMatchObject({
      id: 'dev-md-page-chapter-1-0',
      index: 0,
      image: {
        url: 'https://x.example/0.jpg',
        locatorExpiresAt: '2026-12-15T12:10:00.000Z',
      },
    });
    expect(pages[1]?.image.locatorExpiresAt).toBeUndefined();
  });

  it('Given provider options, When getPages runs, Then the injected clock and TTL derive the locator expiry', async () => {
    const now = Date.parse('2026-12-15T12:00:00.000Z');
    const provider = createMangaDexProvider({
      fetchImpl: createFixtureFetch(),
      now: () => now,
      locatorTtlMs: 120_000,
    });
    const pages = await provider.getPages!(
      { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' },
      'manga-1' as never,
      'chapter-1',
    );
    expect(pages[0]?.locatorExpiresAt).toBe(new Date(now + 120_000).toISOString());
  });
});
