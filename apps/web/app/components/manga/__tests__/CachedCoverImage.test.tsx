// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { CoverCacheProvider } from '@app/cache';
import { ok } from '@app/shared';
import { createImageCacheFixture, imageBytes } from '@/__tests__/fixtures/image-cache.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activateLocale } from '@/i18n/runtime';
import { CachedCoverImage } from '../CachedCoverImage.js';

afterEach(async () => {
  await activateLocale('en');
});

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
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/provider.jpg"
              alt="Manga"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      ),
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:provider');

    await act(async () =>
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://example.com/custom.jpg"
              alt="Manga"
              userProvided
            />
          </CoverCacheProvider>
        </LocaleScope>,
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

  it('Given a boxed JXL cover, Then it renders the typed cover format state instead of a broken image', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(
      ok({
        data: new Uint8Array([0xff, 0x0a, 0x00, 0x01]).buffer,
        mimeType: 'image/jxl',
      }),
    );

    await act(async () => {
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/jxl.jxl"
              alt="Manga"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const fallback = container.querySelector('[data-cover-failure]');
    expect(fallback?.getAttribute('data-cover-failure')).toBe('unsupported-format');
    expect(fallback?.getAttribute('aria-label')).toContain(
      "This image uses a format this device can't display.",
    );
    expect(container.querySelector('img')).toBeNull();
    act(() => root.unmount());
  });

  it('Given Spanish, When a cover format is refused, Then the typed format message renders from the catalog', async () => {
    await activateLocale('es');
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(
      ok({
        data: new Uint8Array([0xff, 0x0a, 0x00, 0x01]).buffer,
        mimeType: 'image/jxl',
      }),
    );

    await act(async () => {
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/jxl.jxl"
              alt="Manga"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const fallback = container.querySelector('[data-cover-failure]');
    expect(fallback?.getAttribute('data-cover-failure')).toBe('unsupported-format');
    expect(fallback?.getAttribute('aria-label')).toContain(
      'Esta imagen usa un formato que este dispositivo no puede mostrar.',
    );
    expect(fallback?.textContent).not.toContain('This image uses a format');
    act(() => root.unmount());
  });
});
