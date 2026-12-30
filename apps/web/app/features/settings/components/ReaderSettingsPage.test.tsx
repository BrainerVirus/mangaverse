/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { getDefaultReaderSettings, toChapterPageId, type ReaderSettings } from '@app/shared';
import { ReaderSettingsPage } from './ReaderSettingsPage.js';

describe('ReaderSettingsPage', () => {
  it('marks a title-scoped page and resets that title overrides', () => {
    const onReset = vi.fn<() => void>();

    render(
      <ReaderSettingsPage
        settings={getDefaultReaderSettings()}
        isLoading={false}
        isError={false}
        onChange={() => {}}
        titleScope={{ onReset }}
      />,
    );

    expect(screen.getByText('Changes here apply only to this title.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reset title settings' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('Given a title reading in Auto and a tall chapter, the row says what the pages get and what other titles use', () => {
    const globalSettings = { ...getDefaultReaderSettings(), readingMode: 'rtl' } as const;
    render(
      <ReaderSettingsPage
        settings={{ ...globalSettings, readingMode: 'auto' }}
        globalSettings={globalSettings}
        titleScope={{ overrides: { readingMode: 'auto' }, onReset: () => {} }}
        chapterContext={{
          pages: [
            {
              id: toChapterPageId('page-1'),
              index: 0,
              image: { url: 'https://example.test/1.jpg', width: 800, height: 4000 },
            },
          ],
          tags: ['Action'],
        }}
        isLoading={false}
        isError={false}
        onChange={() => {}}
      />,
    );

    const mode = screen.getByRole('combobox', { name: 'Reading mode' }).closest('li');
    expect(mode).toHaveTextContent('Strip (page shape) · Other titles: Right to left');
    const fit = screen.getByRole('combobox', { name: 'Page fit' }).closest('li');
    expect(fit).toHaveTextContent('Fit width');
    // A row the title leaves alone, and that applies as it reads, says nothing more.
    expect(fit).not.toHaveTextContent('Other titles');
  });

  it('Given the global reader settings, only the six section headings show and Advanced starts collapsed', () => {
    const onResetGlobal = vi.fn<() => void>();
    render(
      <ReaderSettingsPage
        settings={getDefaultReaderSettings()}
        isLoading={false}
        isError={false}
        onChange={() => {}}
        onResetGlobal={onResetGlobal}
      />,
    );
    for (const heading of ['Reading', 'Navigation', 'Display', 'Behavior', 'Performance']) {
      expect(screen.getByText(heading, { exact: true })).toBeVisible();
    }
    expect(screen.getByRole('button', { name: 'Advanced' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByRole('switch', { name: 'Data saver' })).toHaveAccessibleDescription(
      /Load only the page being read/,
    );
    expect(screen.getByText(/Load only the page being read/)).toHaveClass('sr-only');
    expect(screen.queryByRole('combobox', { name: 'Spread offset' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset global settings' }));
    expect(onResetGlobal).toHaveBeenCalledOnce();
  });

  it('Given the full settings, a toggle saves just its own field and Advanced reveals the threshold and zoom controls', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    const onInteractionEnd = vi.fn<() => void>();
    render(
      <ReaderSettingsPage
        settings={{ ...getDefaultReaderSettings(), prefetchBudgetBytes: 300 * 1024 * 1024 }}
        isLoading={false}
        isError={false}
        onChange={onChange}
        onInteractionEnd={onInteractionEnd}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Prefetch budget' })).toHaveTextContent(
      '300 MB (custom)',
    );
    expect(screen.getByRole('slider', { name: 'Max strip width' })).toHaveAttribute(
      'aria-valuetext',
      '100% (auto)',
    );
    expect(
      screen.queryByRole('slider', { name: 'Next-chapter threshold' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }));
    expect(screen.getByRole('slider', { name: 'Next-chapter threshold' })).toHaveAttribute(
      'aria-valuetext',
      '25%',
    );
    expect(screen.getByRole('slider', { name: 'Minimum zoom' })).toHaveAttribute(
      'aria-valuetext',
      '100%',
    );
    expect(screen.getByRole('slider', { name: 'Maximum zoom' })).toHaveAttribute(
      'aria-valuetext',
      '300%',
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Data saver' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ dataSaver: true });
    expect(onInteractionEnd).toHaveBeenCalledOnce();
  });

  it('Given the background color picker, When the colour changes and the field blurs, Then it updates the draft and commits once', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    const onInteractionEnd = vi.fn<() => void>();
    render(
      <ReaderSettingsPage
        settings={getDefaultReaderSettings()}
        isLoading={false}
        isError={false}
        onChange={onChange}
        onInteractionEnd={onInteractionEnd}
      />,
    );
    const color = screen.getByRole('radio', { name: 'Custom' });
    expect(color).toHaveAttribute('type', 'color');
    expect(screen.getByRole('radio', { name: 'Black' })).toBeChecked();
    expect(color).toHaveValue('#000000');
    fireEvent.change(color, { target: { value: '#2a2a2c' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ backgroundColor: '#2a2a2c' });
    expect(onInteractionEnd).not.toHaveBeenCalled();
    fireEvent.blur(color);
    expect(onInteractionEnd).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('radio', { name: 'Paper' }));
    expect(onChange).toHaveBeenLastCalledWith({ backgroundColor: '#efe9dd' });
    expect(onInteractionEnd).toHaveBeenCalledTimes(2);
  });

  it('Given the background colours, When the arrow keys move, Then they reach the custom colour and come round again', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    render(
      <ReaderSettingsPage
        settings={getDefaultReaderSettings()}
        isLoading={false}
        isError={false}
        onChange={onChange}
      />,
    );
    const white = screen.getByRole('radio', { name: 'White' });
    const custom = screen.getByRole('radio', { name: 'Custom' });
    white.focus();
    fireEvent.keyDown(white, { key: 'ArrowRight' });
    expect(custom).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(custom, { key: 'ArrowLeft' });
    expect(white).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith({ backgroundColor: '#ffffff' });
  });

  it('Given the strip gap, When the focused slider steps, Then it updates and commits only that setting', () => {
    const onChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
    const onInteractionEnd = vi.fn<() => void>();
    const { container, rerender } = render(
      <ReaderSettingsPage
        settings={getDefaultReaderSettings()}
        isLoading={false}
        isError={false}
        onChange={onChange}
        onInteractionEnd={onInteractionEnd}
      />,
    );
    const slider = screen.getByRole('slider', { name: 'Strip gap' });
    expect(slider).toHaveAccessibleDescription(/space/i);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ verticalGapPx: 1 });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    // A keyboard run saves through the page's debounced writer, not one write per key.
    expect(onInteractionEnd).not.toHaveBeenCalled();

    const track = container.querySelector('.slider-track')!;
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 6));
    fireEvent.pointerDown(track, {
      button: 0,
      clientX: 100,
      clientY: 3,
      pointerId: 1,
      pointerType: 'mouse',
    });
    expect(onChange).toHaveBeenLastCalledWith({ verticalGapPx: 32 });
    // The real page paints the new cache value before the pointer lifts; mirror it.
    rerender(
      <ReaderSettingsPage
        settings={{ ...getDefaultReaderSettings(), verticalGapPx: 32 }}
        isLoading={false}
        isError={false}
        onChange={onChange}
        onInteractionEnd={onInteractionEnd}
      />,
    );
    fireEvent.pointerUp(track, {
      button: 0,
      clientX: 100,
      clientY: 3,
      pointerId: 1,
      pointerType: 'mouse',
    });
    // A pointer edit commits once when it ends, like the old pointer-up handler.
    expect(onInteractionEnd).toHaveBeenCalledOnce();
  });
});

describe('ReaderSettingsPage branch coverage', () => {
  it('renders loading, error without retry and error with retry', () => {
    const { rerender } = render(
      <ReaderSettingsPage
        settings={getDefaultReaderSettings()}
        isLoading
        isError={false}
        onChange={() => {}}
        titleScope={{ onReset: () => {}, isResetting: true }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Resetting…' })).toBeDisabled();
    rerender(
      <ReaderSettingsPage settings={undefined} isLoading={false} isError onChange={() => {}} />,
    );
    expect(screen.getByText('Could not load reader settings')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    const onRetryLoad = vi.fn<(...args: any[]) => any>();
    rerender(
      <ReaderSettingsPage
        settings={undefined}
        isLoading={false}
        isError
        onChange={() => {}}
        onRetryLoad={onRetryLoad}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalled();
  });

  it('shows data saver labels on title effective values', () => {
    render(
      <ReaderSettingsPage
        settings={{ ...getDefaultReaderSettings(), dataSaver: true }}
        isLoading={false}
        isError={false}
        onChange={() => {}}
        titleScope={{ onReset: () => {} }}
      />,
    );
    expect(screen.getByRole('switch', { name: 'Data saver' })).toBeChecked();
    expect(screen.getAllByText(/Off \(Data saver\)/).length).toBeGreaterThan(0);
  });

  it('shows auto page layout determined per chapter', () => {
    render(
      <ReaderSettingsPage
        settings={{ ...getDefaultReaderSettings(), pageLayout: 'auto', fitMode: 'auto' }}
        isLoading={false}
        isError={false}
        onChange={() => {}}
        titleScope={{ onReset: () => {} }}
      />,
    );
    expect(screen.getAllByText(/Determined per chapter/).length).toBeGreaterThan(0);
  });
});

describe('ReaderSettingsPage more branches', () => {
  it('shows non-auto layout settings and data saver page counts on title values', () => {
    render(
      <ReaderSettingsPage
        settings={{
          ...getDefaultReaderSettings(),
          dataSaver: true,
          pageLayout: 'double',
          fitMode: 'contain',
        }}
        isLoading={false}
        isError={false}
        onChange={() => {}}
        titleScope={{ onReset: () => {}, isResetting: true }}
      />,
    );
    expect(screen.getAllByText(/0 pages \(Data saver\)/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Resetting…' })).toBeDisabled();
  });

  it('shows reduced-motion page transition note when motion is reduced', () => {
    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn<(...args: any[]) => any>((query: string) => ({
        matches: query.includes('reduced-motion'),
        media: query,
        addEventListener: vi.fn<(...args: any[]) => any>(),
        removeEventListener: vi.fn<(...args: any[]) => any>(),
        addListener: vi.fn<(...args: any[]) => any>(),
        removeListener: vi.fn<(...args: any[]) => any>(),
        dispatchEvent: vi.fn<(...args: any[]) => any>(),
      })),
    });
    try {
      render(
        <ReaderSettingsPage
          settings={getDefaultReaderSettings()}
          isLoading={false}
          isError={false}
          onChange={() => {}}
          titleScope={{ onReset: () => {} }}
        />,
      );
      expect(screen.getAllByText(/None \(reduced motion\)/).length).toBeGreaterThan(0);
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: original });
    }
  });
});
