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

    expect(
      screen.getByText('Reading mode, layout, gestures, and display preferences for this title.')
        .textContent,
    ).toContain('for this title');
    fireEvent.click(screen.getByRole('button', { name: 'Reset title settings' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('Given a title reading in Auto and a tall chapter, the stored global, title and effective values differ', () => {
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

    const row = screen.getByRole('group', { name: 'Reading mode values' });
    expect(row).toHaveTextContent('Stored global: Right to left');
    expect(row).toHaveTextContent('Title override: Auto');
    expect(row).toHaveTextContent('Effective: Strip (page shape)');
    expect(screen.getByRole('group', { name: 'Page fit values' })).toHaveTextContent(
      'Effective: Fit width',
    );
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
});
