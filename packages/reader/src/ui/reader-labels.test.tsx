// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ImageCacheFailure } from '@app/cache';
import {
  CachedPageImage,
  chapterNumberLabel,
  compactReadingLabel,
  ReaderBackPill,
  ReaderChrome,
  ReaderProgressRail,
} from './index.js';

const failureState = vi.hoisted(() => ({
  failure: { code: 'mime-mismatch', message: 'original' } as ImageCacheFailure,
  retry: vi.fn<() => void>(),
}));

vi.mock('@app/cache', () => ({
  isImageFormatFailureCode: (code: string) =>
    code === 'unsupported-format' || code === 'unrecognized-format' || code === 'mime-mismatch',
  useCoverCacheContext: () => ({}),
  usePageObjectUrl: () => ({
    src: undefined,
    failed: true,
    failure: failureState.failure,
    retry: failureState.retry,
    reportLoaded: () => {},
    reportFailed: () => {},
  }),
}));

vi.mock('@app/design-system/motion', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@app/design-system/motion');
  return {
    ...actual,
    useReducedMotion: () => false,
    chromeShow: vi.fn<(...args: unknown[]) => unknown>(),
    chromeHide: vi.fn<(...args: unknown[]) => unknown>(),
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

beforeEach(() => {
  failureState.failure = { code: 'mime-mismatch', message: 'original' };
  failureState.retry.mockClear();
});

afterEach(cleanup);

describe('reader UI label props', () => {
  it('renders the English defaults unchanged and supplied labels verbatim', () => {
    render(<ReaderBackPill />);
    expect(screen.getByRole('button', { name: 'Close reader' })).toBeInTheDocument();

    render(
      <ReaderBackPill
        labels={{ closeReader: 'Cerrar lector', closesReader: 'Cierra el lector' }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Cerrar lector' })).toBeInTheDocument();
    cleanup();

    render(<ReaderBackPill label="Serie · Cap. 1" labels={{ closesReader: 'Cierra el lector' }} />);
    expect(screen.getByRole('button', { description: 'Cierra el lector' })).toBeInTheDocument();
  });

  it('takes the progress rail name and value text from labels, keeping the legacy ariaLabel override', () => {
    const { rerender } = render(
      <ReaderProgressRail value={3} min={1} max={20} onChange={() => {}} />,
    );
    expect(screen.getByRole('slider', { name: 'Page slider' })).toHaveAttribute(
      'aria-valuetext',
      'Page 3 of 20',
    );

    rerender(
      <ReaderProgressRail
        value={3}
        min={1}
        max={20}
        onChange={() => {}}
        labels={{
          slider: 'Deslizador de página',
          pageOf: (value, max) => `Página ${value} de ${max}`,
        }}
      />,
    );
    expect(screen.getByRole('slider', { name: 'Deslizador de página' })).toHaveAttribute(
      'aria-valuetext',
      'Página 3 de 20',
    );

    rerender(
      <ReaderProgressRail
        value={3}
        min={1}
        max={20}
        onChange={() => {}}
        ariaLabel="Control de avance"
        labels={{ slider: 'Deslizador de página' }}
      />,
    );
    expect(screen.getByRole('slider', { name: 'Control de avance' })).toBeInTheDocument();
  });

  it('renders chrome labels, mode names and the compact chapter prefix from Spanish labels', () => {
    render(
      <ReaderChrome
        visible
        currentPage={2}
        totalPages={8}
        seriesTitle="Kuro no Shoukanshi"
        chapterTitle="Ch. 2"
        onClose={() => {}}
        onModeChange={() => {}}
        onOpenChapterActions={() => {}}
        onToggleFullscreen={() => {}}
        onOpenShortcuts={() => {}}
        onPreviousChapter={() => {}}
        onNextChapter={() => {}}
        labels={{
          controls: 'Controles del lector',
          previousChapter: 'Capítulo anterior',
          settings: 'Ajustes',
          chapters: 'Capítulos',
          moreControls: 'Más controles del lector',
          keyboardShortcuts: 'Atajos de teclado',
          maximize: 'Maximizar',
          nextChapter: 'Capítulo siguiente',
          previousPage: 'Página anterior',
          nextPage: 'Página siguiente',
          view: 'Vista',
          modes: { single: 'Individual', double: 'Doble', scroll: 'Tira' },
          chapterNumber: (number) => `Cap. ${number}`,
          slider: 'Deslizador de página',
          pageOf: (value, max) => `Página ${value} de ${max}`,
          closeReader: 'Cerrar lector',
          closesReader: 'Cierra el lector',
        }}
      />,
    );

    expect(screen.getByRole('toolbar', { name: 'Controles del lector' })).toBeInTheDocument();
    for (const name of [
      'Capítulo anterior',
      'Ajustes',
      'Capítulos',
      'Más controles del lector',
      'Atajos de teclado',
      'Maximizar',
      'Capítulo siguiente',
      'Página anterior',
      'Página siguiente',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('group', { name: 'Vista' })).toBeInTheDocument();
    for (const name of ['Individual', 'Doble', 'Tira']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('slider', { name: 'Deslizador de página' })).toHaveAttribute(
      'aria-valuetext',
      'Página 2 de 8',
    );
    const back = screen.getByRole('button', { description: 'Cierra el lector' });
    // The title control: the series, then the localized chapter number and the page.
    expect(back).toContainElement(screen.getByText('Kuro no Shoukanshi'));
    expect(back).toContainElement(screen.getByText('Cap. 2'));
    expect(back).toHaveAccessibleName('Kuro no Shoukanshi Cap. 2 · 2 / 8');
  });

  it('formats the chapter number through the supplied formatter with the default unchanged', () => {
    expect(chapterNumberLabel('Chapter 12: Door')).toBe('Ch. 12');
    expect(chapterNumberLabel('Chapter 12: Door', (number) => `Cap. ${number}`)).toBe('Cap. 12');
    expect(compactReadingLabel('Serie', 'Ch. 4', (number) => `Cap. ${number}`)).toBe(
      'Cap. 4 · Serie',
    );
    expect(compactReadingLabel('Serie', 'Ch. 4')).toBe('Ch. 4 · Serie');
  });

  it('renders page failure copy from labels, keyed by the typed format code', () => {
    const { rerender } = render(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={1}
        remoteUrl="https://example.com/2.jpg"
        onSkip={() => {}}
        onBack={() => {}}
      />,
    );
    // English defaults stay byte-identical to the source copy.
    expect(screen.getByText('This page can’t be displayed')).toBeInTheDocument();
    expect(
      screen.getByText("This image doesn't match the type its source declared."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip page' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();

    const labels = {
      loadFailed: (pageNumber: number) => `No se pudo cargar la página ${pageNumber}`,
      retry: 'Reintentar',
      skipPage: 'Saltar página',
      back: 'Volver',
      cannotDisplay: 'Esta página no se puede mostrar',
      formatFailure: (code: 'unsupported-format' | 'unrecognized-format' | 'mime-mismatch') =>
        ({
          'unsupported-format': 'Formato no compatible.',
          'unrecognized-format': 'Formato no reconocido.',
          'mime-mismatch': 'El tipo no coincide.',
        })[code],
    };
    rerender(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={1}
        remoteUrl="https://example.com/2.jpg"
        onSkip={() => {}}
        onBack={() => {}}
        labels={labels}
      />,
    );
    expect(screen.getByText('Esta página no se puede mostrar')).toBeInTheDocument();
    expect(screen.getByText('El tipo no coincide.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saltar página' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver' })).toBeInTheDocument();

    failureState.failure = { code: 'network', message: 'offline' };
    rerender(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={1}
        remoteUrl="https://example.com/2.jpg"
        onSkip={() => {}}
        onBack={() => {}}
        labels={labels}
      />,
    );
    expect(screen.getByText('No se pudo cargar la página 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saltar página' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver' })).toBeInTheDocument();
  });
});
