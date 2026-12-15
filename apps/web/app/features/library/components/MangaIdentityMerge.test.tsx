/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toChapterId, toMangaId, toProviderMappingId } from '@app/shared';
import type { MergePreview, UnmergeMappingPreview } from '@/data/testing';
import { MangaDuplicatesSection, MangaUnmergeDialog } from './MangaIdentityMerge.js';

vi.mock('../../../lib/app-feedback.js', () => ({
  actionFailureMessage: (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
}));

afterEach(() => {
  cleanup();
});

const MANGA_ID = toMangaId('manga-current');
const DUP_ID = toMangaId('manga-dup');
const MAP_A = toProviderMappingId('map-a');
const MAP_B = toProviderMappingId('map-b');

const candidate = {
  mangaId: DUP_ID,
  canonicalTitle: 'Duplicate',
  providerIds: ['prov-b'],
  score: 0.91,
  confidence: 'high' as const,
  matchedTitle: 'Duplicate',
};

function mergePreview(overrides: Partial<MergePreview> = {}): MergePreview {
  const base: MergePreview = {
    target: {
      mangaId: MANGA_ID,
      canonicalTitle: 'Kept',
      merged: false,
      providerIds: ['prov-a'],
      mappingCount: 1,
      chapterCount: 1,
      readChapterCount: 0,
      trackingLinkCount: 0,
      hasUserOverrides: false,
      defaultProviderMappingId: MAP_A,
      libraryEntry: {
        id: 'entry-1' as never,
        status: 'reading',
        favorite: true,
        categoryIds: ['cat-1' as never],
        unreadCount: 1,
        progressPercent: 42.4,
        lastReadChapterId: toChapterId('ch-1'),
      },
    },
    source: {
      mangaId: DUP_ID,
      canonicalTitle: 'Source',
      merged: false,
      providerIds: ['prov-b'],
      mappingCount: 2,
      chapterCount: 2,
      readChapterCount: 2,
      trackingLinkCount: 0,
      hasUserOverrides: true,
      coverImageUrl: 'https://img.test/cover.jpg',
      trackingLinks: ['anilist', 'mal'],
      defaultProviderMappingId: MAP_B,
    },
    mappings: [
      {
        id: MAP_A,
        providerId: 'prov-a',
        providerMangaId: 'remote-a',
        providerTitle: 'Remote A',
        side: 'target',
        action: 'keep',
        isTargetDefault: true,
        isSourceDefault: false,
        isTargetPreferred: true,
        isSourcePreferred: false,
      },
      {
        id: MAP_B,
        providerId: 'prov-b',
        providerMangaId: 'remote-b',
        side: 'source',
        action: 'dedupe',
        isTargetDefault: false,
        isSourceDefault: true,
        isTargetPreferred: false,
        isSourcePreferred: true,
      },
    ],
    duplicateMappingCount: 1,
    duplicateChapterCount: 1,
    resultDefaultMappingId: MAP_A,
    resultPreferredMappingId: MAP_B,
    canMerge: true,
    issues: [
      { code: 'warn', message: 'Both in library', severity: 'warning' },
      { code: 'err', message: 'Serious issue', severity: 'error' },
      { code: 'info', message: 'Info note', severity: 'info' },
    ],
  };
  return { ...base, ...overrides };
}

function unmergePreview(overrides: Partial<UnmergeMappingPreview> = {}): UnmergeMappingPreview {
  return {
    mangaId: MANGA_ID,
    canonicalTitle: 'Current',
    mapping: {
      id: MAP_B,
      providerId: 'prov-b',
      providerMangaId: 'remote-b',
    },
    chapterCount: 1,
    readChapterCount: 1,
    historyCount: 0,
    remainingMappingCount: 1,
    trackingLinkCount: 0,
    libraryActiveMappingWillChange: false,
    libraryLastReadWillChange: false,
    canUnmerge: true,
    issues: [{ code: 'i', message: 'Watch out', severity: 'warning' }],
    ...overrides,
  };
}

function expandSection() {
  const toggle = screen.queryByRole('button', { name: 'Possible duplicates' });
  if (toggle !== null && toggle.getAttribute('aria-expanded') === 'false') {
    fireEvent.click(toggle);
  }
}

describe('MangaDuplicatesSection', () => {
  it('returns nothing without state and renders loading, error and empty states', () => {
    const { container, rerender } = render(<MangaDuplicatesSection currentMangaId={MANGA_ID} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<MangaDuplicatesSection currentMangaId={MANGA_ID} state={{ isLoading: true }} />);
    expect(screen.getByRole('region', { name: 'Possible duplicates' })).toBeInTheDocument();
    expandSection();

    const onRetry = vi.fn<(...args: any[]) => any>();
    rerender(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ error: 'duplicate check failed', onRetry }}
      />,
    );
    expect(screen.getByText('duplicate check failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Retry|Try again/i }));
    expect(onRetry).toHaveBeenCalled();

    rerender(<MangaDuplicatesSection currentMangaId={MANGA_ID} state={{ error: 'no retry' }} />);
    expect(screen.queryByRole('button', { name: /Retry|Try again/i })).toBeNull();

    rerender(<MangaDuplicatesSection currentMangaId={MANGA_ID} state={{ items: [] }} />);
    expect(screen.getByText('No possible duplicates found.')).toBeInTheDocument();
  });

  it('disables merge without onMerge or while pending and opens the preview dialog', async () => {
    const loadPreview = vi.fn<(a: string, b: string) => Promise<MergePreview>>(async () =>
      mergePreview(),
    );
    const { rerender } = render(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        providerLabels={{ 'prov-b': 'Provider B' }}
      />,
    );
    expandSection();
    const mergeButton = screen.getByRole('button', { name: /Merge/ });
    expect(mergeButton).toBeDisabled();

    rerender(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        providerLabels={{ 'prov-b': 'Provider B' }}
        loadPreview={loadPreview}
        onMerge={async () => {}}
        isPending
      />,
    );
    expect(screen.getByRole('button', { name: /Merge/ })).toBeDisabled();

    rerender(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        providerLabels={{ 'prov-b': 'Provider B' }}
        loadPreview={loadPreview}
        onMerge={async () => {}}
      />,
    );
    expandSection();
    expect(screen.getByText(/Provider B · 91% match/)).toBeInTheDocument();
    expandSection();
    fireEvent.click(screen.getByRole('button', { name: /Merge/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge duplicates' });
    await waitFor(() => expect(loadPreview).toHaveBeenCalledWith(MANGA_ID, DUP_ID));
    await waitFor(() => expect(within(dialog).getByLabelText('Kept title')).toBeInTheDocument());
    expect(within(dialog).getByText(/Reading · Favorite · 1 category/)).toBeInTheDocument();
  });

  it('renders merge preview facts, mappings, duplicate counts and issue tones', async () => {
    const loadPreview = vi.fn<(...args: any[]) => any>(async () => mergePreview());
    render(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        providerLabels={{ 'prov-b': 'Provider B' }}
        loadPreview={loadPreview}
        onMerge={async () => {}}
      />,
    );
    expandSection();
    fireEvent.click(screen.getByRole('button', { name: /Merge/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge duplicates' });
    await waitFor(() => expect(within(dialog).getByLabelText('Kept title')).toBeInTheDocument());
    expect(within(dialog).getByText(/1 source · 1 chapter · 0 read/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Reading · Favorite · 1 category/)).toBeInTheDocument();
    expect(within(dialog).getByText('42%')).toBeInTheDocument();
    expect(within(dialog).getByText('Saved position')).toBeInTheDocument();
    expect(within(dialog).getByText('anilist, mal')).toBeInTheDocument();
    expect(within(dialog).getByText('Custom cover or metadata')).toBeInTheDocument();
    expect(within(dialog).getByText('https://img.test/cover.jpg')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Default').length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText('Chapter source').length).toBeGreaterThan(0);
    expect(within(dialog).getByText('Duplicate removed')).toBeInTheDocument();
    expect(within(dialog).getByText('Moves in')).toBeInTheDocument();
    expect(
      within(dialog).getByText(/1 duplicate source and 1 duplicate chapter are collapsed/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Both in library')).toHaveClass('text-foreground');
    expect(within(dialog).getByText('Serious issue')).toHaveClass('text-destructive');
    expect(within(dialog).getByText('Info note')).toHaveClass('text-muted-foreground');
  });

  it('renders combined counts, fallback labels and switched-target preview facts', async () => {
    const preview = mergePreview({
      duplicateMappingCount: 0,
      duplicateChapterCount: 0,
      resultPreferredMappingId: undefined,
      issues: [],
      target: {
        ...mergePreview().target,
        libraryEntry: undefined,
        trackingLinks: undefined,
      },
      source: {
        ...mergePreview().source,
        libraryEntry: {
          id: 'entry-2' as never,
          status: 'completed',
          favorite: false,
          categoryIds: [],
          unreadCount: 0,
        },
        coverImageUrl: undefined,
        trackingLinks: undefined,
        hasUserOverrides: false,
      },
      mappings: [
        {
          ...mergePreview().mappings[0]!,
          providerTitle: undefined,
          isTargetDefault: false,
          isSourceDefault: false,
          isTargetPreferred: false,
          isSourcePreferred: false,
        },
      ],
    } as never);
    const loadPreview = vi.fn<(...args: any[]) => any>(async () => preview);
    render(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        loadPreview={loadPreview}
        onMerge={async () => {}}
      />,
    );
    expandSection();
    fireEvent.click(screen.getByRole('button', { name: /Merge/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge duplicates' });
    await waitFor(() => expect(within(dialog).getByLabelText('Kept title')).toBeInTheDocument());
    expect(within(dialog).getByText(/Not in library/)).toBeInTheDocument();
    expect(within(dialog).getAllByText('None').length).toBeGreaterThan(0);
    expect(within(dialog).getByText('Source ID remote-a')).toBeInTheDocument();
    expect(within(dialog).getByText(/combined without duplicates/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Chapter source: None/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Merge warnings')).toBeNull();

    // Switch the kept title to the duplicate via the select.
    fireEvent.click(within(dialog).getByRole('combobox', { name: 'Keep title' }));
    fireEvent.click(await screen.findByRole('option', { name: candidate.canonicalTitle }));
    await waitFor(() => expect(loadPreview).toHaveBeenLastCalledWith(DUP_ID, MANGA_ID));
  });

  it('handles missing preview loader, preview errors and applying failures', async () => {
    const { rerender } = render(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        onMerge={async () => {}}
      />,
    );
    expandSection();
    fireEvent.click(screen.getByRole('button', { name: /Merge/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Merge preview is unavailable.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    rerender(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        loadPreview={async () => {
          throw new Error('preview crashed');
        }}
        onMerge={async () => {}}
      />,
    );
    expandSection();
    fireEvent.click(screen.getByRole('button', { name: /Merge/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('preview crashed');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    const onMerge = vi
      .fn<(input: { targetId: string; sourceId: string }) => Promise<void>>()
      .mockRejectedValueOnce(new Error('merge failed'))
      .mockResolvedValueOnce(undefined);
    const onMerged = vi.fn<(...args: any[]) => any>();
    rerender(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        loadPreview={async () => mergePreview()}
        onMerge={onMerge}
        onMerged={onMerged}
      />,
    );
    expandSection();
    fireEvent.click(screen.getByRole('button', { name: /Merge/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Merge titles' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Merge titles' }));
    expect(await screen.findByText('merge failed')).toBeInTheDocument();
    expect(onMerged).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Merge titles' }));
    await waitFor(() =>
      expect(onMerge).toHaveBeenCalledWith({ targetId: MANGA_ID, sourceId: DUP_ID }),
    );
    expect(onMerged).toHaveBeenCalledWith(MANGA_ID);
  });

  it('keeps the dialog busy while pending and calls onMerged for the chosen target', async () => {
    let resolveMerge!: () => void;
    const onMerge = vi.fn<(...args: any[]) => any>(
      () => new Promise<void>((resolve) => (resolveMerge = resolve)),
    );
    const onMerged = vi.fn<(...args: any[]) => any>();
    render(
      <MangaDuplicatesSection
        currentMangaId={MANGA_ID}
        state={{ items: [candidate] }}
        loadPreview={async () => mergePreview()}
        onMerge={onMerge}
        onMerged={onMerged}
      />,
    );
    expandSection();
    expandSection();
    fireEvent.click(screen.getByRole('button', { name: /Merge/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Merge titles' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Merge titles' }));
    expect(screen.getByRole('button', { name: 'Merging…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    resolveMerge();
    await waitFor(() => expect(onMerged).toHaveBeenCalledWith(MANGA_ID));
  });
});

describe('MangaUnmergeDialog', () => {
  it('renders loading, error, empty and plain preview states', () => {
    const onOpenChange = vi.fn<(...args: any[]) => any>();
    const onConfirm = vi.fn<(...args: any[]) => any>(async () => {});
    const { rerender } = render(
      <MangaUnmergeDialog open isLoading onOpenChange={onOpenChange} onConfirm={onConfirm} />,
    );
    expect(screen.getByRole('button', { name: 'Split source' })).toBeDisabled();

    rerender(
      <MangaUnmergeDialog
        open
        error="load failed"
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('load failed');
    expect(screen.getByRole('button', { name: 'Split source' })).toBeDisabled();

    rerender(<MangaUnmergeDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Split source' })).toBeDisabled();

    rerender(
      <MangaUnmergeDialog
        open
        preview={unmergePreview()}
        providerLabels={{ 'prov-b': 'Provider B' }}
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByText('Provider B')).toBeInTheDocument();
    expect(screen.getByText(/Source ID remote-b/)).toBeInTheDocument();
    expect(screen.getByText(/1 chapter and 1 read state move/)).toBeInTheDocument();
    expect(screen.getByText(/1 source stays on this title/)).toBeInTheDocument();
    expect(screen.getByLabelText('Split warnings')).toHaveTextContent('Watch out');
  });

  it('renders plural counts and submits a split, closing on success', async () => {
    const onOpenChange = vi.fn<(...args: any[]) => any>();
    const onConfirm = vi.fn<(id: string) => Promise<void>>(async () => {});
    render(
      <MangaUnmergeDialog
        open
        preview={unmergePreview({
          chapterCount: 3,
          readChapterCount: 2,
          remainingMappingCount: 2,
          issues: [],
        })}
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByText(/3 chapters and 2 read states move/)).toBeInTheDocument();
    expect(screen.getByText(/2 sources stay on this title/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Split warnings')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Split source' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(MAP_B));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows split failure, disables while pending and resets on close', async () => {
    const onOpenChange = vi.fn<(...args: any[]) => any>();
    const onConfirm = vi
      .fn<(id: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('split failed'));
    render(
      <MangaUnmergeDialog
        open
        preview={unmergePreview()}
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Split source' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('split failed');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('alert')).toBeNull();

    cleanup();
    render(
      <MangaUnmergeDialog
        open
        isPending
        preview={unmergePreview({ canUnmerge: false })}
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByRole('button', { name: 'Splitting…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});
