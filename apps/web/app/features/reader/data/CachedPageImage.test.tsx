// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CachedPageImage } from '@app/reader/ui';
import {
  configureByteFetchScheduler,
  CoverCacheProvider,
  resetByteFetchScheduler,
  storePageInCache,
} from '@app/cache';
import { err, ok } from '@app/shared';
import { createImageCacheFixture, imageBytes } from '@/__tests__/fixtures/image-cache.js';

beforeEach(() => {
  resetByteFetchScheduler();
  configureByteFetchScheduler({ minSpacingMs: 0 });
});

afterEach(() => {
  resetByteFetchScheduler();
});

async function setup() {
  const fixture = await createImageCacheFixture();
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = (image: ReactNode) =>
    act(async () =>
      root.render(
        <CoverCacheProvider db={fixture.db} adapter={fixture.adapter}>
          {image}
        </CoverCacheProvider>,
      ),
    );
  return { ...fixture, container, root, render };
}

describe('CachedPageImage recovery', () => {
  it('applies the requested image rendering and reports one load metric', async () => {
    const { container, root, render, db, adapter, createObjectUrl } = await setup();
    createObjectUrl.mockResolvedValue(ok('blob:pixel'));
    await storePageInCache({
      db,
      adapter,
      providerId: 'p',
      mangaId: 'm',
      chapterId: 'c',
      pageIndex: 3,
      remoteUrl: 'https://example.com/3.png',
      data: (() => {
        const bytes = new Uint8Array(2048);
        bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        return bytes.buffer;
      })(),
      mimeType: 'image/png',
    });
    const onMetric = vi.fn<(metric: unknown) => void>();
    await render(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={3}
        remoteUrl="https://example.com/3.png"
        imageRendering="pixelated"
        onMetric={onMetric}
      />,
    );
    const image = container.querySelector('img');
    expect(image?.className).toContain('image-pixelated');
    await act(async () => image?.dispatchEvent(new Event('load')));
    expect(onMetric).toHaveBeenCalledTimes(1);
    expect(onMetric).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'loaded', fromCache: true, byteSize: 2048 }),
    );
    act(() => root.unmount());
  });

  it('shows a failed page and retries the mounted image', async () => {
    const { container, root, render, fetchBytes, createObjectUrl } = await setup();
    fetchBytes
      .mockResolvedValueOnce(err({ code: 'network', message: 'offline' }))
      .mockResolvedValue(imageBytes());
    createObjectUrl.mockResolvedValue(ok('blob:recovered'));
    await render(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={0}
        remoteUrl="https://example.com/1.png"
      />,
    );
    expect(container.textContent).toContain("Page 1 didn't load");
    expect(container.textContent).toContain('The page image could not be loaded. Try again.');
    expect(container.querySelector('[data-testid="reader-failed-page-art"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="reader-failed-page-art"] [data-panel-sketch]'),
    ).not.toBeNull();
    const retry = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Retry',
    );
    expect(retry).toBeDefined();
    await act(async () => retry?.click());
    expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:recovered');
    expect(fetchBytes).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
  });

  it('Given an overlay, When the source arrives, Then the same overlay node stays and learns the page is ready', async () => {
    const { container, root, render, fetchBytes, createObjectUrl } = await setup();
    let release: (value: ReturnType<typeof imageBytes>) => void = () => {};
    fetchBytes.mockReturnValue(new Promise((resolve) => (release = resolve)));
    createObjectUrl.mockResolvedValue(ok('blob:page'));
    await render(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={4}
        remoteUrl="https://example.com/4.png"
        renderPlaceholder={(ready) => <span data-overlay={String(ready)} />}
      />,
    );
    const overlay = container.querySelector('[data-overlay]');
    expect(overlay?.getAttribute('data-overlay')).toBe('false');
    expect(container.querySelector('img')).toBeNull();

    await act(async () => release(imageBytes()));
    expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:page');
    // Not remounted: an animation on it carries on into the dissolve.
    expect(container.querySelector('[data-overlay]')).toBe(overlay);
    expect(overlay?.getAttribute('data-overlay')).toBe('true');
    act(() => root.unmount());
  });

  it('Given an overlay, When the page fails, Then the overlay is dropped so the Retry controls stay clear', async () => {
    const { container, root, render, fetchBytes } = await setup();
    fetchBytes.mockResolvedValue(err({ code: 'network', message: 'offline' }));
    await render(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={5}
        remoteUrl="https://example.com/5.png"
        renderPlaceholder={(ready) => <span data-overlay={String(ready)} />}
      />,
    );
    expect(container.textContent).toContain("Page 6 didn't load");
    expect(container.querySelector('[data-overlay]')).toBeNull();
    act(() => root.unmount());
  });

  it('Given a JXL page mislabeled image/jpeg, Then it renders the typed format state without Retry or an image', async () => {
    const { container, root, render, fetchBytes } = await setup();
    fetchBytes.mockResolvedValue(
      ok({ data: new Uint8Array([0xff, 0x0a, 0x00, 0x01]).buffer, mimeType: 'image/jpeg' }),
    );
    await render(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={0}
        remoteUrl="https://example.com/1.jpg"
        onSkip={() => {}}
        onBack={() => {}}
      />,
    );
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.getAttribute('data-page-failure')).toBe('mime-mismatch');
    expect(alert?.textContent).toContain("This image doesn't match the type its source declared.");
    expect(container.querySelector('img')).toBeNull();
    expect([...container.querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      'Skip page',
      'Back',
    ]);
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});
