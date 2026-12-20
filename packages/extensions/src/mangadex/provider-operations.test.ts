import { describe, expect, it } from 'vitest';
import type { ProviderOperationName } from '@app/extensions-sdk/contract-types';

import { MANGADEX_MANIFEST } from './manifest.js';
import { createMangaDexProvider } from './provider.js';
import { createFixtureFetch } from './testing/fixture-fetch.js';

const ctx = { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' };

describe('MangaDex typed operations', () => {
  it('Given every provider method, When it requests the fixture API, Then the request carries its reviewed operation key', async () => {
    const recorded: {
      readonly path: string;
      readonly operation: ProviderOperationName | undefined;
    }[] = [];
    const fixture = createFixtureFetch();
    const provider = createMangaDexProvider({
      fetchImpl: async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        recorded.push({
          path: new URL(url).pathname,
          operation: (init as { readonly operation?: ProviderOperationName } | undefined)
            ?.operation,
        });
        return fixture(input, init);
      },
    });

    await provider.search!(ctx, { query: 'test' });
    await provider.browseLatest!(ctx, { page: 1 });
    await provider.browsePopular!(ctx, { page: 1 });
    await provider.browseTrending!(ctx, { page: 1 });
    await provider.browseRecent!(ctx, { page: 1 });
    await provider.browseTopRated!(ctx, { page: 1 });
    await provider.browseSpanishWebtoons!(ctx, { page: 1 });
    await provider.browseNewSpanishWebtoons!(ctx, { page: 1 });
    await provider.getDetails!(ctx, 'manga-1' as never);
    await provider.getChapters!(ctx, 'manga-1' as never);
    await provider.getPages!(ctx, 'manga-1' as never, 'chapter-1');

    expect(recorded.map((entry) => entry.operation)).toEqual([
      'search',
      'search',
      'search',
      'search',
      'search',
      'search',
      'search',
      'search',
      'detail',
      'chapters',
      'pages',
    ]);
    expect(recorded[0]?.path).toBe('/manga');
    expect(recorded[8]?.path).toBe('/manga/manga-1');
    expect(recorded[9]?.path).toBe('/manga/manga-1/feed');
    expect(recorded[10]?.path).toBe('/at-home/server/chapter-1');
  });
});
