// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configureByteFetchScheduler,
  CoverCacheProvider,
  resetByteFetchScheduler,
} from '@app/cache';
import { loadLocalProcedures } from '@app/db';
import { ok, type MangaIdentity } from '@app/shared';
import { createImageCacheFixture, imageBytes } from '@/__tests__/fixtures/image-cache.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activateLocale } from '@/i18n/runtime';
import { CachedCoverImage } from '../CachedCoverImage.js';
import { CachedMangaCard } from '../CachedMangaCard.js';

const KURO = {
  id: 'm',
  canonicalTitle: 'Kuro',
  contentRating: 'safe',
  status: 'ongoing',
  tags: [],
  providerMappings: [{ id: 'map', providerId: 'p', providerMangaId: 'x' }],
  defaultProviderMappingId: 'map',
  coverImageUrl: 'https://uploads.mangadex.org/covers/down.jpg',
} as unknown as MangaIdentity;

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  readonly observe = vi.fn<(target: Element) => void>();
  readonly unobserve = vi.fn<(target: Element) => void>();
  readonly disconnect = vi.fn<() => void>();
  readonly root = null;
  readonly rootMargin: string;
  readonly thresholds: readonly number[] = [0];

  constructor(
    readonly callback: IntersectionObserverCallback,
    options: IntersectionObserverInit = {},
  ) {
    this.rootMargin = options.rootMargin ?? '0px';
    MockIntersectionObserver.instances.push(this);
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

/** The one that fetches a cover before its card is on screen; another one knows what is on it. */
function nearObserver(): MockIntersectionObserver | undefined {
  return MockIntersectionObserver.instances.find(({ rootMargin }) => rootMargin !== '0px');
}

function installIntersectionObserver(): typeof MockIntersectionObserver {
  MockIntersectionObserver.instances = [];
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  return MockIntersectionObserver;
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  });
}

// As the app does before it hands out a local database, so `flush` only waits for the reads.
beforeAll(async () => {
  await loadLocalProcedures();
});

beforeEach(() => {
  resetByteFetchScheduler();
  configureByteFetchScheduler({ minSpacingMs: 0 });
});

afterEach(async () => {
  resetByteFetchScheduler();
  vi.unstubAllGlobals();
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
      { providerId: 'p', operation: 'cover' },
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

  it('Given formatFailureFallback="initial" on a refused cover, Then it renders the calm cover initial without a destructive alert', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(
      ok({
        data: new Uint8Array([0xff, 0x0a, 0x00, 0x01]).buffer,
        mimeType: 'image/jpeg',
      }),
    );

    await act(async () => {
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/jxl-as-jpg.jpg"
              alt="Solo Leveling"
              formatFailureFallback="initial"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      );
    });
    await flush();

    expect(container.querySelector('[data-cover-failure]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    const initial = container.querySelector('[data-cover-initial]');
    expect(initial?.textContent).toBe('S');
    expect(initial?.getAttribute('aria-label')).toBe('Solo Leveling');
    expect(container.querySelector('img')).toBeNull();
    act(() => root.unmount());
  });

  it('Given a card whose cover format is refused, Then the notice gives the reason without the title', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(
      ok({ data: new Uint8Array([0xff, 0x0a, 0x00, 0x01]).buffer, mimeType: 'image/jxl' }),
    );
    await act(async () => {
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedMangaCard manga={KURO} />
          </CoverCacheProvider>
        </LocaleScope>,
      );
    });
    await flush();

    const label = container.querySelector('[data-cover-failure]')?.getAttribute('aria-label');
    expect(label).toContain("This image uses a format this device can't display.");
    expect(label).not.toContain('Kuro');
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

  it('Given an offscreen card, When mounted, Then it keeps the placeholder and does not fetch until it intersects', async () => {
    const observers = installIntersectionObserver();
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes, createObjectUrl } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(imageBytes());
    createObjectUrl.mockResolvedValue(ok('blob:cover'));

    await act(async () => {
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/offscreen.jpg"
              alt="Manga"
              className="w-16 h-24"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      );
      await Promise.resolve();
    });

    const observer = nearObserver();
    expect(observer).toBeDefined();
    expect(observer?.rootMargin).toBe('100% 0px');
    expect(fetchBytes).not.toHaveBeenCalled();
    expect(container.querySelector('img')).toBeNull();
    const placeholder = container.firstElementChild;
    expect(placeholder?.tagName).toBe('DIV');
    expect(placeholder?.getAttribute('aria-hidden')).toBe('true');
    expect(placeholder?.className).toContain('w-16');

    // An explicit non-intersecting report still keeps the fetch gated.
    await act(async () => {
      observer?.callback(
        [{ target: placeholder, isIntersecting: false } as unknown as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
    });
    expect(fetchBytes).not.toHaveBeenCalled();

    await act(async () => {
      observer?.callback(
        [{ target: placeholder, isIntersecting: true } as unknown as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
    });
    await flush();

    expect(fetchBytes).toHaveBeenCalledTimes(1);
    expect(observer?.disconnect).toHaveBeenCalled();
    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('blob:cover');
    expect(image?.getAttribute('loading')).toBe('lazy');
    act(() => root.unmount());

    // Remounting a cover that is already hot in memory paints on Frame 1 without
    // allocating an IntersectionObserver or flashing a placeholder.
    observers.instances = [];
    const secondContainer = document.createElement('div');
    const secondRoot = createRoot(secondContainer);
    act(() => {
      secondRoot.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/offscreen.jpg"
              alt="Manga"
              className="w-16 h-24"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      );
    });
    expect(observers.instances).toHaveLength(0);
    expect(secondContainer.querySelector('img')?.getAttribute('src')).toBe('blob:cover');
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    act(() => secondRoot.unmount());
  });

  it('Given an offscreen card that unmounts before intersecting, Then the observer disconnects and nothing is fetched', async () => {
    installIntersectionObserver();
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes } = await createImageCacheFixture();

    await act(async () => {
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/never-seen.jpg"
              alt="Manga"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      );
      await Promise.resolve();
    });

    const observer = nearObserver();
    expect(observer?.observe).toHaveBeenCalledTimes(1);
    await act(async () => {
      root.unmount();
    });
    expect(observer?.disconnect).toHaveBeenCalled();
    expect(fetchBytes).not.toHaveBeenCalled();
  });

  it('Given IntersectionObserver is unavailable, When mounted, Then the cover still loads eagerly', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes, createObjectUrl } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(imageBytes());
    createObjectUrl.mockResolvedValue(ok('blob:eager'));

    await act(async () => {
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/eager.jpg"
              alt="Manga"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      );
    });
    await flush();

    expect(fetchBytes).toHaveBeenCalledTimes(1);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:eager');
    act(() => root.unmount());
  });

  it('Given a cover that failed, Then its box shows the title initial, and the art fades in over it once images work', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const container = document.createElement('div');
    const root = createRoot(container);
    const { db, adapter, fetchBytes, createObjectUrl } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(ok(undefined));
    createObjectUrl.mockResolvedValue(ok('blob:back'));

    await act(async () => {
      root.render(
        <LocaleScope>
          <CoverCacheProvider db={db} adapter={adapter}>
            <CachedCoverImage
              providerId="p"
              mangaId="m"
              remoteUrl="https://uploads.mangadex.org/covers/down.jpg"
              alt="The Cloudtop Gardeners"
              className="w-16 h-24 object-cover"
            />
          </CoverCacheProvider>
        </LocaleScope>,
      );
    });
    await flush();

    const card = container.querySelector('[data-cover-initial]');
    expect(card?.textContent).toBe('C');
    expect(card?.getAttribute('role')).toBe('img');
    expect(card?.getAttribute('aria-label')).toBe('The Cloudtop Gardeners');
    expect(card).toHaveClass('w-16', 'h-24');
    expect(container.querySelector('img')).toBeNull();

    fetchBytes.mockResolvedValue(imageBytes());
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await flush();

    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('blob:back');
    expect(image).toHaveClass('motion-safe:image-arrive');
    // The same card is still there, under the image; the image alone names the title now.
    expect(image?.parentElement).toBe(card);
    expect(card?.hasAttribute('role')).toBe(false);
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it.each([
    ['loaded', imageBytes()],
    ['failed', ok(undefined)],
  ] as const)(
    'Given a card whose cover is %s, Then its button says the title once',
    async (state, bytes) => {
      vi.stubGlobal('IntersectionObserver', undefined);
      const container = document.createElement('div');
      document.body.append(container);
      const root = createRoot(container);
      const { db, adapter, fetchBytes, createObjectUrl } = await createImageCacheFixture();
      fetchBytes.mockResolvedValue(bytes);
      createObjectUrl.mockResolvedValue(ok('blob:cover'));
      await act(async () => {
        root.render(
          <LocaleScope>
            <CoverCacheProvider db={db} adapter={adapter}>
              <CachedMangaCard manga={KURO} />
            </CoverCacheProvider>
          </LocaleScope>,
        );
      });
      await flush();

      const cover = container.querySelector('[data-cached-cover]')!;
      expect(cover.querySelector('img') !== null).toBe(state === 'loaded');
      expect(cover.querySelector('[data-cover-initial]') !== null).toBe(state === 'failed');
      expect(cover.closest('button')).toHaveAccessibleName('Kuro');
      act(() => root.unmount());
      container.remove();
    },
  );

  it.each([
    ['grid', true],
    ['rail', true],
    ['cover', false],
    ['tile', false],
    ['line', false],
  ] as const)(
    'Given a failed cover on a %s card, Then the initial fills the cover box, lifted only over a fade: %s',
    async (variant, lifted) => {
      vi.stubGlobal('IntersectionObserver', undefined);
      const container = document.createElement('div');
      const root = createRoot(container);
      const { db, adapter, fetchBytes } = await createImageCacheFixture();
      fetchBytes.mockResolvedValue(ok(undefined));
      await act(async () => {
        root.render(
          <LocaleScope>
            <CoverCacheProvider db={db} adapter={adapter}>
              <CachedMangaCard manga={KURO} variant={variant} />
            </CoverCacheProvider>
          </LocaleScope>,
        );
      });
      await flush();

      const card = container.querySelector('[data-manga-cover] [data-cover-initial]');
      expect(card?.textContent).toBe('K');
      expect(card).toHaveClass('h-full', 'w-full');
      const box = card!.closest('[data-cached-cover]')!;
      expect(box).toHaveClass('h-full', 'w-full');
      expect(box.classList.contains('cover-initial-rise-60')).toBe(lifted);
      act(() => root.unmount());
    },
  );
});
