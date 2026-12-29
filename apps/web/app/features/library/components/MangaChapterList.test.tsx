/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  toChapterId,
  toChapterPageId,
  toMangaId,
  toProviderMappingId,
  type Chapter,
  type ChapterReadState,
} from '@app/shared';
import { LONG_PRESS_MS } from '@/lib/long-press.js';
import { resetTouchScrollActivity, TOUCH_TAP_SLOP_PX } from '@/lib/touch-tap-guard.js';
import { MangaChapterList } from './MangaChapterList.js';

if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
  HTMLElement.prototype.scrollIntoView = vi.fn<(...args: unknown[]) => void>();
}
if (typeof window.scrollTo !== 'function') {
  window.scrollTo = vi.fn<(...args: unknown[]) => void>();
}

// Deterministic window: the real virtualizer needs a laid-out scroll parent,
// which jsdom does not have. These fake rows prove the component renders only
// the window and keeps the remaining total addressable through aria.
const { scrollToOffsetSpy } = vi.hoisted(() => ({
  scrollToOffsetSpy: vi.fn<(offset: number, options?: unknown) => void>(),
}));

vi.mock('@tanstack/react-virtual', () => {
  const measureElement = vi.fn<(...args: unknown[]) => unknown>();
  return {
    useVirtualizer: (options: { count: number; enabled?: boolean }) => ({
      getTotalSize: () => options.count * 64,
      getVirtualItems: () =>
        options.enabled === false
          ? []
          : Array.from({ length: Math.min(options.count, 3) }, (_, index) => ({
              key: index,
              index,
              start: index * 64,
              size: 64,
            })),
      measureElement,
      scrollToOffset: scrollToOffsetSpy,
    }),
  };
});

const MANGA_ID = toMangaId('manga-1');
const MAPPING_ID = toProviderMappingId('map-1');

function chapter(id: string, index: number, pages = 0, publishedAt?: string): Chapter {
  return {
    id: toChapterId(id),
    mangaId: MANGA_ID,
    providerMappingId: MAPPING_ID,
    title: `Chapter ${index}`,
    index,
    pages: Array.from({ length: pages }, (_, pageIndex) => ({
      id: toChapterPageId(`${id}-page-${pageIndex}`),
      index: pageIndex,
      image: { url: `https://example.com/${id}/${pageIndex}.jpg` },
    })),
    ...(publishedAt !== undefined ? { publishedAt } : {}),
  };
}

const chapters = [
  chapter('c-1', 1, 3, '2024-01-01T00:00:00Z'),
  chapter('c-2', 2, 0, '2024-03-01T00:00:00Z'),
  chapter('c-3', 3, 0, '2024-02-01T00:00:00Z'),
];
const readStates: ChapterReadState[] = [
  {
    chapterId: toChapterId('c-1'),
    mangaId: MANGA_ID,
    progress: { readPercent: 100, lastPageIndex: 2, completed: true },
  },
];

// One column, as on a phone; "Given a wide page" widens it.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
});
afterEach(() => vi.restoreAllMocks());

describe('MangaChapterList', () => {
  it('shows the unread count in the filter, the download badge and the read state in words', () => {
    render(
      <MangaChapterList
        chapters={chapters}
        readStates={readStates}
        downloads={[
          {
            chapterId: toChapterId('c-2'),
            status: 'complete',
            pageCount: 3,
            completedPages: 3,
            failedPages: 0,
          },
        ]}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
      />,
    );

    expect(screen.getByTestId('chapter-summary')).toHaveTextContent(/^2 unread$/);
    expect(screen.getByRole('radio', { name: 'Unread 2' })).toHaveTextContent(/^Unread2$/);
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Chapter 1' })).toHaveAccessibleDescription(
      /\bRead$/,
    );
    expect(screen.getByRole('button', { name: 'Open Chapter 3' })).toHaveAccessibleDescription(
      /\bUnread$/,
    );
  });

  it('Given a typed no-match, Then it lists the available languages instead of an empty list', () => {
    render(
      <MangaChapterList
        chapters={[]}
        mappingId={MAPPING_ID}
        contentNoMatch={{ available: ['en', 'ja'] }}
        onOpenChapter={() => {}}
      />,
    );
    expect(screen.getByTestId('chapter-summary')).toHaveTextContent(
      'No chapters in the selected languages.',
    );
    const alert = screen.getByTestId('chapter-no-match');
    expect(alert).toHaveTextContent('No chapters in your selected languages');
    expect(alert).toHaveTextContent('This shop offers: en, ja.');
    expect(screen.queryByText('No chapters available')).not.toBeInTheDocument();
  });

  it('Given an empty filtered window with unknown-language local rows, Then it lists und and the count', () => {
    render(
      <MangaChapterList
        chapters={[]}
        mappingId={MAPPING_ID}
        filteredByLanguage
        localChapterCount={2}
        unknownLanguageCount={2}
        availableLanguages={['en', 'ja']}
        onOpenChapter={() => {}}
      />,
    );
    const alert = screen.getByTestId('chapter-no-match');
    expect(alert).toHaveTextContent('2 chapters have unknown language (und).');
    expect(alert).toHaveTextContent('This shop offers: en, ja, und.');
    expect(screen.getByTestId('chapter-summary')).toHaveTextContent(
      '2 chapters have unknown language.',
    );
  });

  describe('Given one chapter in several languages', () => {
    const release = (language: string, index: number, id = `${language}-${index}`): Chapter => ({
      ...chapter(id, index),
      language,
      publishedAt: new Date(Date.now() - 3 * 86_400_000 - 60_000).toISOString(),
    });
    const releases = [release('en', 1), release('es', 1), release('en', 2), release('es', 2)];
    const completed = (id: string): ChapterReadState => ({
      chapterId: toChapterId(id),
      mangaId: MANGA_ID,
      progress: { readPercent: 100, lastPageIndex: 2, completed: true },
    });

    it('Then it is one row, newest first, with its languages and age, and opens the first language', async () => {
      const onOpenChapter = vi.fn<(id: string) => void>();
      render(
        <MangaChapterList
          chapters={releases}
          localChapters={[...releases, release('fr', 1)]}
          languageOrder={['es', 'en']}
          mappingId={MAPPING_ID}
          onOpenChapter={onOpenChapter}
        />,
      );
      const rows = screen.getAllByRole('listitem');
      expect(rows.map((row) => row.textContent)).toEqual([
        'Chapter 2ES · EN · 3 days Unread',
        'Chapter 1ES · EN · FR · 3 days Unread',
      ]);
      expect(screen.getByRole('radio', { name: 'Unread 2' })).toBeInTheDocument();
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Open Chapter 1' }));
      expect(onOpenChapter).toHaveBeenLastCalledWith('es-1');
      await user.click(screen.getByRole('button', { name: 'More actions for chapter 1' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Read in French' }));
      expect(onOpenChapter).toHaveBeenLastCalledWith('fr-1');
    });

    it('When a read row is marked unread, Then it is marked once, for all its releases', async () => {
      const onSetChapterRead = vi.fn<(id: string, read: boolean) => Promise<void>>(async () => {});
      render(
        <MangaChapterList
          chapters={releases}
          readStates={[completed('en-1'), completed('es-1')]}
          mappingId={MAPPING_ID}
          onOpenChapter={() => {}}
          onSetChapterRead={onSetChapterRead}
        />,
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'More actions for chapter 1' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Mark unread' }));
      await waitFor(() => expect(onSetChapterRead.mock.calls).toEqual([['en-1', false]]));
    });

    it('When only Spanish is shown, Then a chapter read in English is read, and can be unmarked', async () => {
      const onSetChapterRead = vi.fn<(id: string, read: boolean) => Promise<void>>(async () => {});
      render(
        <MangaChapterList
          chapters={releases.filter(({ language }) => language === 'es')}
          localChapters={releases}
          readStates={[completed('en-1')]}
          mappingId={MAPPING_ID}
          onOpenChapter={() => {}}
          onSetChapterRead={onSetChapterRead}
        />,
      );
      expect(screen.getByRole('radio', { name: 'Unread 1' })).toBeInTheDocument();
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'More actions for chapter 1' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Mark unread' }));
      await waitFor(() => expect(onSetChapterRead.mock.calls).toEqual([['es-1', false]]));
    });
  });

  it('shows download status and sends the matching per-row command', async () => {
    const onDownloadCommand = vi.fn<(chapterId: string, command: string) => void>();
    render(
      <MangaChapterList
        chapters={chapters}
        downloads={[
          {
            chapterId: toChapterId('c-1'),
            status: 'partial',
            pageCount: 3,
            completedPages: 2,
            failedPages: 1,
          },
          {
            chapterId: toChapterId('c-2'),
            status: 'downloading',
            pageCount: 10,
            completedPages: 4,
            failedPages: 0,
          },
        ]}
        downloadProgress={{
          chapterId: toChapterId('c-2'),
          completedPages: 7,
          pageCount: 10,
        }}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onDownloadCommand={onDownloadCommand}
      />,
    );

    expect(screen.getByText('Partial 2/3')).toBeInTheDocument();
    // Live engine progress replaces the persisted count while it downloads.
    expect(screen.getByText('Downloading 7/10')).toBeInTheDocument();

    const user = userEvent.setup();
    const partial = { name: 'Download of chapter 1: Partial 2/3' };
    await user.click(screen.getByRole('button', partial));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Retry' }));
    expect(onDownloadCommand).toHaveBeenLastCalledWith(toChapterId('c-1'), 'retry');
    await user.click(screen.getByRole('button', partial));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    expect(onDownloadCommand).toHaveBeenLastCalledWith(toChapterId('c-1'), 'remove');
    await user.click(screen.getByRole('button', { name: 'Cancel download: chapter 2' }));
    expect(onDownloadCommand).toHaveBeenLastCalledWith(toChapterId('c-2'), 'cancel');
    await user.click(screen.getByRole('button', { name: 'Download chapter 3' }));
    expect(onDownloadCommand).toHaveBeenLastCalledWith(toChapterId('c-3'), 'download');
  });

  describe.each([
    ['another language', 'en'],
    ['another release of the same language', 'es'],
  ])('Given a row whose saved copy is in %s', (_, language) => {
    const releases = [
      { ...chapter('unsaved', 1), language: 'es' },
      { ...chapter('saved', 1), language },
      { ...chapter('next', 2), language: 'es' },
    ];
    const saved = {
      chapterId: toChapterId('saved'),
      status: 'complete',
      pageCount: 3,
      completedPages: 3,
      failedPages: 0,
    } as const;
    const setup = (extra: Partial<Parameters<typeof MangaChapterList>[0]> = {}) => {
      const onOpenChapter = vi.fn<(id: string) => void>();
      const onDownloadCommand = vi.fn<(id: string, command: string) => void>();
      render(
        <MangaChapterList
          chapters={releases}
          languageOrder={['es', 'en']}
          mappingId={MAPPING_ID}
          downloads={[saved]}
          onOpenChapter={onOpenChapter}
          onDownloadCommand={onDownloadCommand}
          {...extra}
        />,
      );
      return { user: userEvent.setup(), onOpenChapter, onDownloadCommand };
    };

    it('Then it opens that copy, says it is offline, and is not downloaded again', async () => {
      const { user, onOpenChapter, onDownloadCommand } = setup();
      const open = screen.getByRole('button', { name: 'Open Chapter 1' });
      expect(open).toHaveAccessibleDescription(/Offline$/);
      await user.click(open);
      expect(onOpenChapter).toHaveBeenCalledWith('saved');
      await user.click(screen.getByRole('button', { name: 'Download chapters' }));
      await user.click(await screen.findByRole('menuitem', { name: 'All unread' }));
      expect(onDownloadCommand.mock.calls).toEqual([['next', 'download']]);
    });

    it('When the other release was started, Then the copy still shows and can be removed', async () => {
      const { user, onOpenChapter, onDownloadCommand } = setup({
        readStates: [
          {
            chapterId: toChapterId('unsaved'),
            mangaId: MANGA_ID,
            progress: { readPercent: 10, lastPageIndex: 1, completed: false },
          },
        ],
      });
      await user.click(screen.getByRole('button', { name: 'Open Chapter 1' }));
      expect(onOpenChapter).toHaveBeenCalledWith('unsaved');
      await user.click(screen.getByRole('button', { name: 'Download of chapter 1: Offline' }));
      expect(screen.getByRole('menuitem', { name: 'Download' })).toBeInTheDocument();
      await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
      expect(onDownloadCommand.mock.calls).toEqual([['saved', 'remove']]);
    });

    it('When the other release is downloading, Then the row shows it beside the saved one and can cancel it', async () => {
      const running = {
        ...saved,
        chapterId: toChapterId('unsaved'),
        status: 'downloading',
        completedPages: 1,
      } as const;
      const { user, onDownloadCommand } = setup({
        downloads: [saved, running],
        downloadProgress: {
          chapterId: toChapterId('unsaved'),
          completedPages: 2,
          pageCount: 3,
        },
      });
      expect(screen.getByText('Downloading 2/3')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Open Chapter 1' })).toHaveAccessibleDescription(
        /Offline$/,
      );
      await user.click(
        screen.getByRole('button', { name: 'Download of chapter 1: Offline · Downloading 2/3' }),
      );
      expect(screen.getByRole('menuitem', { name: 'Remove' })).toBeInTheDocument();
      await user.click(screen.getByRole('menuitem', { name: 'Cancel' }));
      expect(onDownloadCommand.mock.calls).toEqual([['unsaved', 'cancel']]);
    });

    it('When the other release failed, Then the row says so and retries only that one', async () => {
      const { user, onDownloadCommand } = setup({
        downloads: [
          saved,
          { ...saved, chapterId: toChapterId('unsaved'), status: 'failed', completedPages: 0 },
        ],
      });
      expect(screen.getByText('Download failed')).toBeVisible();
      await user.click(
        screen.getByRole('button', { name: 'Download of chapter 1: Offline · Download failed' }),
      );
      await user.click(await screen.findByRole('menuitem', { name: 'Retry' }));
      expect(onDownloadCommand.mock.calls).toEqual([['unsaved', 'retry']]);
    });

    it('When the other release failed, Then the sheet on a phone says both states', async () => {
      const original = window.matchMedia;
      window.matchMedia = ((query: string) => ({
        matches: query.includes('coarse'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
      try {
        const { user } = setup({
          downloads: [saved, { ...saved, chapterId: toChapterId('unsaved'), status: 'failed' }],
        });
        await user.click(
          screen.getByRole('button', { name: 'Download of chapter 1: Offline · Download failed' }),
        );
        expect(
          await screen.findByText('Downloaded on this device · The download failed'),
        ).toBeInTheDocument();
      } finally {
        window.matchMedia = original;
      }
    });

    it('When both are saved, Then Remove removes both', async () => {
      const { user, onDownloadCommand } = setup({
        downloads: [saved, { ...saved, chapterId: toChapterId('unsaved') }],
      });
      await user.click(screen.getByRole('button', { name: 'Download of chapter 1: Offline' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
      expect(onDownloadCommand.mock.calls.map(([id]) => id).sort()).toEqual(['saved', 'unsaved']);
    });
  });

  it('filters to unread and read chapters', () => {
    render(
      <MangaChapterList
        chapters={chapters}
        readStates={readStates}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Unread 2' }));
    expect(screen.queryByText('Chapter 1')).toBeNull();
    expect(screen.getByText('Chapter 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Read' }));
    expect(screen.getByText('Chapter 1')).toBeInTheDocument();
    expect(screen.queryByText('Chapter 2')).toBeNull();
  });

  it('shows loading and retryable error states when a new source has no local chapters', () => {
    const onRetryLoad = vi.fn<() => void>();
    const view = render(
      <MangaChapterList chapters={[]} mappingId={MAPPING_ID} isLoading onOpenChapter={() => {}} />,
    );

    expect(screen.getByTestId('chapter-summary')).toHaveTextContent('Loading chapters…');
    expect(screen.queryByText("This title doesn't have any chapters yet.")).toBeNull();

    view.rerender(
      <MangaChapterList
        chapters={[]}
        mappingId={MAPPING_ID}
        loadError="Provider is unavailable."
        onOpenChapter={() => {}}
        onRetryLoad={onRetryLoad}
      />,
    );

    const status = view.container.querySelector('[data-slot="status-page"]');
    expect(status?.getAttribute('data-size')).toBe('compact');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Provider is unavailable.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalledTimes(1);
  });

  it('reorders chapters by latest publish date', async () => {
    const user = userEvent.setup();
    render(
      <MangaChapterList chapters={chapters} mappingId={MAPPING_ID} onOpenChapter={() => {}} />,
    );

    await user.click(screen.getByRole('button', { name: /^Sort chapters: ?Newest first$/ }));
    expect(await screen.findByRole('menuitemradio', { name: 'Newest first' })).toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: 'Release date' }));
    expect(
      screen.getByRole('button', { name: /^Sort chapters: ?Release date$/ }),
    ).toBeInTheDocument();

    const order = screen
      .getAllByRole('button', { name: /^Open / })
      .map((button) => button.textContent?.match(/Chapter \d/)?.[0]);
    expect(order).toEqual(['Chapter 2', 'Chapter 3', 'Chapter 1']);
  });

  it('Given large text, Then one menu holds sorting and downloads, and both work from it', async () => {
    const user = userEvent.setup();
    const onDownloadCommand = vi.fn<(chapterId: string, command: string) => void>();
    render(
      <MangaChapterList
        chapters={chapters}
        readStates={readStates}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onDownloadCommand={onDownloadCommand}
      />,
    );
    const open = () => user.click(screen.getByRole('button', { name: 'Sort and download' }));

    await open();
    const sorting = await screen.findByRole('group', { name: 'Sort chapters' });
    expect(within(sorting).getAllByRole('menuitemradio')).toHaveLength(4);
    await user.click(within(sorting).getByRole('menuitemradio', { name: 'Unread first' }));
    expect(screen.getAllByRole('button', { name: /^Open / })[0]).toHaveAccessibleName(
      'Open Chapter 2',
    );

    await open();
    await user.click(await screen.findByRole('menuitem', { name: 'All unread' }));
    expect(onDownloadCommand.mock.calls).toEqual([
      ['c-2', 'download'],
      ['c-3', 'download'],
    ]);
  });

  it('Given nothing to download, Then Sort stays a button and there is no combined menu', () => {
    render(
      <MangaChapterList chapters={chapters} mappingId={MAPPING_ID} onOpenChapter={() => {}} />,
    );
    expect(
      screen.getByRole('button', { name: /^Sort chapters: ?Newest first$/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sort and download' })).toBeNull();
  });

  it('marks one chapter read/unread and earlier chapters read', () => {
    const onSetChapterRead = vi.fn<(chapterId: unknown, read: boolean) => void>();
    const onMarkPreviousRead = vi.fn<(chapterId: unknown) => void>();

    render(
      <MangaChapterList
        chapters={chapters}
        readStates={readStates}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onSetChapterRead={onSetChapterRead}
        onMarkPreviousRead={onMarkPreviousRead}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions for chapter 1' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark unread' }));
    expect(onSetChapterRead).toHaveBeenCalledWith(toChapterId('c-1'), false);

    fireEvent.click(screen.getByRole('button', { name: 'More actions for chapter 2' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark read' }));
    expect(onSetChapterRead).toHaveBeenCalledWith(toChapterId('c-2'), true);

    fireEvent.click(screen.getByRole('button', { name: 'More actions for chapter 3' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark previous read' }));
    expect(onMarkPreviousRead).toHaveBeenCalledWith(toChapterId('c-3'));
  });

  it('keeps a small chapter list unvirtualized and lists every row', () => {
    render(
      <MangaChapterList chapters={chapters} mappingId={MAPPING_ID} onOpenChapter={() => {}} />,
    );

    const list = screen.getByRole('list', { name: 'Chapters' });
    expect(list).not.toHaveAttribute('data-virtualized');
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  });

  it('mounts only a window of a 138-chapter list and keeps the full set addressable', () => {
    const many = Array.from({ length: 138 }, (_, index) => chapter(`c-${index + 1}`, index + 1));

    render(
      <div style={{ width: 800, height: 600, overflow: 'auto' }}>
        <MangaChapterList chapters={many} mappingId={MAPPING_ID} onOpenChapter={() => {}} />
      </div>,
    );

    const list = screen.getByRole('list', { name: 'Chapters' });
    const rows = within(list).getAllByRole('listitem');

    expect(list).toHaveAttribute('data-virtualized');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(40);
    expect(rows[0]).toHaveAttribute('aria-setsize', '138');
    expect(rows[0]).toHaveAttribute('aria-posinset', '1');
  });

  it('keeps the list and shows user-safe copy when a read write fails', async () => {
    render(
      <MangaChapterList
        chapters={chapters}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onSetChapterRead={async () => {
          throw new Error('INTERNAL_SECRET at handle.run');
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions for chapter 1' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark read' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update reading state.');
    expect(screen.queryByText(/INTERNAL_SECRET/)).toBeNull();
    expect(screen.getByText('Chapter 1')).toBeInTheDocument();
  });

  it('Given a focused chapter row, When Tab leaves its last control, Then focus moves to the next row', () => {
    render(
      <MangaChapterList chapters={chapters} mappingId={MAPPING_ID} onOpenChapter={() => {}} />,
    );
    const rows = screen.getAllByRole('listitem');
    const controls = within(rows[0]!).getAllByRole('button');
    controls[controls.length - 1]!.focus();

    fireEvent.keyDown(rows[0]!, { key: 'Tab' });

    expect(within(rows[1]!).getAllByRole('button')[0]).toHaveFocus();
  });

  it('Given the toolbar Download menu, When Next 5 unread is chosen, Then only unread chapters download', async () => {
    const user = userEvent.setup();
    const onDownloadCommand = vi.fn<(chapterId: string, command: string) => void>();
    render(
      <MangaChapterList
        chapters={chapters}
        readStates={readStates}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onDownloadCommand={onDownloadCommand}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Download chapters' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Next 5 unread' }));

    expect(onDownloadCommand).toHaveBeenCalledTimes(2);
    expect(onDownloadCommand).toHaveBeenCalledWith(toChapterId('c-2'), 'download');
    expect(onDownloadCommand).toHaveBeenCalledWith(toChapterId('c-3'), 'download');
  });

  it('shows the published date as a time element in the row meta', () => {
    const { container } = render(
      <MangaChapterList chapters={chapters} mappingId={MAPPING_ID} onOpenChapter={() => {}} />,
    );
    const time = container.querySelector('time[datetime="2024-03-01T00:00:00Z"]');
    expect(time).not.toBeNull();
  });

  it('Given read and download actions are available, When a chapter row is tabbed, Then it has only the open and overflow tab stops', () => {
    render(
      <MangaChapterList
        chapters={chapters}
        readStates={readStates}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onSetChapterRead={() => {}}
        onDownloadCommand={() => {}}
      />,
    );
    const firstRow = screen.getAllByRole('listitem').at(-1)!;
    expect(within(firstRow).getAllByRole('button')).toHaveLength(3);
    expect(
      within(firstRow).getByRole('button', { name: 'Download chapter 1' }),
    ).toBeInTheDocument();
    expect(within(firstRow).getByRole('button', { name: 'Open Chapter 1' })).toBeInTheDocument();
    expect(
      within(firstRow).getByRole('button', { name: 'More actions for chapter 1' }),
    ).toBeInTheDocument();
  });

  it('Given a focused chapter row, When ArrowDown is pressed, Then focus moves to the next row', () => {
    render(
      <MangaChapterList chapters={chapters} mappingId={MAPPING_ID} onOpenChapter={() => {}} />,
    );
    const rows = screen.getAllByRole('listitem');
    within(rows[0]!).getAllByRole('button')[0]!.focus();

    fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' });

    expect(within(rows[1]!).getAllByRole('button')[0]).toHaveFocus();
  });

  describe('Given a wide page', () => {
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    });
    const open = (row: HTMLElement) => within(row).getAllByRole('button')[0]!;

    it('Then chapters stand two in a line, in order, and only a window of them is mounted', () => {
      const many = Array.from({ length: 61 }, (_, index) => chapter(`c-${index}`, index + 1));
      render(
        <div style={{ width: 1000, height: 600, overflow: 'auto' }}>
          <MangaChapterList chapters={many} mappingId={MAPPING_ID} onOpenChapter={() => {}} />
        </div>,
      );
      const rows = screen.getAllByRole('listitem');
      // Three lines are in the fake window.
      expect(rows.map((row) => row.getAttribute('aria-posinset'))).toEqual([
        '1',
        '2',
        '3',
        '4',
        '5',
        '6',
      ]);
      expect(rows[0]).toHaveAttribute('aria-setsize', '61');
      expect(rows.map((row) => row.style.left)).toEqual(['0%', '50%', '0%', '50%', '0%', '50%']);
      expect(rows[3]?.style.transform).toBe(rows[2]?.style.transform);

      // The last of 61 is alone on line 31.
      scrollToOffsetSpy.mockClear();
      open(rows[0]!).focus();
      fireEvent.keyDown(rows[0]!, { key: 'End' });
      expect(scrollToOffsetSpy).toHaveBeenCalledWith(30 * 64);
    });

    it('When arrows are pressed, Then they move by line and by chapter, and stop at the edges', () => {
      render(
        <MangaChapterList chapters={chapters} mappingId={MAPPING_ID} onOpenChapter={() => {}} />,
      );
      const rows = screen.getAllByRole('listitem');
      open(rows[0]!).focus();
      const press = (from: number, key: string, to: number) => {
        fireEvent.keyDown(rows[from]!, { key });
        expect(rows[to]).toContainElement(document.activeElement as HTMLElement);
      };
      press(0, 'ArrowRight', 1);
      press(1, 'ArrowDown', 2);
      press(2, 'ArrowDown', 2);
      press(2, 'ArrowUp', 0);
      press(0, 'ArrowLeft', 0);
    });
  });

  it('Given a windowed list, When End is pressed, Then the virtualizer scrolls to the last chapter before focusing it', () => {
    const many = Array.from({ length: 138 }, (_, index) => chapter(`c-${index}`, index + 1));
    render(
      <div style={{ width: 800, height: 600, overflow: 'auto' }}>
        <MangaChapterList chapters={many} mappingId={MAPPING_ID} onOpenChapter={() => {}} />
      </div>,
    );
    const rows = screen.getAllByRole('listitem');
    within(rows[0]!).getAllByRole('button')[0]!.focus();
    scrollToOffsetSpy.mockClear();

    fireEvent.keyDown(rows[0]!, { key: 'End' });

    // jsdom has no layout, so the list offset is 0 and the uniform row is 64.
    expect(scrollToOffsetSpy).toHaveBeenCalledWith(137 * 64);
  });
});

describe('MangaChapterList branch coverage', () => {
  it('renders queued, cancelled and failed downloads with their commands', async () => {
    const onDownloadCommand = vi.fn<(chapterId: string, command: string) => void>();
    render(
      <MangaChapterList
        chapters={[1, 2, 3, 4, 5].map((index) => chapter(`c-${index}`, index))}
        downloads={[
          {
            chapterId: toChapterId('c-1'),
            status: 'queued',
            pageCount: 2,
            completedPages: 0,
            failedPages: 0,
          },
          {
            chapterId: toChapterId('c-2'),
            status: 'cancelled',
            pageCount: 2,
            completedPages: 1,
            failedPages: 0,
          },
          {
            chapterId: toChapterId('c-3'),
            status: 'failed',
            pageCount: 2,
            completedPages: 0,
            failedPages: 0,
          },
          {
            chapterId: toChapterId('c-4'),
            status: 'partial',
            pageCount: 4,
            completedPages: 2,
            failedPages: 2,
          },
        ]}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onDownloadCommand={onDownloadCommand}
      />,
    );
    expect(screen.getByText('Queued')).toBeInTheDocument();
    expect(screen.getByText('Download paused')).toBeInTheDocument();
    expect(screen.getByText('Download failed')).toBeInTheDocument();
    expect(screen.getByText('Partial 2/4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Chapter 3' })).toHaveAccessibleDescription(
      'Download failed Unread',
    );
    expect(screen.getByRole('button', { name: 'Open Chapter 5' })).toHaveAccessibleDescription(
      'Unread',
    );

    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: 'Cancel download: chapter 1' }));
    expect(onDownloadCommand).toHaveBeenCalledWith(toChapterId('c-1'), 'cancel');

    await user.click(
      screen.getByRole('button', { name: 'Download of chapter 2: Download paused' }),
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Resume' }));
    expect(onDownloadCommand).toHaveBeenCalledWith(toChapterId('c-2'), 'retry');

    await user.click(
      screen.getByRole('button', { name: 'Download of chapter 3: Download failed' }),
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Retry' }));
    expect(onDownloadCommand).toHaveBeenCalledWith(toChapterId('c-3'), 'retry');
  });

  it('shows an unreadable date as it is and hides an unknown language', () => {
    render(
      <MangaChapterList
        chapters={[
          { ...chapter('c-1', 1, 0, 'not-a-date'), language: 'und' },
          { ...chapter('c-2', 2), language: 'ja' },
        ]}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
      />,
    );
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      'Chapter 2JA Unread',
      'Chapter 1not-a-date Unread',
    ]);
  });

  it('shows both filtered-empty notes when no chapters match read or unread filters', () => {
    const allRead = chapters.map((item) => ({
      chapterId: item.id,
      mangaId: MANGA_ID,
      progress: { readPercent: 100, lastPageIndex: 0, completed: true },
    }));
    const { unmount } = render(
      <MangaChapterList
        chapters={chapters}
        readStates={allRead}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Unread/ }));
    expect(screen.getByText('No unread chapters.')).toBeInTheDocument();
    unmount();

    render(
      <MangaChapterList
        chapters={chapters}
        readStates={[]}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Read/ }));
    expect(screen.getByText('No read chapters yet.')).toBeInTheDocument();
  });

  it('moves roving focus with ArrowUp, Home and Tab boundaries', async () => {
    const { container } = render(
      <MangaChapterList
        chapters={chapters}
        readStates={readStates}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onSetChapterRead={async () => {}}
        onMarkPreviousRead={async () => {}}
      />,
    );
    const rows = [...container.querySelectorAll<HTMLLIElement>('li[data-position]')];
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const second = rows[1]!;
    const firstRow = rows[0]!;

    const openSecond = within(second).getAllByRole<HTMLElement>('button')[0]!;
    openSecond.focus();
    fireEvent.keyDown(second, { key: 'ArrowUp' });
    expect(
      within(firstRow)
        .getAllByRole<HTMLElement>('button')
        .some((b) => b === document.activeElement),
    ).toBe(true);

    const firstControls = within(firstRow).getAllByRole<HTMLElement>('button');
    firstControls[0]!.focus();
    fireEvent.keyDown(firstRow, { key: 'Tab' });
    expect(document.activeElement).toBe(firstControls[0]);

    firstControls.at(-1)!.focus();
    fireEvent.keyDown(firstRow, { key: 'Tab' });
    expect(
      within(second)
        .getAllByRole<HTMLElement>('button')
        .includes(document.activeElement as HTMLElement),
    ).toBe(true);

    const secondControls = within(second).getAllByRole<HTMLElement>('button');
    secondControls[0]!.focus();
    fireEvent.keyDown(second, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(
      within(firstRow).getAllByRole<HTMLElement>('button').at(-1),
    );
    fireEvent.keyDown(second, { key: 'Home' });
    expect(document.activeElement).toBe(within(firstRow).getAllByRole<HTMLElement>('button').at(0));
  });

  it('omits the overflow menu when no actions exist and guards a no-op row click', () => {
    render(
      <MangaChapterList
        chapters={chapters}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        isPending
      />,
    );
    expect(screen.queryByRole('button', { name: 'More actions for chapter 1' })).toBeNull();
  });

  it('opens the same chapter menu from right-click, Shift+F10 and the ContextMenu key without opening the chapter', async () => {
    const user = userEvent.setup();
    const onOpenChapter = vi.fn<(chapterId: unknown) => void>();
    const onSetChapterRead = vi.fn<(chapterId: unknown, read: boolean) => void>();
    const onMarkPreviousRead = vi.fn<(chapterId: unknown) => void>();
    const onDownloadCommand = vi.fn<(chapterId: unknown, command: string) => void>();
    render(
      <MangaChapterList
        chapters={chapters}
        readStates={readStates}
        mappingId={MAPPING_ID}
        onOpenChapter={onOpenChapter}
        onSetChapterRead={onSetChapterRead}
        onMarkPreviousRead={onMarkPreviousRead}
        onDownloadCommand={onDownloadCommand}
      />,
    );
    const open = screen.getByRole('button', { name: 'Open Chapter 1' });
    const overflow = screen.getByRole('button', { name: 'More actions for chapter 1' });

    await user.click(overflow);
    const overflowMenu = await screen.findByRole('menu');
    const overflowItems = within(overflowMenu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(overflowItems).toEqual(['Mark unread']);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    expect(fireEvent.contextMenu(open)).toBe(false);
    const contextMenu = await screen.findByRole('menu');
    expect(
      within(contextMenu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(overflowItems);
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    fireEvent.click(within(contextMenu).getByRole('menuitem', { name: 'Mark unread' }));
    expect(onSetChapterRead).toHaveBeenCalledWith(toChapterId('c-1'), false);
    expect(onOpenChapter).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    open.focus();
    expect(fireEvent.keyDown(open, { key: 'F10', shiftKey: true })).toBe(false);
    const keyboardMenu = await screen.findByRole('menu');
    expect(
      within(keyboardMenu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(overflowItems);
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    expect(fireEvent.keyDown(open, { key: 'ContextMenu' })).toBe(false);
    expect(await screen.findByRole('menu')).toBeVisible();
    expect(onOpenChapter).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    // Its own button is there for a pointer, the Tab key and a screen reader.
    await user.click(overflow);
    expect(await screen.findByRole('menu')).toBeVisible();
  });

  it('opens the row menu on a touch hold, and never the chapter under the finger', () => {
    vi.useFakeTimers();
    try {
      const onOpenChapter = vi.fn<(chapterId: unknown) => void>();
      render(
        <MangaChapterList
          chapters={chapters}
          mappingId={MAPPING_ID}
          onOpenChapter={onOpenChapter}
          onSetChapterRead={() => {}}
          onDownloadCommand={() => {}}
        />,
      );
      const open = screen.getByRole('button', { name: 'Open Chapter 1' });
      const touch = { pointerType: 'touch', isPrimary: true };
      // A tap only opens the chapter.
      fireEvent.pointerDown(open, touch);
      fireEvent.pointerUp(open, touch);
      fireEvent.click(open, { detail: 1 });
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS + 10);
      });
      expect(onOpenChapter).toHaveBeenCalledOnce();
      expect(screen.queryByRole('menu')).toBeNull();

      fireEvent.pointerDown(open, touch);
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS + 10);
      });
      fireEvent.pointerUp(open, touch);
      fireEvent.click(open, { detail: 1 });
      expect(screen.getByRole('menuitem', { name: 'Mark read' })).toBeInTheDocument();
      expect(onOpenChapter).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the menu button in the open where nothing can be downloaded', () => {
    render(
      <MangaChapterList
        chapters={chapters}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onSetChapterRead={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: /^Download chapter / })).toBeNull();
    const menu = screen
      .getByRole('button', { name: 'More actions for chapter 1' })
      .closest('[data-chapter-menu]');
    expect(menu).not.toHaveClass('opacity-0');
  });

  it('leaves the browser context menu alone and opens nothing when a row has no actions', () => {
    const onOpenChapter = vi.fn<(chapterId: unknown) => void>();
    render(
      <MangaChapterList chapters={chapters} mappingId={MAPPING_ID} onOpenChapter={onOpenChapter} />,
    );
    const open = screen.getByRole('button', { name: 'Open Chapter 1' });
    expect(screen.queryByRole('button', { name: 'More actions for chapter 1' })).toBeNull();
    expect(fireEvent.contextMenu(open)).toBe(true);
    expect(fireEvent.keyDown(open, { key: 'F10', shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(open, { key: 'ContextMenu' })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onOpenChapter).not.toHaveBeenCalled();
  });

  it('keeps pending chapter actions visible and disabled when opened from the row', async () => {
    const onSetChapterRead = vi.fn<(chapterId: unknown, read: boolean) => void>();
    render(
      <MangaChapterList
        chapters={chapters}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        onSetChapterRead={onSetChapterRead}
        isPending
      />,
    );
    const open = screen.getByRole('button', { name: 'Open Chapter 1' });
    fireEvent.contextMenu(open);
    const menu = await screen.findByRole('menu');
    const markRead = within(menu).getByRole('menuitem', { name: 'Mark read' });
    expect(markRead).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(markRead);
    expect(onSetChapterRead).not.toHaveBeenCalled();
  });

  it('shows loading chapter summary while loading with no chapters and retry on load error', () => {
    const onRetryLoad = vi.fn<() => void>();
    const { unmount } = render(
      <MangaChapterList chapters={[]} mappingId={MAPPING_ID} isLoading onOpenChapter={() => {}} />,
    );
    expect(screen.getByTestId('chapter-summary')).toHaveTextContent('Loading chapters…');
    unmount();

    render(
      <MangaChapterList
        chapters={[]}
        mappingId={MAPPING_ID}
        loadError="provider failed"
        onRetryLoad={onRetryLoad}
        onOpenChapter={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalled();
  });

  it('Given a controls slot, Then the toolbar portals into it and leaves the announced summary in the chapter list', () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    try {
      render(
        <MangaChapterList
          chapters={chapters}
          mappingId={MAPPING_ID}
          onOpenChapter={() => {}}
          controlsSlot={slot}
        />,
      );
      const section = screen.getByRole('region', { name: 'Chapters' });
      expect(within(section).getByTestId('chapter-summary')).toBeInTheDocument();
      expect(within(section).queryByRole('radiogroup', { name: 'Filter chapters' })).toBeNull();
      expect(within(slot).getByRole('radiogroup', { name: 'Filter chapters' })).toBeInTheDocument();
      expect(within(slot).getByRole('button', { name: /^Sort chapters/ })).toBeInTheDocument();
    } finally {
      slot.remove();
    }
  });

  it('Given a null controls slot, Then the toolbar waits for the slot to mount', () => {
    render(
      <MangaChapterList
        chapters={chapters}
        mappingId={MAPPING_ID}
        onOpenChapter={() => {}}
        controlsSlot={null}
      />,
    );
    expect(screen.getByTestId('chapter-summary')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Filter chapters' })).toBeNull();
  });

  it('guards chapter rows against accidental opens during touch drags and scrolls while keeping tap, mouse, and keyboard instant', async () => {
    resetTouchScrollActivity();
    const onOpenChapter = vi.fn<(chapterId: unknown) => void>();
    const { container } = render(
      <div data-scroller>
        <MangaChapterList
          chapters={chapters}
          mappingId={MAPPING_ID}
          onOpenChapter={onOpenChapter}
        />
      </div>,
    );
    const scroller = container.querySelector('[data-scroller]')!;
    const open = screen.getByRole('button', { name: 'Open Chapter 1' });

    // Vertical touch drag beyond slop cancels opening, even when no row menu exists.
    fireEvent.pointerDown(open, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 120,
      clientY: 200,
    });
    fireEvent.pointerMove(open, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 120,
      clientY: 200 + TOUCH_TAP_SLOP_PX + 4,
    });
    fireEvent.pointerUp(open, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 120,
      clientY: 200 + TOUCH_TAP_SLOP_PX + 4,
    });
    fireEvent.click(open, { detail: 1 });
    expect(onOpenChapter).not.toHaveBeenCalled();

    // Scroll event during touch cancels opening.
    fireEvent.pointerDown(open, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 2,
      clientX: 120,
      clientY: 200,
    });
    scroller.dispatchEvent(new Event('scroll'));
    fireEvent.pointerUp(open, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 2,
      clientX: 120,
      clientY: 200,
    });
    fireEvent.click(open, { detail: 1 });
    expect(onOpenChapter).not.toHaveBeenCalled();

    // Stationary touch tap opens immediately once not scrolling.
    resetTouchScrollActivity();
    fireEvent.pointerDown(open, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 3,
      clientX: 120,
      clientY: 200,
    });
    fireEvent.pointerUp(open, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 3,
      clientX: 122,
      clientY: 202,
    });
    fireEvent.click(open, { detail: 1 });
    expect(onOpenChapter).toHaveBeenCalledTimes(1);

    // Mouse click and keyboard Enter/Space remain unaffected.
    const user = userEvent.setup({ delay: null });
    await user.click(open);
    expect(onOpenChapter).toHaveBeenCalledTimes(2);
    open.focus();
    await user.keyboard('{Enter}');
    expect(onOpenChapter).toHaveBeenCalledTimes(3);
    await user.keyboard(' ');
    expect(onOpenChapter).toHaveBeenCalledTimes(4);
    resetTouchScrollActivity();
  });
});
