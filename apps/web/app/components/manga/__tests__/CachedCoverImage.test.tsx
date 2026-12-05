// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { CoverCacheProvider } from '@app/cache';
import { ok } from '@app/shared';
import { createImageCacheFixture, imageBytes } from '@/__tests__/fixtures/image-cache.js';
import { CachedCoverImage } from '../CachedCoverImage.js';

describe('CachedCoverImage', () => {
  it('renders the new blob when the cover URL changes', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes, createObjectUrl } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(imageBytes());
    createObjectUrl
      .mockResolvedValueOnce(ok('blob:provider'))
      .mockResolvedValueOnce(ok('blob:custom'));

    await act(async () =>
      root.render(
        <CoverCacheProvider db={db} adapter={adapter}>
          <CachedCoverImage
            providerId="p"
            mangaId="m"
            remoteUrl="https://uploads.mangadex.org/covers/provider.jpg"
            alt="Manga"
          />
        </CoverCacheProvider>,
      ),
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:provider');

    await act(async () =>
      root.render(
        <CoverCacheProvider db={db} adapter={adapter}>
          <CachedCoverImage
            providerId="p"
            mangaId="m"
            remoteUrl="https://example.com/custom.jpg"
            alt="Manga"
            userProvided
          />
        </CoverCacheProvider>,
      ),
    );

    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('blob:custom');
    expect(image?.getAttribute('data-cover-url')).toBe('https://example.com/custom.jpg');
    expect(fetchBytes).toHaveBeenNthCalledWith(
      1,
      'https://uploads.mangadex.org/covers/provider.jpg',
      { providerId: 'p' },
    );
    expect(fetchBytes).toHaveBeenNthCalledWith(2, 'https://example.com/custom.jpg', undefined);

    act(() => root.unmount());
  });
});
