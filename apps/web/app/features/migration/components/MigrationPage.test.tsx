/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MigrationPreviewReport } from '@/data/testing';

import { MigrationPage, type MigrationPageProps } from './MigrationPage.js';
import { MIGRATION_BATCH_LIMIT } from '../batch-migration.js';
import type { MigrationCandidate, MigrationSearchResult } from '../types.js';

afterEach(() => {
  cleanup();
});

const candidate: MigrationCandidate = {
  mangaId: 'm1',
  canonicalTitle: 'Solo Leveling',
  sourceProviderMangaId: 'source-1',
  sourceMappingId: 'mapping-1',
  isDefaultProvider: true,
  isActiveProvider: true,
};

const result: MigrationSearchResult = {
  providerMangaId: 'target-1',
  title: 'Solo Leveling',
  confidence: 1,
};

function pageProps(overrides: Partial<MigrationPageProps> = {}): MigrationPageProps {
  return {
    isLoading: false,
    isError: false,
    providers: [
      { id: 'source', name: 'Source', enabled: true },
      { id: 'target', name: 'Target', enabled: true },
    ],
    candidates: [candidate],
    sourceProviderId: 'source',
    targetProviderId: 'target',
    selections: {},
    searchQueries: { m1: 'Solo Leveling' },
    committedSearchQueries: { m1: 'Solo Leveling' },
    targetSearches: {
      m1: { isLoading: false, error: null, results: [result] },
    },
    preview: null,
    applyReport: null,
    applyError: null,
    canRollback: false,
    rollbackSummary: null,
    rollbackError: null,
    history: [],
    onSourceProviderChange: vi.fn<(providerId: string) => void>(),
    onTargetProviderChange: vi.fn<(providerId: string) => void>(),
    onTargetMangaIdChange: vi.fn<(mangaId: string, targetProviderMangaId: string) => void>(),
    onSearchQueryChange: vi.fn<(mangaId: string, query: string) => void>(),
    onRetryTargetSearch: vi.fn<(mangaId: string) => void>(),
    onSelectAllMatched: vi.fn<() => void>(),
    onDeselectAll: vi.fn<() => void>(),
    onPreview: vi.fn<() => void>(),
    onApply: vi.fn<() => void>(),
    onClearPreview: vi.fn<() => void>(),
    onDismissApplyStatus: vi.fn<() => void>(),
    onRollback: vi.fn<() => void>(),
    onOpenBackup: vi.fn<() => void>(),
    ...overrides,
  };
}

describe('MigrationPage target search', () => {
  it('hides results that belong to the committed query while the input is newer', () => {
    const { rerender } = render(
      <MigrationPage
        {...pageProps({
          searchQueries: { m1: 'Solo Leveling Ragnarok' },
          committedSearchQueries: { m1: 'Solo Leveling' },
        })}
      />,
    );

    expect(screen.queryByRole('button', { name: /Solo Leveling exact target-1/ })).toBeNull();
    expect(screen.getByText('Searching Target…')).toBeInTheDocument();

    rerender(<MigrationPage {...pageProps()} />);
    expect(
      screen.getByRole('button', { name: /Solo Leveling exact target-1/ }),
    ).toBeInTheDocument();
  });

  it('shows the retry as loading instead of keeping the old row error', () => {
    render(
      <MigrationPage
        {...pageProps({
          targetSearches: {
            m1: { isLoading: true, error: 'provider unavailable', results: [] },
          },
        })}
      />,
    );

    expect(screen.queryByText('provider unavailable')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByText('Searching Target…')).toBeInTheDocument();
  });
});

describe('MigrationPage library hand-off', () => {
  it('warns that the selection spans multiple source providers and asks to choose one', () => {
    render(
      <MigrationPage
        {...pageProps({
          sourceProviderId: null,
          requestedMangaIds: ['m1', 'm2'],
          requestedSourceProviderIds: ['source', 'target'],
        })}
      />,
    );

    expect(screen.getByText('Multiple source providers in this selection')).toBeInTheDocument();
    expect(
      screen.getByText(/preferred provider mapping across Source, Target/),
    ).toBeInTheDocument();
    expect(screen.getByText(/choose the provider whose mappings/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Migration candidates' })).toBeNull();
  });

  it('lists stale requested ids with titles and keeps the list out of the description paragraph', () => {
    render(
      <MigrationPage
        {...pageProps({
          requestedMangaIds: ['m1', 'gone'],
          requestedSourceProviderIds: ['source'],
          skippedRequestedIds: ['gone'],
          requestedTitles: { gone: 'Deleted Title' },
        })}
      />,
    );

    expect(screen.getByText('Some selected titles were skipped')).toBeInTheDocument();
    expect(
      screen.getByText(/no longer in the library or have no mapping on Source/),
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Skipped selected titles' });
    expect(list).toHaveTextContent('Deleted Title');
    expect(list.closest('p')).toBeNull();
  });

  it('falls back to the raw id when no title is known', () => {
    render(
      <MigrationPage
        {...pageProps({
          requestedMangaIds: ['m1', 'gone'],
          requestedSourceProviderIds: ['source'],
          skippedRequestedIds: ['gone'],
        })}
      />,
    );

    expect(screen.getByRole('list', { name: 'Skipped selected titles' })).toHaveTextContent('gone');
  });

  it('names an unavailable prefilled provider, lists its titles, and blocks candidates', () => {
    render(
      <MigrationPage
        {...pageProps({
          sourceProviderId: null,
          requestedMangaIds: ['m1', 'm2'],
          requestedSourceProviderIds: ['gone'],
          unavailableRequestedSourceProviderId: 'gone',
          skippedRequestedIds: ['m1', 'm2'],
          requestedTitles: { m1: 'Solo Leveling' },
        })}
      />,
    );

    expect(screen.getByText('Selected source provider is unavailable')).toBeInTheDocument();
    expect(screen.getByText(/gone is not installed or enabled/)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Skipped selected titles' });
    expect(list).toHaveTextContent('Solo Leveling');
    expect(list).toHaveTextContent('m2');
    expect(screen.queryByRole('list', { name: 'Migration candidates' })).toBeNull();
  });

  it('blocks batch mode for an invalid link until the hand-off is cleared', () => {
    const onClearHandoff = vi.fn<() => void>();
    render(<MigrationPage {...pageProps({ handoffError: 'invalid', onClearHandoff })} />);

    expect(screen.getByText('Invalid migration link')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Source provider' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Migration candidates' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview migration' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear this link' }));
    expect(onClearHandoff).toHaveBeenCalledTimes(1);
  });

  it('rejects an over-limit link with the cap instead of truncating it', () => {
    render(
      <MigrationPage
        {...pageProps({
          handoffError: 'too-many',
          handoffIdCount: MIGRATION_BATCH_LIMIT + 1,
        })}
      />,
    );

    expect(screen.getByText('Too many titles for one migration batch')).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`carries ${MIGRATION_BATCH_LIMIT + 1} titles`)),
    ).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`at most ${MIGRATION_BATCH_LIMIT}`))).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Migration candidates' })).toBeNull();
  });
});

describe('MigrationPage checkboxes', () => {
  it('Given a match, When Include is toggled, Then it picks the best match and clears it again', () => {
    const onTargetMangaIdChange = vi.fn<(mangaId: string, targetProviderMangaId: string) => void>();
    const { rerender } = render(<MigrationPage {...pageProps({ onTargetMangaIdChange })} />);

    const include = screen.getByRole('checkbox', { name: 'Include Solo Leveling in migration' });
    expect(include).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(include);
    expect(onTargetMangaIdChange).toHaveBeenLastCalledWith('m1', 'target-1');

    rerender(
      <MigrationPage {...pageProps({ onTargetMangaIdChange, selections: { m1: 'target-1' } })} />,
    );
    expect(include).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(include);
    expect(onTargetMangaIdChange).toHaveBeenLastCalledWith('m1', '');
  });

  it('Given no results and no selection, Then Include is disabled and ignores presses', () => {
    const onTargetMangaIdChange = vi.fn<(mangaId: string, targetProviderMangaId: string) => void>();
    render(
      <MigrationPage
        {...pageProps({
          onTargetMangaIdChange,
          targetSearches: { m1: { isLoading: false, error: null, results: [] } },
        })}
      />,
    );

    const include = screen.getByRole('checkbox', { name: 'Include Solo Leveling in migration' });
    expect(include).toHaveAttribute('data-disabled');
    fireEvent.click(include);
    expect(onTargetMangaIdChange).not.toHaveBeenCalled();
  });

  it('Given a blocked preview item, When Hide blocked is checked from its label, Then the blocked row leaves the list', () => {
    const preview: MigrationPreviewReport = {
      sourceProviderId: 'source',
      targetProviderId: 'target',
      canApply: false,
      items: [
        {
          mangaId: 'm1' as MigrationPreviewReport['items'][number]['mangaId'],
          canonicalTitle: 'Solo Leveling',
          sourceProviderId: 'source',
          sourceProviderMangaId: 'source-1',
          targetProviderId: 'target',
          targetProviderMangaId: 'target-1',
          willAddMapping: true,
          willUpdateDefault: true,
          willUpdateActive: true,
          blocked: true,
          issues: [],
        },
      ],
    };
    render(<MigrationPage {...pageProps({ preview })} />);

    const include = screen.getByRole('checkbox', { name: 'Include Solo Leveling in migration' });
    expect(include).toHaveAttribute('data-disabled');
    const hideBlocked = screen.getByRole('checkbox', { name: 'Hide blocked' });
    expect(hideBlocked).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByText('Hide blocked'));
    expect(hideBlocked).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.queryByRole('checkbox', { name: 'Include Solo Leveling in migration' }),
    ).toBeNull();

    fireEvent.click(hideBlocked);
    expect(
      screen.getByRole('checkbox', { name: 'Include Solo Leveling in migration' }),
    ).toBeInTheDocument();
  });
});

describe('MigrationPage review dialog', () => {
  const preview: MigrationPreviewReport = {
    sourceProviderId: 'source',
    targetProviderId: 'target',
    canApply: true,
    items: [
      {
        mangaId: 'm1' as MigrationPreviewReport['items'][number]['mangaId'],
        canonicalTitle: 'Solo Leveling',
        sourceProviderId: 'source',
        sourceProviderMangaId: 'source-1',
        targetProviderId: 'target',
        targetProviderMangaId: 'target-1',
        targetProviderTitle: 'Solo Leveling (Official)',
        willAddMapping: true,
        willUpdateDefault: true,
        willUpdateActive: true,
        blocked: false,
        issues: [],
      },
    ],
  };

  it('shows the target title next to its id and keeps the draft when backup opens', () => {
    const onOpenBackup = vi.fn<() => void>();
    render(<MigrationPage {...pageProps({ preview, onOpenBackup })} />);

    fireEvent.click(screen.getByRole('button', { name: 'Review and apply' }));

    const dialog = screen.getByRole('dialog', { name: 'Review migration' });
    expect(dialog).toHaveTextContent('Solo Leveling (Official) (target-1)');

    fireEvent.click(screen.getByRole('button', { name: 'Open backup' }));
    expect(onOpenBackup).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Review migration' })).toBeInTheDocument();
  });
});

describe('MigrationPage while the providers load', () => {
  it('Given providers still loading, Then the header and frame stay and the sections wait', () => {
    const { container } = render(<MigrationPage {...pageProps({ isLoading: true })} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Migration' })).toBeInTheDocument();
    expect(screen.getByText(/Move library titles from one provider/)).toBeInTheDocument();
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByRole('list', { name: 'Migration candidates' })).toBeNull();
  });

  it('Given providers still loading, Then the section spacing is the loaded page’s', () => {
    const loading = render(<MigrationPage {...pageProps({ isLoading: true })} />);
    const during = loading.container.querySelector('section')?.className;
    cleanup();

    const loaded = render(<MigrationPage {...pageProps()} />);
    expect(loaded.container.querySelector('section')?.className).toBe(during);
  });
});

describe('MigrationPage branch coverage', () => {
  const basePreview: MigrationPreviewReport = {
    sourceProviderId: 'source',
    targetProviderId: 'target',
    canApply: true,
    items: [
      {
        mangaId: 'm1' as MigrationPreviewReport['items'][number]['mangaId'],
        canonicalTitle: 'Solo Leveling',
        sourceProviderId: 'source',
        sourceProviderMangaId: 'source-1',
        targetProviderId: 'target',
        targetProviderMangaId: 'target-1',
        willAddMapping: true,
        willUpdateDefault: true,
        willUpdateActive: true,
        blocked: false,
        issues: [],
      },
    ],
  };

  it('shows target search errors, retries, no-match copy and manual id entry', () => {
    const onRetryTargetSearch = vi.fn<(mangaId: string) => void>();
    const onTargetMangaIdChange = vi.fn<(mangaId: string, id: string) => void>();
    const { rerender } = render(
      <MigrationPage
        {...pageProps({
          onRetryTargetSearch,
          onTargetMangaIdChange,
          targetSearches: { m1: { isLoading: false, error: 'provider offline', results: [] } },
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryTargetSearch).toHaveBeenCalledWith('m1');

    rerender(
      <MigrationPage
        {...pageProps({
          onRetryTargetSearch,
          onTargetMangaIdChange,
          targetSearches: { m1: { isLoading: false, error: null, results: [] } },
        })}
      />,
    );
    expect(
      screen.getByText('No matches on Target. Enter the target id manually.'),
    ).toBeInTheDocument();

    const manual = screen.getByLabelText('Target provider manga id');
    fireEvent.change(manual, { target: { value: 'manual-1' } });
    expect(onTargetMangaIdChange).toHaveBeenCalledWith('m1', 'manual-1');

    rerender(
      <MigrationPage
        {...pageProps({
          onTargetMangaIdChange,
          selections: { m1: 'target-1' },
          targetSearches: {
            m1: {
              isLoading: false,
              error: null,
              results: [
                { providerMangaId: 'target-1', title: 'Solo Leveling', confidence: 1 },
                { providerMangaId: 'target-2', title: 'Other', confidence: 0.5 },
              ],
            },
          },
        })}
      />,
    );
    const selected = screen.getByRole('button', { name: /Solo Leveling exact target-1 selected/ });
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(selected);
    expect(onTargetMangaIdChange).toHaveBeenLastCalledWith('m1', 'target-1');
    expect(screen.getByRole('button', { name: /Other.*target-2/ })).toBeInTheDocument();
  });

  it('draws preview issues with error and warning severities and handles manual ids', () => {
    const preview: MigrationPreviewReport = {
      sourceProviderId: 'source',
      targetProviderId: 'target',
      canApply: false,
      items: [
        {
          ...basePreview.items[0]!,
          blocked: true,
          issues: [
            { code: 'err', message: 'Bad mapping', severity: 'error' },
            { code: 'warn', message: 'Check me', severity: 'warning' },
          ],
        },
      ],
    };
    render(<MigrationPage {...pageProps({ preview })} />);
    expect(
      screen.getByText('No titles can be migrated with the current selections.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Bad mapping')).toBeInTheDocument();
    expect(screen.getByText('Check me')).toBeInTheDocument();
    expect(screen.getByText(/source-1 → target-1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review and apply' })).toBeDisabled();
  });

  it('handles empty candidates, selection buttons and preview controls', () => {
    const onSelectAllMatched = vi.fn<() => void>();
    const onDeselectAll = vi.fn<() => void>();
    const onPreview = vi.fn<() => void>();
    const onClearPreview = vi.fn<() => void>();
    const { rerender } = render(
      <MigrationPage
        {...pageProps({
          candidates: [],
          onSelectAllMatched,
          onDeselectAll,
          onPreview,
          onClearPreview,
          isPreviewing: true,
          isApplying: true,
          preview: basePreview,
        })}
      />,
    );
    expect(
      screen.getByText('No library titles are linked to the selected source provider.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previewing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear preview' })).toBeDisabled();

    rerender(
      <MigrationPage
        {...pageProps({
          onSelectAllMatched,
          onDeselectAll,
          onPreview,
          onClearPreview,
          selections: { m1: 'target-1' },
          preview: basePreview,
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Select all matched' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deselect all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview migration' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear preview' }));
    expect(onSelectAllMatched).toHaveBeenCalled();
    expect(onDeselectAll).toHaveBeenCalled();
    expect(onPreview).toHaveBeenCalled();
    expect(onClearPreview).toHaveBeenCalled();
    expect(screen.getByText(/1 of 1 selected/)).toBeInTheDocument();
  });

  it('renders apply reports, rollback summaries, errors and actions', () => {
    const onDismissApplyStatus = vi.fn<() => void>();
    const onRollback = vi.fn<() => void>();
    const applyReport = {
      appliedCount: 1,
      skippedCount: 1,
      items: [
        { mangaId: 'm1', title: 'Solo Leveling', status: 'applied' as const },
        {
          mangaId: 'm2',
          title: 'Other',
          status: 'skipped' as const,
          reason: 'blocked by source',
        },
      ],
    };
    const { rerender } = render(
      <MigrationPage
        {...pageProps({
          applyReport,
          applyError: 'partial failure',
          canRollback: true,
          rollbackSummary: {
            restoredCount: 1,
            alreadyRestoredCount: 1,
            skippedCount: 1,
            skipped: [{ mangaId: 'm2', title: 'Other', reason: 'missing mapping' }],
          },
          rollbackError: 'undo error',
          onDismissApplyStatus,
          onRollback,
          isRollingBack: true,
        })}
      />,
    );
    expect(screen.getByText(/1 title\(s\) migrated/)).toBeInTheDocument();
    expect(screen.getByText('partial failure')).toBeInTheDocument();
    expect(screen.getByText('blocked by source')).toBeInTheDocument();
    expect(screen.getByText(/1 already matched/)).toBeInTheDocument();
    expect(screen.getByText(/1 could not be restored/)).toBeInTheDocument();
    expect(screen.getByText('Other: missing mapping')).toBeInTheDocument();
    expect(screen.getByText('undo error')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undoing…' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissApplyStatus).toHaveBeenCalled();

    rerender(
      <MigrationPage
        {...pageProps({
          applyError: 'only error',
          rollbackError: 'undo error',
          canRollback: true,
          onRollback,
        })}
      />,
    );
    expect(screen.getByText('Migration failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo this migration' }));
    expect(onRollback).toHaveBeenCalled();

    rerender(
      <MigrationPage
        {...pageProps({
          applyReport,
          canRollback: false,
          rollbackSummary: {
            restoredCount: 2,
            alreadyRestoredCount: 0,
            skippedCount: 0,
            skipped: [],
          },
        })}
      />,
    );
    expect(screen.getByText('2 title(s) restored.')).toBeInTheDocument();
    expect(
      screen.queryByText('Undo is only available until these mappings change again.'),
    ).toBeNull();

    rerender(
      <MigrationPage {...pageProps({ applyError: 'only error', rollbackError: 'undo error' })} />,
    );
    expect(
      screen.getByText('Undo is only available until these mappings change again.'),
    ).toBeInTheDocument();
  });

  it('renders history rows with title fallback and timestamps', () => {
    render(
      <MigrationPage
        {...pageProps({
          history: [
            {
              id: 'h1',
              mangaId: 'm1',
              sourceProviderId: 'source',
              sourceProviderMangaId: 's1',
              targetProviderId: 'target',
              targetProviderMangaId: 't1',
              completedAt: '2026-12-01T00:00:00Z',
              canonicalTitle: 'Recorded title',
            },
            {
              id: 'h2',
              mangaId: 'm2',
              sourceProviderId: 'source',
              sourceProviderMangaId: 's2',
              targetProviderId: 'target',
              targetProviderMangaId: 't2',
              completedAt: '2026-12-02T00:00:00Z',
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('Recorded title')).toBeInTheDocument();
    expect(screen.getByText('m2')).toBeInTheDocument();
  });

  it('handles error state with retry, invalid single-selection notices and same-provider suppression', () => {
    const onRetryLoad = vi.fn<() => void>();
    const { rerender } = render(<MigrationPage {...pageProps({ isError: true, onRetryLoad })} />);
    expect(screen.getByText('Migration unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalled();

    rerender(
      <MigrationPage
        {...pageProps({
          requestedMangaIds: ['m1'],
          requestedSourceProviderIds: ['source'],
        })}
      />,
    );
    expect(screen.getByText(/1 selected title with a mapping on Source/)).toBeInTheDocument();

    rerender(
      <MigrationPage
        {...pageProps({
          requestedMangaIds: ['m1'],
          requestedSourceProviderIds: [],
          unavailableRequestedSourceProviderId: 'gone',
        })}
      />,
    );
    expect(screen.getByText(/1 selected title cannot be migrated/)).toBeInTheDocument();

    rerender(
      <MigrationPage
        {...pageProps({
          requestedMangaIds: ['m1'],
          requestedSourceProviderIds: ['source'],
          skippedRequestedIds: ['m1'],
          sourceProviderId: 'source',
          targetProviderId: 'source',
        })}
      />,
    );
    expect(screen.getByText(/1 title is/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Migration candidates' })).toBeNull();

    rerender(
      <MigrationPage
        {...pageProps({
          handoffError: 'too-many',
        })}
      />,
    );
    expect(screen.getByText(/carries too many titles/)).toBeInTheDocument();
  });

  it('continues the review dialog with confirm and cancel', () => {
    const onApply = vi.fn<() => void>();
    render(<MigrationPage {...pageProps({ preview: basePreview, onApply })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review and apply' }));
    expect(screen.getByRole('dialog', { name: 'Review migration' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm migration' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Review migration' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Review and apply' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Review migration' })).toBeNull();
  });

  it('shows the dialog with blocked mappings and applying state', () => {
    const preview: MigrationPreviewReport = {
      ...basePreview,
      canApply: true,
      items: [
        basePreview.items[0]!,
        {
          ...basePreview.items[0]!,
          mangaId: 'm2' as never,
          canonicalTitle: 'Blocked Two',
          blocked: true,
          issues: [{ code: 'missing', message: 'Missing target', severity: 'error' }],
        },
      ],
    };
    const { rerender } = render(<MigrationPage {...pageProps({ preview })} />);
    expect(screen.getByText(/1 title\(s\) ready to migrate. 1 blocked./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review and apply' }));
    rerender(<MigrationPage {...pageProps({ preview, isApplying: true })} />);
    expect(screen.getByRole('dialog', { name: 'Review migration' })).toHaveTextContent(
      '1 will be skipped',
    );
    expect(screen.getAllByText('Missing target').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Applying…' })).toBeDisabled();
  });
});
