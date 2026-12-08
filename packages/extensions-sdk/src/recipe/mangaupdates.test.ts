import { describe, expect, it } from 'vitest';

import { runRecipeOperation } from './engine';
import { validateRecipeDocument } from './schema';
import { createStubRequest, loadJson, loadText } from './__tests__/support';

function mangaUpdatesHandler(url: string) {
  const path = new URL(url).pathname;
  if (path === '/series') {
    return { body: loadText('../fixtures/mangaupdates/search.html') };
  }
  if (path.startsWith('/series/')) {
    return { body: loadText('../fixtures/mangaupdates/series.html') };
  }
  return undefined;
}

describe('MangaUpdates HTML recipe', () => {
  const recipe = loadJson('../examples/mangaupdates.recipe.json');

  it('validates and declares only the proved capabilities', () => {
    const validated = validateRecipeDocument(recipe);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.capabilities).toEqual(['search', 'detail']);
    expect(validated.value.domains).toEqual(['www.mangaupdates.com', 'cdn.mangaupdates.com']);
  });

  it('maps the live series index through CSS selection', async () => {
    const stub = createStubRequest(mangaUpdatesHandler);
    const result = await runRecipeOperation(
      recipe,
      'search',
      { query: 'villain', page: 1 },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(stub.calls[0]?.url).toBe('https://www.mangaupdates.com/series?page=1#q=villain');
    expect(result.value.hasMore).toBe(true);
    expect(result.value.items).toEqual([
      {
        providerMangaId: 'https://www.mangaupdates.com/series/dkd0yz5',
        title: '!',
        coverUrl: 'https://cdn.mangaupdates.com/image/thumb/i183178.jpg',
      },
      {
        providerMangaId: 'https://www.mangaupdates.com/series/0pd304c/gangan-yarouze',
        title: '!Gangan Yarouze!',
      },
      {
        providerMangaId: 'https://www.mangaupdates.com/series/gh0mamm/khchange',
        title: '!Khchange!',
        coverUrl: 'https://cdn.mangaupdates.com/image/thumb/i235855.jpg',
      },
      {
        providerMangaId:
          'https://www.mangaupdates.com/series/lqzv6a1/tententen-manukenbou-niwako-no-kiroku',
        title: '"...Tententen" - Manukenbou Niwako no Kiroku',
        coverUrl: 'https://cdn.mangaupdates.com/image/thumb/i184241.jpg',
      },
    ]);
  });

  it('maps a series page with trim, strip-html and absolute-url', async () => {
    const stub = createStubRequest(mangaUpdatesHandler);
    const result = await runRecipeOperation(
      recipe,
      'detail',
      { mangaId: 'uikn3xv' },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(stub.calls[0]?.url).toBe('https://www.mangaupdates.com/series/uikn3xv');
    expect(result.value.providerMangaId).toBe(
      'https://www.mangaupdates.com/series/uikn3xv/villain-to-kill',
    );
    expect(result.value.titles).toEqual([{ value: 'Villain to Kill' }]);
    expect(result.value.description).toContain(
      'There are two kinds of people with special abilities',
    );
    expect(result.value.description).not.toContain('<p>');
    expect(result.value.coverUrl).toBe('https://cdn.mangaupdates.com/image/i504963.jpg');
  });
});
