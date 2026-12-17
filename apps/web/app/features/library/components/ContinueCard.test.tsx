/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  type LibraryEntry,
  type MangaIdentity,
} from '@app/shared';
import type { OfflineSummary } from '@/features/downloads/offline-summary.js';
import { ContinueCard } from './ContinueCard.js';
import { ContinueReadingSection } from './LibrarySections.js';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';

afterEach(() => {
  cleanup();
});

const manga = {
  id: toMangaId('m1'),
  canonicalTitle: 'Title One',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing',
  contentRating: 'safe',
  providerMappings: [],
  defaultProviderMappingId: 'map-1' as never,
  merged: false,
} as MangaIdentity;
const entry = { id: toLibraryEntryId('e1'), mangaId: manga.id, status: 'reading' } as LibraryEntry;
const item: LibraryOverviewItem = {
  item: { entry, manga },
  chapterCount: 2,
  unreadCount: 1,
  lastReadChapter: {
    id: toChapterId('c1'),
    providerMappingId: 'm' as never,
    title: 'Ch 1',
    index: 1,
  },
};

const summary = (
  state: OfflineSummary['state'],
  offlineChapters: number,
  totalChapters: number,
): OfflineSummary => ({ state, offlineChapters, totalChapters, failedChapters: 0 });

describe('ContinueCard offline glyph', () => {
  it('shows the offline badge when the up-next title is fully downloaded', () => {
    render(<ContinueCard item={item} offline={summary('complete', 2, 2)} onResume={() => {}} />);
    expect(screen.getByText('Offline')).toHaveAttribute('aria-label', '2 of 2 chapters offline');
  });

  it('shows the partial chapter count when some chapters are offline', () => {
    render(<ContinueCard item={item} offline={summary('partial', 1, 2)} onResume={() => {}} />);
    expect(screen.getByText('1/2 offline')).toHaveAttribute(
      'aria-label',
      '1 of 2 chapters offline',
    );
  });

  it('hides the offline badge when nothing is downloaded', () => {
    render(<ContinueCard item={item} offline={summary('none', 0, 2)} onResume={() => {}} />);
    expect(screen.queryByText('Offline')).toBeNull();
    expect(screen.queryByLabelText(/chapters offline/)).toBeNull();
  });

  it('reads per-title offline state from the up-next section map', () => {
    const onResume = vi.fn<(id: string) => void>();
    render(
      <ContinueReadingSection
        items={[item]}
        offlineByManga={new Map([[manga.id, summary('complete', 2, 2)]])}
        onResume={onResume}
      />,
    );
    expect(screen.getByText('Offline')).toBeInTheDocument();
  });
});
