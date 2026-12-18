/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { activateLocale } from '@/i18n/runtime';
import type {
  MigrationPreviewItem,
  MigrationPreviewReport,
  MigrationVerificationItem,
  MigrationVerifyReport,
} from '@/data/migration-repository';

import { MigrationPage, type MigrationPageProps } from './MigrationPage.js';
import { MIGRATION_BATCH_LIMIT } from '../batch-migration.js';
import type {
  MigrationCandidate,
  MigrationSearchResult,
  MigrationUndoResultView,
  MigrationWizardStep,
} from '../types.js';

afterEach(async () => {
  cleanup();
  await activateLocale('en');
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

const downloadsNone = {
  policy: 'keep_on_source' as const,
  totalCount: 0,
  offlineCount: 0,
  pendingCount: 0,
  failedCount: 0,
  chapterIds: [],
};
const lastReadNone = {
  status: 'no_source_progress' as const,
  source: null,
  target: null,
  sourceChapterCount: 0,
  targetChapterCount: 0,
  sourceReadStateCount: 0,
  transfersReadState: false as const,
};

function previewItem(overrides: Partial<MigrationPreviewItem> = {}): MigrationPreviewItem {
  const base: MigrationPreviewItem = {
    mangaId: 'm1' as MigrationPreviewItem['mangaId'],
    canonicalTitle: 'Solo Leveling',
    sourceProviderId: 'source',
    sourceProviderMangaId: 'source-1',
    targetProviderId: 'target',
    targetProviderMangaId: 'target-1',
    willAddMapping: true,
    willUpdateDefault: true,
    willUpdateActive: true,
    libraryEntryPresent: true,
    sourceChapterCount: 1,
    targetChapterCount: 0,
    downloads: downloadsNone,
    lastRead: lastReadNone,
    blocked: false,
    issues: [],
  };
  return Object.assign(base, overrides);
}

function previewReport(
  items: readonly MigrationPreviewItem[] = [previewItem()],
  overrides: Partial<MigrationPreviewReport> = {},
): MigrationPreviewReport {
  return {
    sourceProviderId: 'source',
    targetProviderId: 'target',
    downloadPolicy: 'keep_on_source',
    items,
    canApply: items.some((item) => !item.blocked),
    ...overrides,
  };
}

function verifyItem(overrides: Partial<MigrationVerificationItem> = {}): MigrationVerificationItem {
  const base: MigrationVerificationItem = {
    mangaId: 'm1' as MigrationVerificationItem['mangaId'],
    canonicalTitle: 'Solo Leveling',
    sourceProviderId: 'source',
    sourceProviderMangaId: 'source-1',
    targetProviderId: 'target',
    targetProviderMangaId: 'target-1',
    historyId: 'h1',
    sourceMappingId: 'mapping-1' as NonNullable<MigrationVerificationItem['sourceMappingId']>,
    targetMappingId: 'mapping-2' as NonNullable<MigrationVerificationItem['targetMappingId']>,
    status: 'passed',
    sourceMappingPresent: true,
    targetMappingPresent: true,
    expectedDefaultMappingId: 'mapping-2',
    actualDefaultMappingId: 'mapping-2',
    defaultPointerOk: true,
    expectedActiveMappingId: 'mapping-2',
    actualActiveMappingId: 'mapping-2',
    activePointerOk: true,
    libraryEntryExpected: true,
    libraryEntryPresent: true,
    lastReadChapterId: null,
    continueChapterId: 'chapter-1',
    continueResolves: true,
    lastReadResolves: null,
    expectedSourceChapterCount: 1,
    expectedTargetChapterCount: 0,
    sourceChapterCount: 1,
    targetChapterCount: 0,
    chaptersPreserved: true,
    expectedSourceReadStateCount: 0,
    sourceReadStateCount: 0,
    readStateStatus: 'none',
    lastReadChanged: false,
    targetReadStateUnchanged: null,
    expectedDownloadCount: 0,
    expectedOfflineDownloadCount: 0,
    downloadCount: 0,
    offlineDownloadCount: 0,
    orphanDownloadCount: 0,
    downloadsStatus: 'none',
  };
  return Object.assign(base, overrides);
}

function verifyReport(
  items: readonly MigrationVerificationItem[] = [verifyItem()],
  overrides: Partial<MigrationVerifyReport> = {},
): MigrationVerifyReport {
  const failedCount = items.filter((item) => item.status === 'failed').length;
  const warningCount = items.filter((item) => item.status === 'warning').length;
  return {
    batchId: 'batch-1',
    mode: 'applied',
    status: failedCount > 0 ? 'failed' : warningCount > 0 ? 'warning' : 'passed',
    items,
    passedCount: items.length - failedCount - warningCount,
    warningCount,
    failedCount,
    ...overrides,
  };
}

function pageProps(overrides: Partial<MigrationPageProps> = {}): MigrationPageProps {
  return {
    isLoading: false,
    isError: false,
    step: 'source',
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
    verifyReport: null,
    verifyError: null,
    undo: null,
    canRollback: false,
    appliedBatchId: null,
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
    onRetryVerify: vi.fn<() => void>(),
    onUndo: vi.fn<(batchId: string) => void>(),
    onDone: vi.fn<() => void>(),
    onBack: vi.fn<() => void>(),
    onContinue: vi.fn<() => void>(),
    onClearPreview: vi.fn<() => void>(),
    onOpenBackup: vi.fn<() => void>(),
    onOpenStorage: vi.fn<() => void>(),
    ...overrides,
  };
}

function atStep(step: MigrationWizardStep, overrides: Partial<MigrationPageProps> = {}) {
  return pageProps({ step, ...overrides });
}

describe('MigrationPage wizard shell', () => {
  it('marks the current step and focuses the new step region', async () => {
    const { rerender } = render(<MigrationPage {...pageProps()} />);
    const nav = screen.getByRole('navigation', { name: 'Migration steps' });
    expect(within(nav).getByText('Providers')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText('Step 1 of 5 · Providers')).toBeInTheDocument();

    rerender(<MigrationPage {...atStep('titles')} />);
    expect(
      within(screen.getByRole('navigation', { name: 'Migration steps' })).getByText('Titles'),
    ).toHaveAttribute('aria-current', 'step');
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('aria-label', 'Library titles'),
    );
  });

  it('keeps the header and frames while loading, and the loaded section has the same spacing', () => {
    const loading = render(<MigrationPage {...pageProps({ isLoading: true })} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Migration' })).toBeInTheDocument();
    expect(screen.getByText(/Move library titles from one provider/)).toBeInTheDocument();
    expect(loading.container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    const during = loading.container.querySelector('section')?.className;
    cleanup();

    const loaded = render(<MigrationPage {...pageProps()} />);
    expect(loaded.container.querySelector('section')?.className).toBe(during);
  });

  it('shows the load error with Retry', () => {
    const onRetryLoad = vi.fn<() => void>();
    render(<MigrationPage {...pageProps({ isError: true, onRetryLoad })} />);
    expect(screen.getByText('Migration unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalled();
  });
});

describe('MigrationPage source step and hand-off', () => {
  it('shows provider selects and validates source/target before Continue', () => {
    const onContinue = vi.fn<() => void>();
    const { rerender } = render(
      <MigrationPage {...pageProps({ targetProviderId: null, onContinue })} />,
    );
    expect(
      screen.getByText('Choose different source and target providers to continue.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    rerender(<MigrationPage {...pageProps({ targetProviderId: 'target', onContinue })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('explains when fewer than two providers are installed', () => {
    render(
      <MigrationPage
        {...pageProps({
          providers: [{ id: 'source', name: 'Source', enabled: true }],
          targetProviderId: null,
        })}
      />,
    );
    expect(screen.getByText('Two providers needed')).toBeInTheDocument();
    expect(
      screen.getByText('Install or enable at least two providers to migrate titles.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('warns that a selection spans providers and asks to choose one', () => {
    render(
      <MigrationPage
        {...pageProps({
          sourceProviderId: null,
          targetProviderId: null,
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
  });

  it('lists stale requested ids with titles and keeps the list out of the paragraph', () => {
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
    const list = screen.getByRole('list', { name: 'Skipped selected titles' });
    expect(list).toHaveTextContent('Deleted Title');
    expect(list.closest('p')).toBeNull();
  });

  it('names an unavailable prefilled provider and blocks progress', () => {
    render(
      <MigrationPage
        {...pageProps({
          sourceProviderId: null,
          targetProviderId: null,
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
    expect(screen.getByRole('list', { name: 'Skipped selected titles' })).toHaveTextContent(
      'Solo Leveling',
    );
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.queryByRole('list', { name: 'Migration candidates' })).toBeNull();
  });

  it('blocks batch mode for an invalid link until the hand-off is cleared', () => {
    const onClearHandoff = vi.fn<() => void>();
    render(<MigrationPage {...pageProps({ handoffError: 'invalid', onClearHandoff })} />);
    expect(screen.getByText('Invalid migration link')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Source provider' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Migration steps' })).toBeNull();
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
  });
});

describe('MigrationPage titles step', () => {
  it('hides stale results while the input is newer and shows search retry state', () => {
    const { rerender } = render(
      <MigrationPage
        {...atStep('titles', {
          searchQueries: { m1: 'Solo Leveling Ragnarok' },
          committedSearchQueries: { m1: 'Solo Leveling' },
        })}
      />,
    );
    expect(screen.queryByRole('button', { name: /Solo Leveling exact target-1/ })).toBeNull();
    expect(screen.getByText('Searching Target…')).toBeInTheDocument();

    rerender(
      <MigrationPage
        {...atStep('titles', {
          targetSearches: { m1: { isLoading: true, error: 'provider unavailable', results: [] } },
        })}
      />,
    );
    expect(screen.queryByText('provider unavailable')).toBeNull();
    expect(screen.getByText('Searching Target…')).toBeInTheDocument();
  });

  it('picks the best match on Include and clears it on uncheck', () => {
    const onTargetMangaIdChange = vi.fn<(mangaId: string, id: string) => void>();
    const { rerender } = render(<MigrationPage {...atStep('titles', { onTargetMangaIdChange })} />);
    const include = screen.getByRole('checkbox', { name: 'Include Solo Leveling in migration' });
    fireEvent.click(include);
    expect(onTargetMangaIdChange).toHaveBeenLastCalledWith('m1', 'target-1');

    rerender(
      <MigrationPage
        {...atStep('titles', { onTargetMangaIdChange, selections: { m1: 'target-1' } })}
      />,
    );
    fireEvent.click(include);
    expect(onTargetMangaIdChange).toHaveBeenLastCalledWith('m1', '');
  });

  it('shows manual entry, search errors, retry and rank selection', () => {
    const onRetryTargetSearch = vi.fn<(mangaId: string) => void>();
    const onTargetMangaIdChange = vi.fn<(mangaId: string, id: string) => void>();
    const { rerender } = render(
      <MigrationPage
        {...atStep('titles', {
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
        {...atStep('titles', {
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
        {...atStep('titles', {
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
    expect(screen.getByRole('button', { name: /Other.*target-2/ })).toBeInTheDocument();
  });

  it('handles empty candidates, selection controls, hide blocked, Back, Clear preview and validation', () => {
    const onSelectAllMatched = vi.fn<() => void>();
    const onDeselectAll = vi.fn<() => void>();
    const onPreview = vi.fn<() => void>();
    const onClearPreview = vi.fn<() => void>();
    const onBack = vi.fn<() => void>();
    const second = { ...candidate, mangaId: 'm2', canonicalTitle: 'Blocked Two' };
    const preview = previewReport([
      previewItem(),
      previewItem({ mangaId: 'm2' as never, canonicalTitle: 'Blocked Two', blocked: true }),
    ]);
    const { rerender } = render(
      <MigrationPage
        {...atStep('titles', {
          candidates: [candidate, second],
          preview,
          selections: { m1: 'target-1' },
          onSelectAllMatched,
          onDeselectAll,
          onPreview,
          onClearPreview,
          onBack,
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Select all matched' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deselect all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview migration' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear preview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onSelectAllMatched).toHaveBeenCalled();
    expect(onDeselectAll).toHaveBeenCalled();
    expect(onPreview).toHaveBeenCalled();
    expect(onClearPreview).toHaveBeenCalled();
    expect(onBack).toHaveBeenCalled();
    expect(screen.getByText(/1 of 2 selected · 1 with matches · 1 blocked/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Hide blocked'));
    expect(screen.queryByRole('checkbox', { name: 'Include Blocked Two in migration' })).toBeNull();

    rerender(
      <MigrationPage
        {...atStep('titles', {
          candidates: [candidate, { ...candidate, mangaId: 'm2', canonicalTitle: 'Second' }],
          selections: {},
          targetSearches: { m1: { isLoading: false, error: null, results: [result] } },
        })}
      />,
    );
    expect(screen.getByText('Select at least one target match to continue.')).toBeInTheDocument();

    rerender(<MigrationPage {...atStep('titles', { candidates: [] })} />);
    expect(
      screen.getByText('No library titles are linked to the selected source provider.'),
    ).toBeInTheDocument();
  });

  it('shows a preview error with Retry while staying on titles', () => {
    const onPreview = vi.fn<() => void>();
    render(
      <MigrationPage
        {...atStep('titles', {
          selections: { m1: 'target-1' },
          applyError: 'Could not preview.',
          onPreview,
        })}
      />,
    );
    expect(screen.getByText('Could not preview migration')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onPreview).toHaveBeenCalled();
  });
});

describe('MigrationPage preflight step', () => {
  it('shows downloads policy, operations, last-read comparisons and apply confirmation', () => {
    const onBack = vi.fn<() => void>();
    const onApply = vi.fn<() => void>();
    const onOpenStorage = vi.fn<() => void>();
    const onOpenBackup = vi.fn<() => void>();
    const preview = previewReport(
      [
        previewItem({
          downloads: {
            policy: 'keep_on_source',
            totalCount: 2,
            offlineCount: 1,
            pendingCount: 1,
            failedCount: 0,
            chapterIds: ['ch1', 'ch2'],
          },
          sourceChapterCount: 3,
          targetChapterCount: 1,
          lastRead: {
            status: 'comparable',
            source: {
              chapterId: 'ch12',
              index: 12,
              title: 'Ch 12',
              readPercent: 64,
              completed: false,
            },
            target: {
              chapterId: 'tch12',
              index: 12,
              title: 'Ch 12',
              readPercent: null,
              completed: false,
            },
            sourceChapterCount: 3,
            targetChapterCount: 1,
            sourceReadStateCount: 1,
            transfersReadState: false,
          },
          targetProviderTitle: 'Solo Leveling Official',
        }),
        previewItem({
          mangaId: 'm2' as never,
          canonicalTitle: 'Berserk',
          blocked: true,
          issues: [{ code: 'migration.target_collision', message: 'Collision', severity: 'error' }],
          lastRead: {
            status: 'target_missing_chapter',
            source: {
              chapterId: 'ch2',
              index: 12,
              title: 'Ch 12',
              readPercent: 30,
              completed: false,
            },
            target: null,
            sourceChapterCount: 2,
            targetChapterCount: 5,
            sourceReadStateCount: 1,
            transfersReadState: false,
          },
        }),
      ],
      { canApply: true },
    );
    render(
      <MigrationPage
        {...atStep('preflight', {
          preview,
          onBack,
          onApply,
          onOpenStorage,
          onOpenBackup,
        })}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Preflight review' })).toBeInTheDocument();
    expect(screen.getByText('1 title(s) ready to migrate. 1 blocked.')).toBeInTheDocument();
    expect(screen.getByText('Offline downloads stay on the old source')).toBeInTheDocument();
    expect(
      screen.getByText(/Downloads kept on the old source: 2 \(1 offline\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('Mappings to add')).toBeInTheDocument();
    expect(screen.getByText('None — stays on the old source')).toBeInTheDocument();
    expect(screen.getByText(/Last read on the old source: Ch\. 12 \(64%\)/)).toBeInTheDocument();
    expect(screen.getByText(/Target has Ch\. 12; progress is not copied/)).toBeInTheDocument();
    expect(screen.getByText(/Target has no Ch\. 12 \(it has 5\)/)).toBeInTheDocument();
    expect(screen.getByText(/Solo Leveling Official \(target-1\)/)).toBeInTheDocument();
    expect(
      screen.getByText(/Target provider manga id is already linked to a different title/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Downloads on the old source: 2 \(1 offline\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open Storage' }));
    expect(onOpenStorage).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Review and apply' }));
    const dialog = screen.getByRole('dialog', { name: 'Review migration' });
    expect(dialog).toHaveTextContent('Solo Leveling Official (target-1)');
    expect(dialog).toHaveTextContent('1 will be skipped');
    fireEvent.click(screen.getByRole('button', { name: 'Open backup' }));
    expect(onOpenBackup).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm migration' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Review migration' })).toBeNull();
  });

  it('shows target-no-chapters and no-progress read comparisons and zero downloads', () => {
    const preview = previewReport([
      previewItem({
        lastRead: {
          status: 'target_no_chapters',
          source: { chapterId: 'ch1', index: 4, title: 'Ch 4', readPercent: 20, completed: false },
          target: null,
          sourceChapterCount: 1,
          targetChapterCount: 0,
          sourceReadStateCount: 1,
          transfersReadState: false,
        },
      }),
      previewItem({
        mangaId: 'm2' as never,
        canonicalTitle: 'Unread',
        lastRead: lastReadNone,
      }),
    ]);
    render(<MigrationPage {...atStep('preflight', { preview })} />);
    expect(
      screen.getByText(
        'No downloaded chapters are affected. Nothing is deleted from the old source.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Target has no cached chapters yet/)).toBeInTheDocument();
    expect(
      screen.getByText('No reading progress on the old source to compare.'),
    ).toBeInTheDocument();
  });

  it('disables apply when no titles can be migrated and keeps cancel working', () => {
    const preview = previewReport([
      previewItem({
        blocked: true,
        issues: [{ code: 'err', message: 'Bad mapping', severity: 'error' }],
      }),
    ]);
    render(<MigrationPage {...atStep('preflight', { preview })} />);
    expect(
      screen.getByText('No titles can be migrated with the current selections.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Bad mapping')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review and apply' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  });

  it('cancels the confirm dialog and guards a missing preview', () => {
    const preview = previewReport();
    const { rerender } = render(<MigrationPage {...atStep('preflight', { preview })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review and apply' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Review migration' })).toBeNull();

    rerender(<MigrationPage {...atStep('preflight', { preview: null })} />);
    expect(
      screen.getByText('No titles can be migrated with the current selections.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });
});

describe('MigrationPage applying step', () => {
  it('shows a persistent progress and live status while applying and verifying', () => {
    const { rerender } = render(<MigrationPage {...atStep('applying', { isApplying: true })} />);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Applying migration to your library. Keep this tab open.',
    );

    rerender(
      <MigrationPage
        {...atStep('applying', {
          isVerifying: true,
          applyReport: {
            appliedCount: 1,
            skippedCount: 0,
            items: [{ mangaId: 'm1', title: 'Solo Leveling', status: 'applied' }],
          },
          appliedBatchId: 'batch-1',
        })}
      />,
    );
    expect(screen.getByText('Migration applied')).toBeInTheDocument();
    expect(screen.getByText(/1 title\(s\) migrated/)).toBeInTheDocument();
    expect(screen.getByText('Verifying migration…')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Checking provider mappings, chapters, reading progress and downloads.',
    );
  });

  it('shows an apply failure with Retry and Back', () => {
    const onApply = vi.fn<() => void>();
    const onBack = vi.fn<() => void>();
    render(
      <MigrationPage
        {...atStep('applying', {
          applyError: 'Migration failed.',
          onApply,
          onBack,
        })}
      />,
    );
    expect(screen.getByText('Migration failed')).toBeInTheDocument();
    expect(screen.getByText('Migration failed.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('MigrationPage result step', () => {
  const applyReport = {
    appliedCount: 1,
    skippedCount: 1,
    items: [
      { mangaId: 'm1', title: 'Solo Leveling', status: 'applied' as const },
      { mangaId: 'm2', title: 'Other', status: 'skipped' as const, reason: 'blocked by source' },
    ],
  };

  it('shows a verified result with per-title checks and opens the destructive undo confirmation', () => {
    const onUndo = vi.fn<(batchId: string) => void>();
    const onDone = vi.fn<() => void>();
    const report = verifyReport(
      [
        verifyItem({
          lastReadChapterIndex: 2,
          lastReadPercent: 42,
          readStateStatus: 'preserved',
          expectedSourceReadStateCount: 1,
          sourceReadStateCount: 1,
          expectedDownloadCount: 1,
          expectedOfflineDownloadCount: 1,
          downloadCount: 1,
          offlineDownloadCount: 1,
          downloadsStatus: 'retained',
        }),
      ],
      { status: 'passed' },
    );
    render(
      <MigrationPage
        {...atStep('result', {
          appliedBatchId: 'batch-1',
          applyReport,
          verifyReport: report,
          canRollback: true,
          onUndo,
          onDone,
        })}
      />,
    );
    expect(screen.getByText('Migration applied')).toBeInTheDocument();
    expect(screen.getByText('1 title(s) migrated. 1 skipped.')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Migration report items' })).toHaveTextContent(
      'blocked by source',
    );
    expect(screen.getByText('Migration verified')).toBeInTheDocument();
    expect(
      screen.getByText('Checked 1 title(s): 1 passed, 0 warnings, 0 failed.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Target mapping is present.')).toBeInTheDocument();
    expect(
      screen.getByText('Default and active providers point to the target.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Source chapters kept: 1. Target chapters: 0.')).toBeInTheDocument();
    expect(screen.getByText(/Target has no chapters yet/)).toBeInTheDocument();
    expect(screen.getByText('Library entry is readable; continue resolves.')).toBeInTheDocument();
    expect(
      screen.getByText(/Reading progress stays on the old source \(Ch\. 2, 42%\)\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Downloads kept on the old source: 1 (1 offline).'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Undo this migration' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Undo this migration?' });
    expect(dialog).toHaveTextContent(/restores the previous default and active provider mappings/);
    expect(dialog).toHaveTextContent(/offline downloads stay in place/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep migration' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onUndo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Undo this migration' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Undo migration' }),
    );
    expect(onUndo).toHaveBeenCalledWith('batch-1');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('shows warning and failure details for verification problems', () => {
    const report = verifyReport(
      [
        verifyItem({
          status: 'failed',
          defaultPointerOk: false,
          targetReadStateUnchanged: false,
          readStateStatus: 'lost',
          downloadsStatus: 'lost',
          expectedDownloadCount: 1,
          expectedOfflineDownloadCount: 1,
          downloadCount: 0,
          offlineDownloadCount: 0,
          orphanDownloadCount: 1,
        }),
        verifyItem({
          historyId: 'h2',
          mangaId: 'm2' as never,
          canonicalTitle: 'Warning Title',
          status: 'warning',
          readStateStatus: 'changed',
          lastReadChanged: true,
          downloadsStatus: 'changed',
          expectedDownloadCount: 0,
          downloadCount: 1,
        }),
      ],
      { status: 'failed' },
    );
    render(
      <MigrationPage
        {...atStep('result', {
          appliedBatchId: 'batch-1',
          applyReport,
          verifyReport: report,
          canRollback: true,
        })}
      />,
    );
    expect(screen.getByText('Migration verification found problems')).toBeInTheDocument();
    expect(
      screen.getByText('The default provider does not point to the target.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Reading progress expected from preflight is missing.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Downloads on the old source are missing \(found 0, expected 1\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('Downloads are missing their chapters.')).toBeInTheDocument();
    expect(screen.getByText('Reading progress changed since preflight.')).toBeInTheDocument();
    expect(screen.getByText('The last-read chapter changed since preflight.')).toBeInTheDocument();
    expect(
      screen.getByText("The target chapter's existing progress changed since preflight."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Downloads on the old source changed since preflight \(now 1, expected 0\)/),
    ).toBeInTheDocument();
  });

  it('shows a verification error with Retry verification while keeping undo available', () => {
    const onRetryVerify = vi.fn<() => void>();
    const onUndo = vi.fn<(batchId: string) => void>();
    render(
      <MigrationPage
        {...atStep('result', {
          appliedBatchId: 'batch-1',
          applyReport,
          verifyError: 'Could not verify migration.',
          canRollback: true,
          onRetryVerify,
          onUndo,
        })}
      />,
    );
    expect(screen.getByText('Verification could not run')).toBeInTheDocument();
    expect(screen.getByText('Could not verify migration.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry verification' }));
    expect(onRetryVerify).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Undo this migration' })).toBeEnabled();
    expect(screen.queryByText(/Undo is only available/)).toBeNull();
  });

  it('disables undo after the batch was undone and shows the undo result and rollback verification', () => {
    const undo: MigrationUndoResultView = {
      batchId: 'batch-1',
      summary: {
        restoredCount: 1,
        alreadyRestoredCount: 0,
        skippedCount: 1,
        skipped: [{ mangaId: 'm2', title: 'Other', reason: 'mapping changed' }],
      },
      verifyReport: verifyReport([verifyItem({ status: 'passed' })], {
        mode: 'rolled_back',
        status: 'passed',
      }),
      verifyError: null,
      error: null,
    };
    const onDismissUndo = vi.fn<() => void>();
    render(
      <MigrationPage
        {...atStep('result', {
          appliedBatchId: 'batch-1',
          applyReport,
          verifyReport: verifyReport(),
          undoneBatchIds: ['batch-1'],
          undo,
          canRollback: false,
          onDismissUndo,
        })}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Undo this migration' })).toBeNull();
    expect(screen.getByText('Undone')).toBeInTheDocument();
    expect(screen.getByText('Migration undone')).toBeInTheDocument();
    expect(screen.getByText(/1 title\(s\) restored\./)).toBeInTheDocument();
    expect(screen.getByText(/1 could not be restored\./)).toBeInTheDocument();
    expect(screen.getByText('Other: mapping changed')).toBeInTheDocument();
    expect(screen.getByText('Undo verified')).toBeInTheDocument();
    expect(screen.getByText('Previous provider mappings are restored.')).toBeInTheDocument();
    expect(screen.getByText('Target mappings remain available.')).toBeInTheDocument();
    expect(screen.queryByText('Migration verified')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissUndo).toHaveBeenCalledTimes(1);
  });

  it('reports undo failures and undo verification failures', () => {
    const undo: MigrationUndoResultView = {
      batchId: 'batch-1',
      summary: null,
      verifyReport: null,
      verifyError: null,
      error: 'Could not undo migration.',
    };
    const { rerender } = render(
      <MigrationPage
        {...atStep('result', {
          appliedBatchId: 'batch-1',
          applyReport,
          verifyReport: verifyReport(),
          undo,
          canRollback: true,
        })}
      />,
    );
    expect(screen.getByText('Undo unavailable')).toBeInTheDocument();
    expect(screen.getByText('Could not undo migration.')).toBeInTheDocument();

    rerender(
      <MigrationPage
        {...atStep('result', {
          appliedBatchId: 'batch-1',
          applyReport,
          verifyReport: verifyReport(),
          undo: {
            batchId: 'batch-1',
            summary: { restoredCount: 1, alreadyRestoredCount: 0, skippedCount: 0, skipped: [] },
            verifyReport: null,
            verifyError: 'verify failed',
            error: null,
          },
          undoneBatchIds: ['batch-1'],
          canRollback: false,
        })}
      />,
    );
    expect(screen.getByText('Undo verification could not run')).toBeInTheDocument();
    expect(screen.getByText('verify failed')).toBeInTheDocument();
  });

  it('shows the undo window hint when undo is unavailable', () => {
    render(
      <MigrationPage
        {...atStep('result', {
          appliedBatchId: 'batch-1',
          applyReport,
          verifyReport: verifyReport(),
          canRollback: false,
        })}
      />,
    );
    expect(
      screen.getByText('Undo is only available until these mappings change again.'),
    ).toBeInTheDocument();
  });
});

describe('MigrationPage history undo and bulk entry', () => {
  it('lists history rows and undoes a batch from the history list with confirmation', () => {
    const onUndo = vi.fn<(batchId: string) => void>();
    const history = [
      {
        id: 'h1',
        mangaId: 'm1',
        sourceProviderId: 'source',
        sourceProviderMangaId: 's1',
        targetProviderId: 'target',
        targetProviderMangaId: 't1',
        completedAt: '2026-12-01T00:00:00Z',
        batchId: 'batch-1',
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
        batchId: 'batch-1',
      },
      {
        id: 'h3',
        mangaId: 'm3',
        sourceProviderId: 'source',
        sourceProviderMangaId: 's3',
        targetProviderId: 'target',
        targetProviderMangaId: 't3',
        completedAt: '2026-12-03T00:00:00Z',
      },
    ];
    const { rerender } = render(<MigrationPage {...pageProps({ history, onUndo })} />);
    const list = screen.getByRole('list', { name: 'Migration history' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Recorded title')).toBeInTheDocument();
    expect(screen.getByText('m2')).toBeInTheDocument();
    // One undo button per batch, even when the history lists several titles of it.
    const undoButtons = screen.getAllByRole('button', { name: /Undo migration batch for/ });
    expect(undoButtons).toHaveLength(1);
    fireEvent.click(undoButtons[0]!);
    const dialog = screen.getByRole('alertdialog', { name: 'Undo this migration?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo migration' }));
    expect(onUndo).toHaveBeenCalledWith('batch-1');

    // While pending the dialog stays open and the action shows progress.
    rerender(
      <MigrationPage
        {...pageProps({
          history,
          onUndo,
          undoPendingBatchId: 'batch-1',
          isRollingBack: true,
        })}
      />,
    );
    const pendingDialog = screen.getByRole('alertdialog', { name: 'Undo this migration?' });
    expect(within(pendingDialog).getByRole('button', { name: 'Undoing…' })).toBeDisabled();

    rerender(
      <MigrationPage
        {...pageProps({
          history,
          onUndo,
          undoneBatchIds: ['batch-1'],
        })}
      />,
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getAllByText('Undone').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Undo migration batch for/ })).toBeDisabled();
  });

  it('shows an undo result on setup steps with Dismiss', () => {
    const onDismissUndo = vi.fn<() => void>();
    render(
      <MigrationPage
        {...pageProps({
          undo: {
            batchId: 'batch-1',
            summary: { restoredCount: 2, alreadyRestoredCount: 0, skippedCount: 0, skipped: [] },
            verifyReport: null,
            verifyError: null,
            error: null,
          },
          onDismissUndo,
        })}
      />,
    );
    expect(screen.getByText('Migration undone')).toBeInTheDocument();
    expect(screen.getByText(/2 title\(s\) restored\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissUndo).toHaveBeenCalledTimes(1);
  });

  it('keeps bulk hand-off ids and source prefilled for the wizard', () => {
    render(
      <MigrationPage
        {...pageProps({
          requestedMangaIds: ['m1'],
          requestedSourceProviderIds: ['source'],
          skippedRequestedIds: ['gone'],
          requestedTitles: { gone: 'Deleted Title' },
        })}
      />,
    );
    expect(screen.getByText(/1 selected title with a mapping on Source/)).toBeInTheDocument();
    expect(screen.getByText('Some selected titles were skipped')).toBeInTheDocument();
  });
});

describe('MigrationPage Spanish catalog probe', () => {
  it('renders the wizard, preflight policy and verification copy from the Spanish catalog', async () => {
    await activateLocale('es');
    const preview = previewReport([
      previewItem({
        downloads: {
          policy: 'keep_on_source',
          totalCount: 1,
          offlineCount: 1,
          pendingCount: 0,
          failedCount: 0,
          chapterIds: ['ch1'],
        },
        lastRead: {
          status: 'comparable',
          source: {
            chapterId: 'ch12',
            index: 12,
            title: 'Ch 12',
            readPercent: 64,
            completed: false,
          },
          target: {
            chapterId: 'tch12',
            index: 12,
            title: 'Ch 12',
            readPercent: null,
            completed: false,
          },
          sourceChapterCount: 1,
          targetChapterCount: 1,
          sourceReadStateCount: 1,
          transfersReadState: false,
        },
      }),
    ]);
    const { rerender } = render(<MigrationPage {...atStep('preflight', { preview })} />);
    expect(screen.getByText('Revisión previa')).toBeInTheDocument();
    expect(
      screen.getByText('Las descargas sin conexión se quedan en el origen'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Descargas conservadas en el origen: 1 \(1 sin conexión\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Última lectura en el origen: Cap\. 12 \(64%\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Atrás' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revisar y aplicar' })).toBeInTheDocument();

    rerender(
      <MigrationPage
        {...atStep('result', {
          appliedBatchId: 'batch-1',
          verifyReport: verifyReport([
            verifyItem({
              readStateStatus: 'preserved',
              lastReadChapterIndex: 2,
              lastReadPercent: 42,
              sourceReadStateCount: 1,
              expectedSourceReadStateCount: 1,
            }),
          ]),
          applyReport: {
            appliedCount: 1,
            skippedCount: 0,
            items: [{ mangaId: 'm1', title: 'Solo Leveling', status: 'applied' }],
          },
          canRollback: true,
        })}
      />,
    );
    expect(screen.getByText('Migración verificada')).toBeInTheDocument();
    expect(screen.getByText('Verificación')).toBeInTheDocument();
    expect(screen.getByText('La asignación de destino está presente.')).toBeInTheDocument();
    expect(
      screen.getByText(/El progreso de lectura se queda en el origen \(Cap\. 2, 42%\)\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deshacer esta migración' })).toBeInTheDocument();
  });
});
