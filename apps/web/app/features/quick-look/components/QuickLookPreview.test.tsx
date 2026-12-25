/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  type Chapter,
  type ChapterId,
  type ChapterReadState,
  type LibraryEntry,
  type LibraryStatus,
  type MangaIdentity,
} from '@app/shared';
import type { ChapterDownloadState } from '@/features/downloads/types.js';
import type { MangaDetailData } from '@/features/library/types.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activateLocale } from '@/i18n/runtime';
import { QuickLookPreview, type QuickLookPreviewProps } from './QuickLookPreview.js';

const MANGA_ID = toMangaId('manga-1');
const mappingId = toProviderMappingId('map-1');
const providerId = toProviderId('mangadex');

function makeManga(overrides: Partial<MangaIdentity> = {}): MangaIdentity {
  return {
    id: MANGA_ID,
    canonicalTitle: 'Quick Look Title',
    alternativeTitles: [],
    authors: [{ name: 'A. Author' }],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [
      {
        id: mappingId,
        providerId,
        providerMangaId: 'ext-1' as never,
        providerUrl: 'https://example.com/manga/1',
      },
    ],
    defaultProviderMappingId: mappingId,
    merged: false,
    ...overrides,
  };
}

function makeChapter(index: number): Chapter {
  return {
    id: toChapterId(`chapter-${index}`),
    mangaId: MANGA_ID,
    providerMappingId: mappingId,
    providerId,
    title: `Chapter ${index}`,
    index,
    pages: [],
  };
}

const chapters = Array.from({ length: 12 }, (_, offset) => makeChapter(offset + 1));

function makeEntry(overrides: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    id: toLibraryEntryId('entry-1'),
    mangaId: MANGA_ID,
    favorite: false,
    categoryIds: [],
    status: 'reading',
    unreadCount: 4,
    progressPercent: 42,
    lastReadChapterId: toChapterId('chapter-5'),
    ...overrides,
  };
}

function makeDetail(overrides: Partial<MangaDetailData> = {}): MangaDetailData {
  return {
    manga: makeManga(),
    chapters,
    libraryEntry: makeEntry(),
    readStates: [
      {
        chapterId: toChapterId('chapter-12'),
        mangaId: MANGA_ID,
        progress: { readPercent: 100, lastPageIndex: 3, completed: true },
      },
    ] as ChapterReadState[],
    ...overrides,
  };
}

function renderPreview(props: Partial<QuickLookPreviewProps> = {}) {
  const base: QuickLookPreviewProps = {
    manga: makeManga(),
    detail: makeDetail(),
    detailsState: 'ready',
    downloads: [],
    downloadsError: false,
    sourceLabels: { mangadex: 'MangaDex' },
    isAddPending: false,
    isStatusPending: false,
    onStatusChange: vi.fn<(status: LibraryStatus) => void>(),
    onAddToLibrary: vi.fn<() => void>(),
    onOpenChapter: vi.fn<(chapterId: ChapterId) => void>(),
    onOpenDetails: vi.fn<() => void>(),
    onRetry: vi.fn<() => void>(),
  };
  const merged = { ...base, ...props };
  return {
    ...render(
      <LocaleScope>
        <QuickLookPreview {...merged} />
      </LocaleScope>,
    ),
    props: merged,
  };
}

const download = (
  chapterId: string,
  status: ChapterDownloadState['status'],
): ChapterDownloadState => ({
  chapterId: chapterId as ChapterId,
  status,
  pageCount: 10,
  completedPages: status === 'complete' ? 10 : status === 'partial' ? 5 : 0,
  failedPages: status === 'partial' || status === 'failed' ? 5 : 0,
});

describe('QuickLookPreview', () => {
  afterEach(async () => {
    await activateLocale('en');
  });

  it('shows the loading skeleton while local data loads', () => {
    renderPreview({ detailsState: 'loading', detail: null });
    expect(screen.getByTestId('quick-look-loading')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows the error state and retries the local read', async () => {
    const onRetry = vi.fn<() => void>();
    const user = userEvent.setup();
    renderPreview({ detailsState: 'error', detail: null, onRetry });
    expect(screen.getByText('Couldn’t load preview')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Retry/ }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('shows the empty state when neither the query nor the card has an identity', () => {
    renderPreview({ manga: undefined, detail: null });
    expect(screen.getByText('Manga not found')).toBeInTheDocument();
  });

  it('renders facts, progress, status, Continue and the three latest chapters for a library title', () => {
    renderPreview();
    expect(screen.getByText('A. Author')).toBeInTheDocument();
    expect(screen.getByText('Ongoing')).toBeInTheDocument();
    expect(screen.getByText('MangaDex')).toBeInTheDocument();
    expect(screen.getByText('42% read')).toBeInTheDocument();
    expect(screen.getByText('4 unread')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Reading status' })).toHaveTextContent('Reading');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to library' })).toBeNull();
    const chapterButtons = screen.getAllByRole('button', { name: /^Open Chapter/ });
    expect(chapterButtons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Open Chapter 12',
      'Open Chapter 11',
      'Open Chapter 10',
    ]);
    expect(screen.getByText('Read')).toBeInTheDocument();
    expect(screen.getAllByText('Unread')).toHaveLength(2);
  });

  it('lays the title facts out as a wrapping row so the narrow side sheet never breaks values mid-word', () => {
    renderPreview();
    const facts = screen.getByText('A. Author').closest('[data-slot="fact-list"]');
    expect(facts).toHaveClass('flex', 'flex-wrap');
    expect(facts).not.toHaveClass('grid-cols-2');
  });

  it('saves a reading status change through the picker', async () => {
    const onStatusChange = vi.fn<(status: LibraryStatus) => void>();
    const user = userEvent.setup();
    renderPreview({ onStatusChange });
    const trigger = screen.getByRole('combobox', { name: 'Reading status' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await user.click(screen.getByRole('option', { name: 'Completed' }));
    expect(onStatusChange).toHaveBeenCalledWith('completed');
  });

  it('disables the status picker while a status change is pending', () => {
    renderPreview({ isStatusPending: true });
    expect(screen.getByRole('combobox', { name: 'Reading status' })).toBeDisabled();
  });

  it('starts reading at the first chapter when nothing has been read yet', () => {
    const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
    const { lastReadChapterId: _lastRead, progressPercent: _progress, ...freshEntry } = makeEntry();
    const detail = makeDetail({
      libraryEntry: freshEntry,
      readStates: [],
    });
    renderPreview({ detail, onOpenChapter });
    expect(screen.getByText('0% read')).toBeInTheDocument();
    const start = screen.getByRole('button', { name: 'Start reading' });
    fireEvent.click(start);
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('chapter-1'));
  });

  it('starts and lists chapters in the app language when a title has several (#880)', () => {
    const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
    const { lastReadChapterId: _lastRead, progressPercent: _progress, ...freshEntry } = makeEntry();
    const detail = makeDetail({
      libraryEntry: freshEntry,
      chapters: ['pt-BR', 'it', 'en'].map((language) => ({
        ...makeChapter(1),
        id: toChapterId(`${language === 'en' ? 'z' : 'a'}-${language}`),
        title: `Chapter 1 - ${language}`,
        language,
      })),
      readStates: [],
    });
    renderPreview({ detail, onOpenChapter });
    fireEvent.click(screen.getByRole('button', { name: 'Start reading' }));
    expect(onOpenChapter).toHaveBeenCalledWith('z-en');
    expect(screen.getByRole('button', { name: 'Open Chapter 1 - en' })).toBeInTheDocument();
  });

  it('opens the continue chapter and a latest chapter in the reader', () => {
    const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
    renderPreview({ onOpenChapter });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onOpenChapter).toHaveBeenLastCalledWith(toChapterId('chapter-5'));
    fireEvent.click(screen.getByRole('button', { name: 'Open Chapter 12' }));
    expect(onOpenChapter).toHaveBeenLastCalledWith(toChapterId('chapter-12'));
  });

  it('reports Open details', () => {
    const onOpenDetails = vi.fn<() => void>();
    renderPreview({ onOpenDetails });
    fireEvent.click(screen.getByRole('button', { name: 'Open details' }));
    expect(onOpenDetails).toHaveBeenCalledOnce();
  });

  it('shows Add to library for a provider-only title and reports the add with pending feedback', () => {
    const onAddToLibrary = vi.fn<() => void>();
    const { rerender, props } = renderPreview({
      manga: makeManga(),
      detail: null,
      downloads: [],
      onAddToLibrary,
    });
    expect(screen.queryByRole('combobox', { name: 'Reading status' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    expect(
      screen.getByText(
        'Chapters, progress and offline availability appear after you add this title.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Not offline')).toBeNull();
    expect(screen.queryByText('No chapters saved yet.')).toBeNull();
    expect(screen.queryByText('No chapters available')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add to library' }));
    expect(onAddToLibrary).toHaveBeenCalledOnce();

    rerender(
      <LocaleScope>
        <QuickLookPreview {...props} isAddPending />
      </LocaleScope>,
    );
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
  });

  it('keeps a local title with no saved chapters honest instead of claiming not offline', () => {
    const detail = makeDetail({
      chapters: [],
      readStates: [],
    });
    renderPreview({ detail, downloads: [] });
    expect(screen.getByRole('combobox', { name: 'Reading status' })).toBeInTheDocument();
    expect(screen.getByText('No chapters saved yet.')).toBeInTheDocument();
    expect(screen.queryByText('Not offline')).toBeNull();
    expect(screen.queryByText('No chapters available')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Open Chapter/ })).toBeNull();
  });

  it('renders complete offline state', () => {
    renderPreview({
      downloads: chapters.map((chapter) => download(chapter.id, 'complete')),
    });
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.getByText('12 of 12 chapters offline')).toBeInTheDocument();
  });

  it('renders partial offline state with failed chapter copy', () => {
    renderPreview({
      downloads: [
        download('chapter-1', 'complete'),
        download('chapter-2', 'partial'),
        download('chapter-3', 'complete'),
        download('chapter-4', 'failed'),
        download('chapter-5', 'failed'),
      ],
    });
    expect(screen.getByText('Partially offline')).toBeInTheDocument();
    expect(screen.getByText('3 of 12 chapters offline')).toBeInTheDocument();
    expect(screen.getByText('2 chapters failed to download')).toBeInTheDocument();
  });

  it('renders not offline with no downloads and the downloads loading skeleton', () => {
    const { rerender, props } = renderPreview({ downloads: [] });
    expect(screen.getByText('Not offline')).toBeInTheDocument();
    rerender(
      <LocaleScope>
        <QuickLookPreview {...props} downloads={undefined} />
      </LocaleScope>,
    );
    expect(screen.queryByText('Not offline')).toBeNull();
  });

  it('renders a downloads query error without claiming offline state', () => {
    renderPreview({ downloads: undefined, downloadsError: true });
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t check offline status.');
    expect(screen.queryByText('Not offline')).toBeNull();
  });

  it('falls back to the card title and facts while the local read is loading', () => {
    renderPreview({ detailsState: 'loading', detail: null });
    expect(screen.getByTestId('quick-look-loading')).toBeInTheDocument();
  });

  it('renders Spanish catalog copy when the locale is Spanish', async () => {
    await activateLocale('es');
    renderPreview({ detail: null, isAddPending: true, downloads: [] });
    expect(screen.getByRole('button', { name: 'Agregando…' })).toBeDisabled();
    expect(
      screen.getByText(
        'Los capítulos, el progreso y la disponibilidad sin conexión aparecen después de añadir este título.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('No disponible sin conexión')).toBeNull();
    expect(screen.getByRole('button', { name: 'Abrir detalles' })).toBeInTheDocument();
  });
});
