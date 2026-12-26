import { describe, expect, it } from 'vitest';

import { runRecipeTest } from '../recipe-test.js';
import { loadJson, loadText } from './__tests__/support.js';
import { runRecipeOperation } from './engine.js';
import { validateRecipeDocument } from './schema.js';
import type { RecipeV2 } from './schema.js';

interface BatchFixtureSpec {
  readonly id: string;
  readonly expectedLanguage: string;
  readonly expectedNsfw: boolean;
  readonly query: string;
  readonly mangaId: string;
  readonly expectedTitle: string;
  readonly expectedFirstChapterId: string;
  readonly expectedFirstChapterIndex: number;
  readonly expectedChapterCount: number;
  readonly expectedPageCount: number;
  readonly expectedPageUrlPattern: RegExp;
  readonly expectedCoverUrlPattern: RegExp;
  readonly routeFixture: (url: string) => string;
}

const BATCH_SPECS: readonly BatchFixtureSpec[] = [
  {
    id: 'weebcentral',
    expectedLanguage: 'en',
    expectedNsfw: false,
    query: 'naruto',
    mangaId: '01J76XY7E827QQQT0ERKCGH4CD',
    expectedTitle: 'Naruto',
    expectedFirstChapterId: '01J76XYZY082SV13G02H90QZB1',
    expectedFirstChapterIndex: 1,
    expectedChapterCount: 3,
    expectedPageCount: 3,
    expectedPageUrlPattern: /^https:\/\/hot\.planeptune\.us\/manga\/Naruto\/0001-00\d\.png$/,
    expectedCoverUrlPattern: /^https:\/\/temp\.compsci88\.com\/cover\/fallback\/.+\.jpg$/,
    routeFixture(url) {
      const path = new URL(url).pathname;
      if (path === '/search/data') return 'search.html';
      if (path.endsWith('/full-chapter-list')) return 'chapters.html';
      if (path.endsWith('/images')) return 'pages.html';
      if (path.startsWith('/series/')) return 'detail.html';
      throw new Error(`No recorded response for ${url}`);
    },
  },
  {
    id: 'mangapill',
    expectedLanguage: 'en',
    expectedNsfw: false,
    query: 'naruto',
    mangaId: '3069',
    expectedTitle: 'Naruto',
    expectedFirstChapterId: '3069-10001000',
    expectedFirstChapterIndex: 1,
    expectedChapterCount: 3,
    expectedPageCount: 3,
    expectedPageUrlPattern:
      /^https:\/\/cdn\.readdetectiveconan\.com\/file\/mangap\/3069\/10001000\/\d\.jpg$/,
    expectedCoverUrlPattern:
      /^https:\/\/cdn\.readdetectiveconan\.com\/file\/mangapill\/i\/\d+\.(?:jpg|jpeg|webp)$/,
    routeFixture(url) {
      const path = new URL(url).pathname;
      if (path === '/search' || path === '/mangas/new' || path === '/') return 'search.html';
      if (path.startsWith('/manga/')) return 'detail.html';
      if (path.startsWith('/chapters/')) return 'pages.html';
      throw new Error(`No recorded response for ${url}`);
    },
  },
  {
    id: 'tmomanhwa',
    expectedLanguage: 'es',
    expectedNsfw: true,
    query: 'rebelde',
    mangaId: 'domando-la-chica-rebelde',
    expectedTitle: 'Domando la chica rebelde',
    expectedFirstChapterId: 'capitulo-1',
    expectedFirstChapterIndex: 1,
    expectedChapterCount: 3,
    expectedPageCount: 3,
    expectedPageUrlPattern: /^https:\/\/img03\.tmomanhwa\.com\/chapters\/169\/1\/\d-37b\.jpg$/,
    expectedCoverUrlPattern: /^https:\/\/tmomanhwa\.com\/uploads\/.+\.jpg$/,
    routeFixture(url) {
      const path = new URL(url).pathname;
      if (path === '/search/' || path.startsWith('/biblioteca/') || path === '/leer-manhwa-18/') {
        return 'search.html';
      }
      if (/^\/manhwa\/[^/]+\/[^/]+\/$/.test(path)) return 'pages.html';
      if (/^\/manhwa\/[^/]+\/$/.test(path)) return 'detail.html';
      throw new Error(`No recorded response for ${url}`);
    },
  },
  {
    id: 'zonatmo',
    expectedLanguage: 'es',
    expectedNsfw: true,
    query: 'one',
    mangaId: '8232',
    expectedTitle: 'ONE PUNCH-MAN',
    expectedFirstChapterId: '495525',
    expectedFirstChapterIndex: 1,
    expectedChapterCount: 3,
    expectedPageCount: 3,
    expectedPageUrlPattern: /^https:\/\/storage2\.zonatmo\.org\/chapters\/495525\/[a-f0-9]+\.webp$/,
    expectedCoverUrlPattern: /^https:\/\/zonatmo\.org\/(?:tc|storage\/mangas\/covers)\/[^?]+$/,
    routeFixture(url) {
      const path = new URL(url).pathname;
      if (path === '/biblioteca') return 'search.html';
      if (path.startsWith('/library/')) return 'detail.html';
      if (path.startsWith('/view_uploads/')) return 'pages.html';
      throw new Error(`No recorded response for ${url}`);
    },
  },
];

function createOfflineRequest(spec: BatchFixtureSpec) {
  return async (input: { readonly url: string }) => {
    const file = spec.routeFixture(input.url);
    const bodyText = loadText(`../fixtures/${spec.id}/${file}`);
    return {
      ok: true as const,
      value: {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        bodyText,
      },
    };
  };
}

describe('Web-compatible GET-only v2 provider batch (#804)', () => {
  describe.each(BATCH_SPECS)('$id ($expectedLanguage)', (spec) => {
    const raw = loadJson(`../fixtures/${spec.id}/${spec.id}.recipe.json`);
    const source = loadJson(`../fixtures/${spec.id}/${spec.id}.source.json`) as {
      readonly id: string;
      readonly name: string;
      readonly pitch: { readonly en: string; readonly es: string };
      readonly description: { readonly en: string; readonly es: string };
      readonly palette: Readonly<Record<string, string>>;
      readonly channels: {
        readonly nightly: { readonly status: string; readonly release: string };
      };
    };
    const request = createOfflineRequest(spec);

    it('validates as a GET-only schema v2 recipe with complete EN/ES nightly source metadata', () => {
      const validated = validateRecipeDocument(raw);
      expect(validated.ok).toBe(true);
      if (!validated.ok) throw new Error(validated.error.message);

      const recipe = validated.value as RecipeV2;
      expect(recipe.schemaVersion).toBe(2);
      expect(recipe.id).toBe(spec.id);
      expect(recipe.languages).toEqual([spec.expectedLanguage]);
      expect(recipe.contentFlags.nsfw).toBe(spec.expectedNsfw);
      expect(recipe.imageReferer).toBe('origin');
      expect(recipe.capabilities).toEqual([
        'search',
        'browseLatest',
        'browsePopular',
        'detail',
        'chapters',
        'pages',
      ]);

      for (const opName of [
        'search',
        'browseLatest',
        'browsePopular',
        'detail',
        'chapters',
        'pages',
      ] as const) {
        const op = recipe.operations[opName];
        expect(op, `${spec.id}.${opName} must exist`).toBeDefined();
        expect(op?.request?.method, `${spec.id}.${opName} must be GET-only`).toBe('GET');
      }

      expect(source.id).toBe(spec.id);
      expect(source.name).toBe(recipe.name);
      expect(source.pitch.en.length).toBeGreaterThan(10);
      expect(source.pitch.es.length).toBeGreaterThan(10);
      expect(source.description.en.length).toBeGreaterThan(20);
      expect(source.description.es.length).toBeGreaterThan(20);
      expect(Object.keys(source.palette).sort()).toEqual(['glow', 'ink', 'light', 'mid', 'sky']);
      expect(source.channels.nightly).toMatchObject({
        status: 'draft',
        release: recipe.version,
      });
    });

    it('replays search, browseLatest, browsePopular, detail, chapters and pages offline', async () => {
      const validated = validateRecipeDocument(raw);
      if (!validated.ok) throw new Error(validated.error.message);
      const recipe = validated.value;

      for (const opName of ['search', 'browseLatest', 'browsePopular'] as const) {
        const params = opName === 'search' ? { query: spec.query } : {};
        const list = await runRecipeOperation(recipe, opName, params, { request });
        if (!list.ok) throw new Error(`${opName}: ${list.error.message}`);
        expect(list.value.items.length).toBeGreaterThanOrEqual(2);
        expect(list.value.items[0]?.providerMangaId).toBe(spec.mangaId);
        expect(list.value.items[0]?.title).toBe(spec.expectedTitle);
        expect(list.value.items[0]?.coverUrl).toMatch(spec.expectedCoverUrlPattern);
        expect(list.value.items[0]?.coverUrl).not.toContain('?');
      }

      const detail = await runRecipeOperation(
        recipe,
        'detail',
        { mangaId: spec.mangaId },
        { request },
      );
      if (!detail.ok) throw new Error(detail.error.message);
      expect(detail.value.providerMangaId).toBe(spec.mangaId);
      expect(detail.value.titles[0]?.value).toBe(spec.expectedTitle);
      expect(detail.value.description?.length).toBeGreaterThan(20);
      expect(detail.value.coverUrl).toMatch(spec.expectedCoverUrlPattern);
      expect(detail.value.coverUrl).not.toContain('?');
      expect(detail.value.tags?.length ?? 0).toBeGreaterThanOrEqual(1);

      const chapters = await runRecipeOperation(
        recipe,
        'chapters',
        { mangaId: spec.mangaId },
        { request },
      );
      if (!chapters.ok) throw new Error(chapters.error.message);
      expect(chapters.value).toHaveLength(spec.expectedChapterCount);
      expect(chapters.value[0]?.id).toBe(spec.expectedFirstChapterId);
      expect(chapters.value[0]?.index).toBe(spec.expectedFirstChapterIndex);
      expect(Boolean(chapters.value[0]?.publishedAt)).toBe(spec.id === 'weebcentral');

      const pagesParams =
        spec.id === 'tmomanhwa'
          ? { mangaId: spec.mangaId, chapterId: spec.expectedFirstChapterId }
          : { chapterId: spec.expectedFirstChapterId };
      const pages = await runRecipeOperation(recipe, 'pages', pagesParams, { request });
      if (!pages.ok) throw new Error(pages.error.message);
      expect(pages.value).toHaveLength(spec.expectedPageCount);
      for (const page of pages.value) {
        expect(page.imageUrl).toMatch(spec.expectedPageUrlPattern);
        expect(page.imageUrl).not.toContain('?');
        expect(page.referer).toBe(`${recipe.source}/`);
      }
    });

    it('passes the end-to-end recipe-test runner offline with zero network calls', async () => {
      const validated = validateRecipeDocument(raw);
      if (!validated.ok) throw new Error(validated.error.message);

      const report = await runRecipeTest(validated.value, {
        send: request,
        query: spec.query,
        userAgent: 'MangaVerse/test',
        paceMs: 0,
      });

      expect(report.outcome).toBe('pass');
      expect(report.skipped).toEqual([]);
      expect(report.operations.map((entry) => entry.operation)).toEqual([
        'search',
        'detail',
        'chapters',
        'pages',
      ]);
      expect(report.operations.every((entry) => entry.ok)).toBe(true);
    });
  });
});
