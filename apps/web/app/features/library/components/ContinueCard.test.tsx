/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  type LibraryEntry,
  type MangaIdentity,
} from '@app/shared';
import { ContinueCard } from './ContinueCard.js';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';
import { resetTouchScrollActivity, TOUCH_TAP_SLOP_PX } from '@/lib/touch-tap-guard.js';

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

if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

describe('ContinueCard', () => {
  it('names the chapter and page and resumes that chapter, while the title opens its page', () => {
    const onResume = vi.fn<(id: string) => void>();
    const onOpenManga = vi.fn<(id: string) => void>();
    render(
      <ContinueCard
        item={{ ...item, lastReadPosition: { page: 8, pageCount: 13, percent: 62 } }}
        onOpenManga={onOpenManga}
        onResume={onResume}
      />,
    );
    expect(screen.getByText('Chapter 1 · 8 / 13')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '62');
    fireEvent.click(screen.getByRole('button', { name: 'Continue reading Title One' }));
    expect(onResume).toHaveBeenCalledWith(toChapterId('c1'));
    expect(onOpenManga).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Title One' }));
    expect(onOpenManga).toHaveBeenCalledWith(manga.id);
  });

  it('leaves the page out when the page list was never stored', () => {
    render(
      <ContinueCard
        item={{ ...item, lastReadPosition: { page: 8, percent: 62 } }}
        onOpenManga={() => {}}
        onResume={() => {}}
      />,
    );
    expect(screen.getByText('Chapter 1')).toBeInTheDocument();
  });

  it('starts an unread title with its unread count and no progress', () => {
    const onStart = vi.fn<(id: string) => void>();
    render(<ContinueCard item={item} onOpenManga={() => {}} onStart={onStart} />);
    expect(screen.getByText('1 unread')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start reading Title One' }));
    expect(onStart).toHaveBeenCalledWith(manga.id);
  });

  it('offers the title menu to keyboards and right-click when actions are wired', () => {
    render(
      <ContinueCard
        item={item}
        onOpenManga={() => {}}
        onCardAction={() => {}}
        onStart={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'More actions for Title One' })).toBeInTheDocument();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Title One' }));
    expect(screen.getByText('Quick look')).toBeInTheDocument();
  });

  it('suppresses accidental title open on touch drag while keeping stationary taps instant', () => {
    resetTouchScrollActivity();
    const onOpenManga = vi.fn<(id: string) => void>();
    render(<ContinueCard item={item} onOpenManga={onOpenManga} onResume={() => {}} />);
    const titleButton = screen.getByRole('button', { name: 'Title One' });

    fireEvent.pointerDown(titleButton, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 40,
      clientY: 80,
    });
    fireEvent.pointerMove(titleButton, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 40,
      clientY: 80 + TOUCH_TAP_SLOP_PX + 5,
    });
    fireEvent.pointerUp(titleButton, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 40,
      clientY: 80 + TOUCH_TAP_SLOP_PX + 5,
    });
    fireEvent.click(titleButton, { detail: 1 });
    expect(onOpenManga).not.toHaveBeenCalled();

    fireEvent.pointerDown(titleButton, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 2,
      clientX: 40,
      clientY: 80,
    });
    fireEvent.pointerUp(titleButton, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 2,
      clientX: 41,
      clientY: 81,
    });
    fireEvent.click(titleButton, { detail: 1 });
    expect(onOpenManga).toHaveBeenCalledTimes(1);
    resetTouchScrollActivity();
  });
});
