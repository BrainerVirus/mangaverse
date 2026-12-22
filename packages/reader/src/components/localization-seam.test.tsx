// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  getDefaultReaderSettings,
  toChapterPageId,
  type KeyboardShortcutAction,
} from '@app/shared';
import { defaultKeyboardShortcuts } from '@app/shared';
import { ReaderPendingStage } from './ReaderPendingStage.js';
import { ReaderShortcutsDialog } from './reader-shortcuts-dialog.js';
import { ReaderDiagnosticsPanel, ReaderSettingsSheet } from './reader-settings-sheet.js';
import { ReaderOverlays } from './ReaderOverlays.js';
import { ReaderScreen } from './ReaderScreen.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderMetricsSnapshot } from '../core/reader-metrics.js';
import type { ReaderPageData } from '../core/reader-page-data.js';

const cacheState = vi.hoisted(() => ({
  context: null as unknown,
  cachedPageIndexes: [] as number[],
}));

vi.mock('../ui/CachedPageImage.js', () => ({ CachedPageImage: () => null }));
vi.mock('@app/cache', () => ({
  createPageDecodePool: () => ({
    setPlan: () => {},
    snapshot: () => ({ decoded: 0, pending: 0, released: 0, failures: 0 }),
    dispose: () => {},
  }),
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

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

const SHORTCUT_ACTIONS_ES: Readonly<Record<KeyboardShortcutAction, string>> = {
  nextPage: 'Página siguiente',
  prevPage: 'Página anterior',
  firstPage: 'Primera página',
  lastPage: 'Última página',
  nextChapter: 'Capítulo siguiente',
  prevChapter: 'Capítulo anterior',
  toggleChrome: 'Mostrar u ocultar controles',
  toggleFullscreen: 'Alternar pantalla completa',
};

const SNAPSHOT: ReaderMetricsSnapshot = {
  pageLoads: 2,
  pageFailures: 1,
  cacheHits: 1,
  cacheMisses: 1,
  lastLoadMs: 12,
  maxLoadMs: 30,
  totalLoadMs: 42,
  prefetchRuns: 1,
  prefetchPages: 3,
  prefetchFailures: 1,
  prefetchedBytes: 2048,
  lastPrefetchMs: 9,
  totalPrefetchMs: 9,
  events: [
    { id: 1, kind: 'page', status: 'loaded', durationMs: 12, pageIndex: 0, timestamp: '' },
    { id: 2, kind: 'prefetch', status: 'failed', durationMs: 9, pages: 3, timestamp: '' },
  ],
};

function buildData(pageCount = 5): ReaderPageData {
  const settings = getDefaultReaderSettings();
  const pages = Array.from({ length: pageCount }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.jpg` },
  }));
  return {
    chapter: { id: 'chapter-1', mangaId: 'manga-1', title: 'Chapter 1', pages, pageCount },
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

function overlaysLabels() {
  return {
    close: 'Cerrar',
    chapterActionsTitle: 'Acciones del capítulo',
    markChapterRead: 'Marcar capítulo como leído',
    markChapterUnread: 'Marcar capítulo como no leído',
    markPreviousChaptersRead: 'Marcar capítulos anteriores como leídos',
    cancel: 'Cancelar',
    chapterComplete: 'Capítulo completado',
    readyForNextChapter: '¿Listo para el capítulo siguiente?',
    lastAvailableChapter: 'Has llegado al último capítulo disponible.',
    markReadAndClose: 'Marcar como leído y cerrar',
    backToChapter: 'Volver al capítulo',
    readNextChapter: 'Leer capítulo siguiente',
    chapterCompleteEyebrow: (chapterNumber: string) => `CAPÍTULO ${chapterNumber} COMPLETADO`,
    readChapterNumber: (chapterNumber: string) => `Leer cap. ${chapterNumber}`,
    pagesRead: (pageCount: number) => `${pageCount} páginas · leído`,
    nextUp: 'A continuación',
  };
}

describe('reader component label props', () => {
  it('renders the pending stage status from labels, with the English default unchanged', () => {
    const { container, rerender } = render(
      <ReaderPendingStage
        kind="loading"
        session={null}
        containerRef={() => {}}
        reducedMotion
        onClose={undefined}
      />,
    );
    expect(container.querySelector('output')?.textContent).toBe('Loading chapter…');

    rerender(
      <ReaderPendingStage
        kind="hydrating"
        session={null}
        containerRef={() => {}}
        reducedMotion
        onClose={undefined}
        labels={{ pendingLoading: 'Cargando capítulo…', pendingHydrating: 'Cargando páginas…' }}
      />,
    );
    expect(container.querySelector('output')?.textContent).toBe('Cargando páginas…');
  });

  it('renders the shortcuts help dialog from labels', () => {
    render(
      <ReaderShortcutsDialog
        open
        shortcuts={defaultKeyboardShortcuts('ltr', 'default')}
        onOpenChange={() => {}}
        labels={{
          close: 'Cerrar',
          shortcutsTitle: 'Atajos de teclado',
          shortcutsDescription: 'Tus teclas configuradas. Pulsa ? o Escape para cerrar.',
          navigationGroup: 'Navegación',
          chromeGroup: 'Controles',
          chapterGroup: 'Capítulo',
          shortcutsRow: 'Atajos de teclado',
          shortcutActions: SHORTCUT_ACTIONS_ES,
        }}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Atajos de teclado' })).toBeInTheDocument();
    for (const group of ['Navegación', 'Controles', 'Capítulo']) {
      expect(screen.getByRole('region', { name: group })).toBeInTheDocument();
    }
    expect(screen.getByText('Mostrar u ocultar controles')).toBeInTheDocument();
    expect(
      screen
        .getByRole('dialog', { name: 'Atajos de teclado' })
        .querySelector('[data-dialog-close]')
        ?.getAttribute('aria-label'),
    ).toBe('Cerrar');
  });

  it('renders the diagnostics panel rows, statuses and events from labels', () => {
    render(
      <ReaderDiagnosticsPanel
        diagnostics={SNAPSHOT}
        onClear={() => {}}
        labels={{
          diagnosticsTitle: 'Diagnósticos del lector',
          diagnosticsDescription: 'Tiempos de la sesión.',
          pagesLoaded: 'Páginas cargadas',
          pageFailures: 'Fallos de página',
          cacheHits: 'Aciertos de caché',
          cacheMisses: 'Fallos de caché',
          lastPageLoad: 'Última carga',
          slowestPageLoad: 'Carga más lenta',
          prefetchRuns: 'Precargas',
          prefetchedPages: 'Páginas precargadas',
          prefetchFailures: 'Fallos de precarga',
          prefetchedBytes: 'Bytes precargados',
          lastPrefetch: 'Última precarga',
          recentEvents: 'Eventos recientes',
          pageEvent: (pageNumber) => `Página ${pageNumber ?? '?'}`,
          prefetchEvent: (pages) => `Precarga ${pages}`,
          eventStatuses: { loaded: 'cargado', cached: 'en caché', failed: 'falló' },
          clearDiagnostics: 'Limpiar diagnósticos',
        }}
      />,
    );
    expect(screen.getByRole('region', { name: 'Diagnósticos del lector' })).toBeInTheDocument();
    expect(screen.getByText('Páginas cargadas')).toBeInTheDocument();
    expect(screen.getByText('Fallos de página')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Eventos recientes' })).toBeInTheDocument();
    expect(screen.getByText('Página 1')).toBeInTheDocument();
    expect(screen.getByText('Precarga 3')).toBeInTheDocument();
    expect(screen.getByText('cargado · 12 ms')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Limpiar diagnósticos' })).toBeInTheDocument();
  });

  it('renders the quick settings sheet body from labels', () => {
    render(
      <ReaderSettingsSheet
        open
        settings={{ ...getDefaultReaderSettings(), pageLayout: 'smartSpread' }}
        seriesTitle="Kuro"
        onClose={() => {}}
        onResetTitleSettings={() => {}}
        labels={{
          close: 'Cerrar',
          settingsTitle: 'Ajustes del lector',
          readingMode: 'Modo de lectura',
          pageLayout: 'Disposición de página',
          fitMode: 'Ajuste de página',
          stripGap: 'Espaciado de la tira',
          backgroundColor: 'Color de fondo',
          readingModes: {
            auto: 'Automático',
            rtl: 'De derecha a izquierda',
            ltr: 'De izquierda a derecha',
            vertical: 'Tira',
          },
          pageLayouts: {
            auto: 'Automático',
            single: 'Página única',
            double: 'Página doble',
            smartSpread: 'Doble página inteligente',
          },
          fitModes: {
            auto: 'Automático',
            width: 'Ajustar al ancho',
            height: 'Ajustar a la altura',
            contain: 'Ajustar a la pantalla',
            cover: 'Rellenar la pantalla',
            original: 'Tamaño original',
          },
          currentChoice: (choice) => `Elección actual: ${choice}`,
          scopeTitle: 'Este título',
          scopeGlobal: 'Todos los títulos',
          appliesTo: 'Se aplica a',
          scopeTitleHelp: 'Los cambios se aplican solo a este título.',
          scopeGlobalHelp: 'Cambios para todos los títulos.',
          scopeTitleHelpFor: (title) => `Los cambios se aplican solo a ${title}.`,
          resetTitleSettings: 'Restablecer ajustes del título',
          keyboardShortcuts: 'Atajos de teclado',
          readingSection: 'Lectura',
          layoutStripHint: 'La disposición solo se aplica a la lectura por páginas.',
          backgrounds: {
            black: 'Negro',
            stage: 'Escenario',
            graphite: 'Grafito',
            paper: 'Papel',
            white: 'Blanco',
            custom: 'Personalizado',
          },
          done: 'Listo',
        }}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Ajustes del lector' })).toBeInTheDocument();
    expect(screen.getByText('Elección actual: Doble página inteligente')).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Se aplica a' })).toBeInTheDocument();
    expect(screen.getByText('Los cambios se aplican solo a Kuro.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Lectura' })).toBeInTheDocument();
    for (const name of ['Negro', 'Escenario', 'Grafito', 'Papel', 'Blanco']) {
      expect(screen.getByRole('radio', { name })).toBeInTheDocument();
    }
    expect(screen.getByLabelText('Personalizado')).toHaveAttribute('type', 'color');
    expect(screen.getByRole('button', { name: 'Restablecer ajustes del título' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Listo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
  });

  it('renders chapter actions and transition dialog copy from labels', () => {
    render(
      <ReaderOverlays
        chapterTitle="Chapter 1"
        seriesTitle="Serie"
        sourceName={undefined}
        currentPage={1}
        totalPages={1}
        visible={false}
        phoneLayout={false}
        mode="single"
        settingsOpen={false}
        settings={getDefaultReaderSettings()}
        globalSettings={undefined}
        moreSettingsLink={null}
        status={null}
        chapterEndOpen
        chapterActionsOpen
        shortcutsOpen={false}
        diagnostics={undefined}
        settingsButtonRef={{ current: null }}
        onClose={() => {}}
        onPageChange={() => {}}
        renderPagePreview={() => null}
        renderPageThumbnail={() => null}
        chapterLanguage={undefined}
        onOpenChapters={undefined}
        chaptersButtonRef={{ current: null }}
        onShowTapZones={() => {}}
        onModeChange={() => {}}
        onOpenSettings={() => {}}
        onOpenChapterActions={() => {}}
        onToggleFullscreen={() => {}}
        shortcuts={defaultKeyboardShortcuts('ltr', 'default')}
        onCloseSettings={() => {}}
        onShortcutsOpenChange={() => {}}
        onOpenShortcuts={() => {}}
        onChangeSettings={undefined}
        onResetTitleSettings={undefined}
        onClearDiagnostics={() => {}}
        onChapterEndOpenChange={() => {}}
        onChapterActionsOpenChange={() => {}}
        onNextChapter={() => {}}
        onPreviousChapter={() => {}}
        onMarkRead={() => {}}
        onMarkPreviousRead={() => {}}
        labels={overlaysLabels()}
      />,
    );
    const actionsDialog = screen.getByRole('dialog', { name: 'Acciones del capítulo' });
    expect(actionsDialog).toBeInTheDocument();
    expect(within(actionsDialog).getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marcar capítulo como leído' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Marcar capítulos anteriores como leídos' }),
    ).toBeInTheDocument();
    const transitionDialog = screen.getByRole('dialog', {
      name: '¿Listo para el capítulo siguiente?',
    });
    expect(transitionDialog).toBeInTheDocument();
    expect(within(transitionDialog).getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.getByText('¿Listo para el capítulo siguiente?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leer capítulo siguiente' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver al capítulo' })).toBeInTheDocument();
  });
});

describe('ReaderScreen label props', () => {
  it('keeps the English default loading copy', () => {
    render(
      <ReaderScreen
        data={undefined}
        isLoading
        isError={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
      />,
    );
    expect(screen.getByTestId('reader-loading').querySelector('output')?.textContent).toBe(
      'Loading chapter…',
    );
  });

  it('renders the not-found, error, offline and empty gates from labels', () => {
    const { rerender } = render(
      <ReaderScreen
        data={undefined}
        isLoading={false}
        isError={false}
        isChapterMissing
        chromeVisible={false}
        onToggleChrome={() => {}}
        onClose={() => {}}
        labels={{
          notFoundTitle: 'Capítulo no encontrado',
          notFoundDescription: 'Este capítulo no está en el dispositivo.',
          backToLibrary: 'Volver a la biblioteca',
          closeReader: 'Cerrar lector',
        }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Capítulo no encontrado' })).toBeInTheDocument();
    expect(screen.getByText('Este capítulo no está en el dispositivo.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver a la biblioteca' })).toBeInTheDocument();

    rerender(
      <ReaderScreen
        data={undefined}
        isLoading={false}
        isError
        chromeVisible={false}
        onToggleChrome={() => {}}
        onRetry={() => {}}
        labels={{
          errorLoadTitle: 'No se pudo cargar el capítulo',
          errorLoadLocalMessage: 'Fallo local.',
          retry: 'Reintentar',
        }}
      />,
    );
    expect(screen.getByText('No se pudo cargar el capítulo')).toBeInTheDocument();
    expect(screen.getByText('Fallo local.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();

    rerender(
      <ReaderScreen
        data={undefined}
        isLoading={false}
        isError={false}
        isOffline
        chromeVisible={false}
        onToggleChrome={() => {}}
        onRetry={() => {}}
        labels={{
          offlineTitle: 'Estás sin conexión',
          offlineMessage: 'Sin datos.',
          retry: 'Reintentar',
        }}
      />,
    );
    expect(screen.getByText('Estás sin conexión')).toBeInTheDocument();
    expect(screen.getByText('Sin datos.')).toBeInTheDocument();

    rerender(
      <ReaderScreen
        data={buildData(0)}
        isLoading={false}
        isError={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
        labels={{ emptyTitle: 'No hay capítulos', emptyDescription: 'Aún no hay capítulos.' }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'No hay capítulos' })).toBeInTheDocument();
    expect(screen.getByText('Aún no hay capítulos.')).toBeInTheDocument();
  });

  it('reports chapter action status and offline pages from labels', async () => {
    cacheState.context = { db: {}, adapter: {} };
    cacheState.cachedPageIndexes = [0, 1, 3, 4];
    render(
      <ReaderScreen
        data={buildData()}
        isLoading={false}
        isError={false}
        isOffline
        chromeVisible
        onToggleChrome={() => {}}
        onMarkRead={() => {}}
        labels={{
          markedRead: 'Capítulo marcado como leído',
          markChapterRead: 'Marcar capítulo como leído',
          chapterActionsTitle: 'Acciones del capítulo',
          closeReader: 'Cerrar lector',
          offlinePages: (pages) => `Falta la página ${pages.join(', ')}`,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More reader controls' }));
    expect(screen.getByRole('dialog', { name: 'Acciones del capítulo' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Marcar capítulo como leído' }));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByTestId('reader-status')).toHaveTextContent('Capítulo marcado como leído'),
    );
    await waitFor(() =>
      expect(screen.getByTestId('reader-offline-note')).toHaveTextContent('Falta la página 3'),
    );
  });

  it('keeps the English design-system defaults when no labels are supplied', () => {
    const first = render(
      <ReaderShortcutsDialog
        open
        shortcuts={defaultKeyboardShortcuts('ltr', 'default')}
        onOpenChange={() => {}}
      />,
    );
    expect(
      screen
        .getByRole('dialog', { name: 'Keyboard shortcuts' })
        .querySelector('[data-dialog-close]')
        ?.getAttribute('aria-label'),
    ).toBe('Close');
    first.unmount();

    const second = render(
      <ReaderSettingsSheet open settings={getDefaultReaderSettings()} onClose={() => {}} />,
    );
    expect(
      within(screen.getByRole('dialog', { name: 'Reader settings' })).getByRole('button', {
        name: 'Close',
      }),
    ).toBeInTheDocument();
    second.unmount();

    const third = render(
      <ReaderScreen
        data={undefined}
        isLoading={false}
        isError
        chromeVisible={false}
        onToggleChrome={() => {}}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    third.unmount();

    render(
      <ReaderScreen
        data={buildData(0)}
        isLoading={false}
        isError={false}
        chromeVisible={false}
        onToggleChrome={() => {}}
      />,
    );
    expect(screen.getByText('No chapters available')).toBeInTheDocument();
    expect(
      screen.getByText("This manga doesn't have any chapters from this provider yet."),
    ).toBeInTheDocument();
  });
});
