// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getDefaultReaderSettings, toChapterPageId } from '@app/shared';
import { activateLocale } from '@/i18n/runtime';
import { LocaleScope } from '@/i18n/LocaleScope';
import { LocalizedReaderScreen } from '@/features/reader';
import { readerScreenLabels } from '@/features/reader/reader-labels';
import { i18n } from '@/i18n/runtime';
import { toReaderEngineSettings, type ReaderPageData } from '@app/reader/core';

const cacheState = vi.hoisted(() => ({
  context: null as unknown,
  cachedPageIndexes: [] as number[],
}));

vi.mock('@app/cache', () => ({
  createPageDecodePool: () => ({
    setPlan: () => {},
    snapshot: () => ({ decoded: 0, pending: 0, released: 0, failures: 0 }),
    dispose: () => {},
  }),
  isImageFormatFailureCode: () => false,
  holdReaderLocks: vi.fn<(chapter: unknown) => () => void>(() => () => {}),
  evictCacheToLimit: vi.fn<() => Promise<{ evictedCount: number; failedBlobKeys: string[] }>>(
    async () => ({ evictedCount: 0, failedBlobKeys: [] }),
  ),
  listCachedChapterPageIndexes: vi.fn<() => Promise<number[]>>(
    async () => cacheState.cachedPageIndexes,
  ),
  markChapterPagesAsRead: vi.fn<() => Promise<void>>(async () => {}),
  prefetchChapterPages: vi.fn<() => Promise<unknown>>(async () => ({})),
  useCoverCacheContext: () => cacheState.context,
  usePageObjectUrl: () => ({
    src: undefined,
    failed: false,
    failure: undefined,
    retry: () => {},
    reportLoaded: () => {},
    reportFailed: () => {},
  }),
}));

vi.mock('@app/design-system/motion', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@app/design-system/motion');
  return {
    ...actual,
    useReducedMotion: () => true,
    useGsapContext: () => {},
    settingsDrawerTransition: vi.fn<() => { eventCallback: () => void }>(() => ({
      eventCallback: () => {},
    })),
  };
});

vi.mock('@gsap/react', () => ({
  useGSAP: vi.fn<(callback: () => void, config?: { scope?: { current?: unknown } }) => () => void>(
    (callback, config) => {
      if (config?.scope?.current) callback();
      return () => {};
    },
  ),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= ResizeObserverStub;

if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

beforeEach(() => {
  cacheState.context = null;
  cacheState.cachedPageIndexes = [];
});

afterEach(async () => {
  cleanup();
  document.body.innerHTML = '';
  await activateLocale('en');
});

function buildData(): ReaderPageData {
  const settings = { ...getDefaultReaderSettings(), pageLayout: 'single' as const };
  const pages = Array.from({ length: 5 }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.jpg`, width: 800, height: 1200 },
  }));
  return {
    chapter: { id: 'chapter-1', mangaId: 'manga-1', title: 'Chapter 1', pages, pageCount: 5 },
    mangaId: 'manga-1' as ReaderPageData['mangaId'],
    chapterId: 'chapter-1' as ReaderPageData['chapterId'],
    providerId: 'mangadex',
    initialPageIndex: 0,
    settings,
    globalSettings: settings,
    titleOverrides: {},
    engineSettings: toReaderEngineSettings(settings, { titleOverrides: {} }),
  };
}

describe('Spanish reader package seam', () => {
  it('renders the chrome, shortcuts help and quick settings sheet in Spanish', async () => {
    await activateLocale('es');
    render(
      <LocaleScope>
        <LocalizedReaderScreen
          data={buildData()}
          isLoading={false}
          isError={false}
          chromeVisible
          onToggleChrome={() => {}}
          onMarkRead={() => {}}
          onResetTitleSettings={() => {}}
        />
      </LocaleScope>,
    );

    const toolbar = await screen.findByRole('toolbar', { name: 'Controles del lector' });
    expect(toolbar).toBeInTheDocument();
    for (const name of [
      'Ajustes',
      'Más controles del lector',
      'Página anterior',
      'Página siguiente',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('group', { name: 'Vista' })).toBeInTheDocument();
    for (const name of ['Individual', 'Doble', 'Tira']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }

    // Shortcuts help: the `?` key opens the localized help dialog.
    fireEvent.keyDown(window, { key: '?' });
    const help = await screen.findByRole('dialog', { name: 'Atajos de teclado' });
    expect(help).toBeInTheDocument();
    for (const group of ['Navegación', 'Controles', 'Capítulo']) {
      expect(screen.getByRole('region', { name: group })).toBeInTheDocument();
    }
    expect(within(help).getByText('Mostrar u ocultar controles')).toBeInTheDocument();
    expect(within(help).getByText('Página siguiente')).toBeInTheDocument();
    fireEvent.keyDown(help, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Atajos de teclado' })).toBeNull(),
    );

    // Quick settings sheet body.
    fireEvent.click(screen.getByRole('button', { name: 'Ajustes' }));
    const sheet = await screen.findByRole('dialog', { name: 'Ajustes del lector' });
    const quick = within(sheet);
    // The scope comes first; its help names the open series.
    expect(quick.getAllByRole('radiogroup')[0]).toHaveAccessibleName('Se aplica a');
    expect(quick.getByRole('radio', { name: 'Este título' })).toBeChecked();
    expect(quick.getByRole('radio', { name: 'Todos los títulos' })).not.toBeChecked();
    expect(sheet).toHaveTextContent('Los cambios se aplican solo a');
    expect(quick.getByRole('heading', { name: 'Lectura' })).toBeInTheDocument();
    expect(quick.getByRole('heading', { name: 'Teclado' })).toBeInTheDocument();
    expect(quick.getByText('Modo de lectura')).toBeInTheDocument();
    expect(quick.getByText('Disposición de página')).toBeInTheDocument();
    expect(quick.getByRole('radiogroup', { name: 'Ajuste de página' })).toBeInTheDocument();
    expect(quick.getAllByRole('radio', { name: 'Automático' }).length).toBe(3);
    expect(quick.getByRole('radio', { name: 'De derecha a izquierda' })).toBeInTheDocument();
    for (const name of ['Negro', 'Escenario', 'Grafito', 'Papel', 'Blanco']) {
      expect(quick.getByRole('radio', { name })).toBeInTheDocument();
    }
    expect(quick.getByLabelText('Personalizado')).toHaveAttribute('type', 'color');
    expect(quick.getByRole('button', { name: 'Listo' })).toBeInTheDocument();
    expect(
      quick.getByRole('button', { name: /Restablecer ajustes del título/ }),
    ).toBeInTheDocument();
    expect(quick.getByRole('button', { name: /Todos los atajos/ })).toBeInTheDocument();
  });

  it('resolves the new reader labels deterministically in English and Spanish', async () => {
    await activateLocale('en');
    const en = readerScreenLabels(i18n);
    expect(en.pageOf(3, 20)).toBe('Page 3 of 20');
    expect(en.chapterNumber('4')).toBe('Ch. 4');
    expect(en.loadFailed(2)).toBe("Page 2 didn't load");
    expect(en.loadFailedReason).toBe('The page image could not be loaded. Try again.');
    expect(en.chapterCompleteEyebrow('2')).toBe('CHAPTER 2 COMPLETE');
    expect(en.readChapterNumber('3')).toBe('Read Ch. 3');
    expect(en.pagesRead(1)).toBe('1 page · read');
    expect(en.pagesRead(37)).toBe('37 pages · read');
    expect(en.pageEvent(undefined)).toBe('Page ?');
    expect(en.prefetchEvent(3)).toBe('Prefetch 3');
    expect(en.currentChoice('Smart spread')).toBe('Current choice: Smart spread');
    expect(en.layoutStartsPaged('right to left')).toBe(
      'Page layout starts paged reading, right to left. Strip is still available in Reading mode.',
    );
    expect(en.offlinePages([1, 4, 5])).toBe('Offline: pages 1, 4 and 5 are not saved locally.');
    expect(readerScreenLabels(i18n).offlinePages([1, 4, 5])).toBe(en.offlinePages([1, 4, 5]));

    await activateLocale('es');
    const es = readerScreenLabels(i18n);
    expect(es.pageOf(3, 20)).toBe('Página 3 de 20');
    expect(es.chapterNumber('4')).toBe('Cap. 4');
    expect(es.loadFailed(2)).toBe('La página 2 no se cargó');
    expect(es.loadFailedReason).toBe(
      'No se pudo cargar la imagen de la página. Inténtalo de nuevo.',
    );
    expect(es.chapterCompleteEyebrow('2')).toBe('CAPÍTULO 2 COMPLETADO');
    expect(es.readChapterNumber('3')).toBe('Leer cap. 3');
    expect(es.pagesRead(1)).toBe('1 página · leído');
    expect(es.pagesRead(37)).toBe('37 páginas · leído');
    expect(es.pageEvent(undefined)).toBe('Página ?');
    expect(es.prefetchEvent(3)).toBe('Precarga 3');
    expect(es.currentChoice('Doble página inteligente')).toBe(
      'Elección actual: Doble página inteligente',
    );
    expect(es.layoutStartsPaged('de derecha a izquierda')).toBe(
      'El diseño de página inicia la lectura paginada, de derecha a izquierda. La tira sigue disponible en Modo de lectura.',
    );
    expect(es.offlinePages([1, 4, 5])).toBe(
      'Sin conexión: las páginas 1, 4 y 5 no están guardadas localmente.',
    );
    expect(es.offlinePages([3])).toBe('Sin conexión: la página 3 no está guardada localmente.');
    expect(es.formatFailure('mime-mismatch')).toBe(
      'Esta imagen no coincide con el tipo que declaró su origen.',
    );
    expect(readerScreenLabels(i18n).offlinePages([1, 4, 5])).toBe(es.offlinePages([1, 4, 5]));
  });
});
