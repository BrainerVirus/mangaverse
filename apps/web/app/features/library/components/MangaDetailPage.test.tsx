/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  configureByteFetchScheduler,
  CoverCacheProvider,
  resetByteFetchScheduler,
} from '@app/cache';
import type { MergePreview, UnmergeMappingPreview } from '@/data/testing';
import { createImageCacheFixture } from '@/__tests__/fixtures/image-cache.js';
import {
  ok,
  toCategoryId,
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
  type CategoryId,
  type Chapter,
  type ChapterId,
  type LibraryStatus,
  type MangaProviderMapping,
} from '@app/shared';
import type * as MotionModule from '@app/design-system/motion';

vi.mock('@app/design-system/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof MotionModule>();
  return { ...actual, fadeIn: vi.fn<(...args: unknown[]) => unknown>() };
});

vi.mock('@gsap/react', () => ({
  useGSAP: (callback: () => void) => {
    callback();
  },
}));

if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
  HTMLElement.prototype.scrollIntoView = vi.fn<(...args: unknown[]) => void>();
}

import { MangaDetailPage } from './MangaDetailPage.js';
import type { MangaDetailData } from '../types.js';

const MANGA_ID = toMangaId('dev-md-dc332d04-d3b0-413c-a767-70f5e451b031');

const SEEDED_DESCRIPTION =
  'A battle junkie world.\n___\n**Character Designer:** [Kurogin (DIGS)](https://mangadex.org/author/1)\n\n**Additional Links:**  \n- [Official Raw Web Novel](https://ncode.syosetu.com/n1222ci/)\n- [Official English Light Novel](https://j-novel.club/series/black-summoner)';

function makeDetail(overrides: Partial<MangaDetailData> = {}): MangaDetailData {
  return {
    manga: {
      id: MANGA_ID,
      canonicalTitle: 'Kuro no Shoukanshi',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      providerMappings: [],
      defaultProviderMappingId: toProviderMappingId('map-1'),
      merged: false,
      description: SEEDED_DESCRIPTION,
    },
    chapters: [],
    libraryEntry: undefined,
    ...overrides,
  };
}

const inLibrary: MangaDetailData['libraryEntry'] = {
  id: toLibraryEntryId('entry-1'),
  mangaId: MANGA_ID,
  favorite: false,
  categoryIds: [],
  status: 'planned',
  unreadCount: 0,
};

function mapping(id: string, providerId: string, remoteId: string): MangaProviderMapping {
  return {
    id: toProviderMappingId(id),
    providerId: toProviderId(providerId),
    providerMangaId: toProviderMangaId(remoteId),
  };
}

function chapter(id: string, index: number, mappingId: string): Chapter {
  return {
    id: toChapterId(id),
    mangaId: MANGA_ID,
    providerMappingId: toProviderMappingId(mappingId),
    title: `Chapter ${index}`,
    index,
    pages: [],
  };
}

const MAP_A = 'map-a';
const MAP_B = 'map-b';

/** Opens the hero overflow menu (the one ActionMenu beside Continue). */
function openDetailMenu(): void {
  fireEvent.click(screen.getByRole('button', { name: 'More actions for Kuro no Shoukanshi' }));
}

describe('MangaDetailPage', () => {
  it('Given the skeleton, When the title arrives, Then it fades in where the skeleton was instead of popping', () => {
    const props = {
      mangaId: MANGA_ID,
      isError: false,
      providerLabels: {},
      onOpenChapter: () => {},
    };
    const { container, rerender } = render(
      <MangaDetailPage {...props} data={undefined} isLoading />,
    );
    const frame = container.querySelector<HTMLElement>('[data-page-container]')!;
    expect(frame.style.opacity).toBe('');

    rerender(<MangaDetailPage {...props} data={makeDetail()} isLoading={false} />);
    // The same frame, now holding the title, starts half-drawn and is never hidden.
    expect(container.querySelector('[data-page-container]')).toBe(frame);
    expect(screen.getByRole('heading', { name: 'Kuro no Shoukanshi' })).toBeInTheDocument();
    expect(Number(frame.style.opacity)).toBeGreaterThanOrEqual(0.5);
    expect(Number(frame.style.opacity)).toBeLessThan(1);
    expect(frame.style.visibility).not.toBe('hidden');
  });

  it('Given a hero, Then the heading leads the DOM and reading order, before the cover and actions', () => {
    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ chapters: [chapter('c-1', 1, 'map-1')] })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );
    const heading = screen.getByRole('heading', { level: 1, name: 'Kuro no Shoukanshi' });
    const header = container.querySelector<HTMLElement>('[data-detail-header]')!;
    // The title stands over the art, so the DOM can lead with it at every width.
    expect(header.firstElementChild).toContainElement(heading);
    for (const later of [
      container.querySelector('[data-detail-cover]'),
      container.querySelector('[data-detail-actions]'),
    ]) {
      expect(later).not.toBeNull();
      expect(heading.compareDocumentPosition(later!) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
  });

  it('Given a source whose name has not resolved yet, Then its line keeps its height so the title does not drop later', () => {
    const base = makeDetail();
    const data = makeDetail({
      manga: {
        ...base.manga,
        status: 'unknown',
        providerMappings: [mapping('map-1', 'mangadex', 'remote-1')],
      },
      chapters: [chapter('c-1', 1, 'map-1')],
    });
    const props = { mangaId: MANGA_ID, data, isLoading: false, isError: false } as const;
    const { container, rerender } = render(
      <MangaDetailPage {...props} providerLabels={{}} onOpenChapter={() => {}} />,
    );

    const reserved = container.querySelector<HTMLElement>('[data-detail-byline]');
    expect(reserved).not.toBeNull();
    expect(reserved?.textContent).toBe('');
    expect(reserved?.className).toContain('min-h-lh');

    rerender(
      <MangaDetailPage
        {...props}
        providerLabels={{ mangadex: 'MangaDex' }}
        onOpenChapter={() => {}}
      />,
    );
    // The same line, now filled in: nothing was inserted above the title.
    expect(container.querySelector('[data-detail-byline]')).toBe(reserved);
    expect(reserved?.textContent).toBe('MangaDex');
  });

  it('Given a provider id and no status, Then the source name shows and no raw token does', () => {
    const base = makeDetail();
    const data = makeDetail({
      manga: {
        ...base.manga,
        status: 'unknown',
        contentRating: 'unknown',
        providerMappings: [mapping('map-1', 'mangadex', 'remote-1')],
      },
      chapters: [chapter('c-1', 1, 'map-1')],
    });

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={data}
        isLoading={false}
        isError={false}
        providerLabels={{ mangadex: 'MangaDex' }}
        onOpenChapter={() => {}}
      />,
    );

    // The hero carries the source as a plain line; the About tab carries the fact row.
    expect(screen.getByText('MangaDex')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const facts = screen.getByText('Shop').closest('dl');
    expect(facts).not.toBeNull();
    expect(within(facts as HTMLElement).getByText('MangaDex')).toBeInTheDocument();
    expect(screen.queryByText('unknown')).toBeNull();
    expect(screen.queryByText('mangadex')).toBeNull();
  });

  it('Given no registered provider name, Then the source row is omitted instead of a raw id', () => {
    const base = makeDetail();
    const data = makeDetail({
      manga: {
        ...base.manga,
        providerMappings: [mapping('map-1', 'mangadex', 'remote-1')],
      },
      chapters: [chapter('c-1', 1, 'map-1')],
    });

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={data}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );

    expect(screen.queryByText('Shop')).toBeNull();
    expect(screen.queryByText('mangadex')).toBeNull();
  });

  it('Given an unknown id, Then it names the missing title instead of showing a search empty state', () => {
    const onBack = vi.fn<() => void>();

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={null}
        isLoading={false}
        isError={false}
        onBack={onBack}
        onOpenChapter={() => {}}
      />,
    );

    expect(screen.getByText('Manga not found')).toBeInTheDocument();
    expect(screen.queryByText('No results found')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('Given nothing saved locally and a failed source load, Then a calm status surface shows instead of a red alert box or not found', () => {
    const onRetrySource = vi.fn<() => void>();
    const onBack = vi.fn<() => void>();

    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={null}
        isLoading={false}
        isError={false}
        sourceError="The source isn't responding. Try again in a moment."
        onRetrySource={onRetrySource}
        onBack={onBack}
        onOpenChapter={() => {}}
      />,
    );

    expect(container.querySelector('[data-slot="status-page"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="theme-pet"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Could not load this title')).toBeInTheDocument();
    expect(screen.getByText("The source isn't responding. Try again in a moment.")).toBeVisible();
    expect(screen.queryByText('Manga not found')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetrySource).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('Given the local read failed, Then the calm status surface offers retry and a way back', () => {
    const onRetry = vi.fn<() => void>();
    const onBack = vi.fn<() => void>();

    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={undefined}
        isLoading={false}
        isError
        onRetry={onRetry}
        onBack={onBack}
        onOpenChapter={() => {}}
      />,
    );

    expect(container.querySelector('[data-slot="status-page"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="theme-pet"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Could not load manga')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('Given the seeded Markdown description, Then the page shows readable prose only', () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const description = screen.getAllByText(/Character Designer/)[0]!;
    expect(description.textContent).not.toContain('**');
    expect(description.textContent).not.toContain('___');
    expect(description.textContent).not.toContain('](');
    expect(description.textContent).toContain('Character Designer: Kurogin (DIGS)');
    expect(description.textContent).toContain('• Official English Light Novel');
  });

  it('Given a library entry, When Remove is cancelled, Then the title stays in the library', () => {
    const onRemove = vi.fn<() => void>();

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: inLibrary })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onRemoveFromLibrary={onRemove}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    fireEvent.click(
      screen.getByRole('button', { name: `More actions for ${'Kuro no Shoukanshi'}` }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from library' }));
    expect(screen.getByText('Remove “Kuro no Shoukanshi” from your library?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Keep in library' }));

    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: `More actions for ${'Kuro no Shoukanshi'}` }),
    );
    expect(screen.getByRole('menuitem', { name: 'Remove from library' })).toBeInTheDocument();
  });

  it('Given a library entry, When removal is confirmed, Then the removal callback runs', () => {
    const onRemove = vi.fn<() => void>();

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: inLibrary })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onRemoveFromLibrary={onRemove}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    fireEvent.click(
      screen.getByRole('button', { name: `More actions for ${'Kuro no Shoukanshi'}` }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from library' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove title' }));

    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('Given a read title, Then unread, last read and last updated facts render from stored rows', () => {
    const chapters: Chapter[] = [
      {
        id: toChapterId('ch-1'),
        mangaId: MANGA_ID,
        title: 'Chapter 1',
        index: 1,
        pages: [],
        createdAt: '2026-03-04T10:00:00.000Z',
      },
      {
        id: toChapterId('ch-2'),
        mangaId: MANGA_ID,
        title: 'Chapter 2',
        index: 2,
        pages: [],
        createdAt: '2026-03-05T10:00:00.000Z',
      },
    ];

    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          chapters,
          readStates: [
            {
              chapterId: toChapterId('ch-1'),
              mangaId: MANGA_ID,
              progress: { readPercent: 100, lastPageIndex: 0, completed: true },
            },
          ],
          libraryEntry: {
            ...inLibrary,
            status: 'reading',
            unreadCount: 1,
            lastReadChapterId: toChapterId('ch-1'),
          },
        })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(screen.getByText('Unread', { selector: 'dt' })).toBeInTheDocument();
    expect(screen.getByText('1 chapter')).toBeInTheDocument();
    expect(screen.getByText('Last read')).toBeInTheDocument();
    expect(screen.getByText('Last updated')).toBeInTheDocument();
    // The updated stamp is the newest chapter's createdAt, never its sync time.
    expect(container.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-03-05T10:00:00.000Z',
    );
  });

  it('Given a library title, When a status is picked, Then the change is reported', async () => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn<(status: LibraryStatus) => void>();

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: { ...inLibrary, status: 'planned' } })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onStatusChange={onStatusChange}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const trigger = screen.getByLabelText('Reading status');
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await user.click(screen.getByRole('option', { name: 'Completed' }));

    expect(onStatusChange).toHaveBeenCalledWith('completed');
  });

  it('Given a library title on About, Then the status picker is a positioned wrapper inside the page scroller', () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: { ...inLibrary, status: 'planned' } })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onStatusChange={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    // The Select's hidden textarea anchors to its nearest positioned ancestor. Without one here
    // it anchors to the shell and extends document scroll once the picker sits below the fold.
    expect(screen.getByText('Reading status').parentElement).toHaveClass('relative');
  });

  it('Given a failing category write, Then the editor stays open and shows user-safe copy', async () => {
    const onCategoriesChange = vi.fn<(categoryIds: readonly CategoryId[]) => Promise<void>>(
      async () => {
        throw new Error('INTERNAL_SECRET at handle.run');
      },
    );

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          libraryEntry: inLibrary,
          categories: [{ id: toCategoryId('fantasy'), name: 'Fantasy' }],
        })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onCategoriesChange={onCategoriesChange}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const categoryButtons = screen.getAllByRole('button', { name: 'Fantasy' });
    fireEvent.click(categoryButtons[0]!);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update categories.');
    expect(screen.queryByText(/INTERNAL_SECRET/)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Fantasy' })[0]).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('Given two providers, When the active mapping changes, Then the chapter list follows it', () => {
    const onSelectProvider = vi.fn<(mappingId: unknown) => void>();
    const entry = {
      ...inLibrary,
      favorite: true,
      categoryIds: [toCategoryId('fantasy')],
      activeProviderMappingId: toProviderMappingId(MAP_A),
      lastReadChapterId: toChapterId('a-1'),
    };
    const detail = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [
          mapping(MAP_A, 'prov-a', 'remote-a'),
          mapping(MAP_B, 'prov-b', 'remote-b'),
        ],
        defaultProviderMappingId: toProviderMappingId(MAP_A),
      },
      chapters: [chapter('a-1', 1, MAP_A), chapter('b-1', 1, MAP_B)],
      libraryEntry: entry,
      categories: [{ id: toCategoryId('fantasy'), name: 'Fantasy' }],
    });

    const view = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail}
        isLoading={false}
        isError={false}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onOpenChapter={() => {}}
        onSelectProvider={onSelectProvider}
        onUnheart={() => {}}
        onCategoriesChange={async () => {}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Chapters' }));
    // The chapter pane remains the default destination.
    const chaptersRegion = screen.getByRole('region', { name: 'Chapters' });
    expect(within(chaptersRegion).getAllByText('Chapter 1')).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: 'Shops' }));
    fireEvent.click(screen.getByRole('button', { name: 'View chapters' }));
    expect(onSelectProvider).toHaveBeenCalledWith(toProviderMappingId(MAP_B));

    view.rerender(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={{
          ...detail,
          libraryEntry: { ...entry, activeProviderMappingId: toProviderMappingId(MAP_B) },
        }}
        isLoading={false}
        isError={false}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onOpenChapter={() => {}}
        onSelectProvider={onSelectProvider}
        onUnheart={() => {}}
        onCategoriesChange={async () => {}}
      />,
    );

    expect(screen.getByRole('button', { name: 'In library' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(screen.getByRole('button', { name: 'Fantasy' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Chapters' }));
    // The chapter row belongs to provider B now; the title is the same fixture text.
    const chapterButtons = screen.getAllByRole('button', { name: /Chapter 1/ });
    expect(chapterButtons).toHaveLength(1);
  });

  it('Given a viewed mapping, When a newer snapshot changes the active mapping, Then the persisted mapping wins', () => {
    const entry = {
      ...inLibrary,
      activeProviderMappingId: toProviderMappingId(MAP_A),
    };
    const detail = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [
          mapping(MAP_A, 'prov-a', 'remote-a'),
          mapping(MAP_B, 'prov-b', 'remote-b'),
        ],
        defaultProviderMappingId: toProviderMappingId(MAP_A),
      },
      chapters: [
        { ...chapter('a-1', 1, MAP_A), title: 'Alpha chapter' },
        { ...chapter('b-1', 1, MAP_B), title: 'Beta chapter' },
      ],
      libraryEntry: entry,
    });

    const view = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail}
        isLoading={false}
        isError={false}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onOpenChapter={() => {}}
        onSelectProvider={async () => {}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Shops' }));
    fireEvent.click(screen.getByRole('button', { name: 'View chapters' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Chapters' }));
    expect(screen.getByText('Beta chapter')).toBeInTheDocument();

    view.rerender(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={{ ...detail, libraryEntry: { ...entry } }}
        isLoading={false}
        isError={false}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onOpenChapter={() => {}}
        onSelectProvider={async () => {}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Chapters' }));
    expect(screen.getByText('Alpha chapter')).toBeInTheDocument();
    expect(screen.queryByText('Beta chapter')).toBeNull();
  });

  it('Given a restored active mapping without chapters, Then continue reading opens the stored last-read chapter', () => {
    const onOpenChapter = vi.fn<(chapterId: unknown) => void>();
    const detail = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [
          mapping(MAP_A, 'prov-a', 'remote-a'),
          mapping(MAP_B, 'prov-b', 'remote-b'),
        ],
        defaultProviderMappingId: toProviderMappingId(MAP_A),
      },
      // Only the previous mapping has local chapters; the restored active
      // mapping has not been hydrated yet.
      chapters: [chapter('a-1', 1, MAP_A)],
      libraryEntry: {
        ...inLibrary,
        activeProviderMappingId: toProviderMappingId(MAP_B),
        lastReadChapterId: toChapterId('a-1'),
      },
    });

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail}
        isLoading={false}
        isError={false}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onOpenChapter={onOpenChapter}
        onSelectProvider={async () => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Continue Ch. 1' }));
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('a-1'));
  });

  it('shows tracking links only when the title carries them', () => {
    const withTracking = makeDetail({
      manga: {
        ...makeDetail().manga,
        trackingLinks: [
          {
            service: 'AniList',
            externalId: 'anilist-1',
            externalUrl: 'https://anilist.co/manga/1',
            lastSyncedAt: '2026-01-01T00:00:00Z',
          },
          {
            service: 'Imported',
            externalId: 'imported-1',
            externalUrl: 'javascript:alert(1)',
          },
        ],
      },
    });

    const view = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={withTracking}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );
    // Tracking lives with the other facts on the About tab.
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(screen.getByText('AniList')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /anilist-1/ })).toHaveAttribute(
      'href',
      'https://anilist.co/manga/1',
    );
    // The sync stamp is a formatted date, keeping the machine value on `<time>`.
    const synced = document.querySelector('time[datetime="2026-01-01T00:00:00Z"]');
    expect(synced?.textContent).not.toBe('2026-01-01T00:00:00Z');
    expect(synced?.parentElement?.textContent).toMatch(/^synced /);
    // An imported non-http URL renders as text, never as a link.
    expect(screen.getByText('imported-1').tagName).toBe('SPAN');
    expect(screen.queryByRole('link', { name: /imported-1/ })).toBeNull();

    view.rerender(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );
    expect(screen.queryByText('AniList')).toBeNull();
  });

  it('renders recommendation states without hiding the rest of the page', () => {
    const related = {
      id: toMangaId('related-1'),
      canonicalTitle: 'Related Title',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing' as const,
      contentRating: 'safe' as const,
      providerMappings: [mapping('related-map', 'prov-a', 'remote-related')],
      defaultProviderMappingId: toProviderMappingId('related-map'),
      merged: false,
    };
    const onRetry = vi.fn<() => void>();
    const onOpenRelatedManga = vi.fn<(mangaId: unknown) => void>();

    const view = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: inLibrary })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        recommendations={{ items: [related], isLoading: false }}
        onOpenRelatedManga={onOpenRelatedManga}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Related' }));
    expect(screen.getByRole('region', { name: 'Recommendations' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Related Title/ }));
    expect(onOpenRelatedManga).toHaveBeenCalledWith(toMangaId('related-1'));

    view.rerender(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: inLibrary })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        recommendations={{ error: 'Provider is down.', onRetry }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Related' }));
    expect(screen.getByText('Provider is down.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('exposes migration, provider settings and per-title reader settings shortcuts', () => {
    const onOpenMigration = vi.fn<(providerId: string) => void>();
    const onOpenProviderSettings = vi.fn<(providerId: string) => void>();
    const onOpenReaderSettings = vi.fn<() => void>();

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          libraryEntry: inLibrary,
          manga: {
            ...makeDetail().manga,
            providerMappings: [mapping(MAP_A, 'prov-a', 'remote-a')],
            defaultProviderMappingId: toProviderMappingId(MAP_A),
          },
        })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onOpenMigration={onOpenMigration}
        onOpenProviderSettings={onOpenProviderSettings}
        onOpenReaderSettings={onOpenReaderSettings}
      />,
    );

    openDetailMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Migrate' }));
    openDetailMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Shop settings' }));
    openDetailMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reader settings' }));

    expect(onOpenMigration).toHaveBeenCalledWith('prov-a');
    expect(onOpenProviderSettings).toHaveBeenCalledWith('prov-a');
    expect(onOpenReaderSettings).toHaveBeenCalledTimes(1);
  });

  it('Given a title without a provider mapping, Then Migrate is disabled and explained', () => {
    const onOpenMigration = vi.fn<(providerId: string) => void>();

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onOpenMigration={onOpenMigration}
      />,
    );

    openDetailMenu();
    const migrate = screen.getByRole('menuitem', { name: 'Migrate' });
    expect(migrate).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('This title has no shop linked to migrate from.')).toBeInTheDocument();
    fireEvent.click(migrate);
    expect(onOpenMigration).not.toHaveBeenCalled();
  });

  it('opens the custom cover dialog from the title actions', () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onSetCoverImageUrl={async () => {}}
      />,
    );

    openDetailMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Custom cover' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Cover image URL')).toHaveValue('');
  });

  it('Given a library entry, When a reading status is chosen from the overflow menu, Then the status change runs', () => {
    const onStatusChange = vi.fn<(status: LibraryStatus) => void>();
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: inLibrary })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onStatusChange={onStatusChange}
      />,
    );

    openDetailMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Completed' }));

    expect(onStatusChange).toHaveBeenCalledWith('completed');
  });

  it('marks the hero cover for the morph and mounts the sticky CTA lazily while the hero action is in view', () => {
    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          libraryEntry: inLibrary,
          manga: {
            ...makeDetail().manga,
            coverImageUrl: 'https://example.com/cover.jpg',
          },
          chapters: [chapter('c-1', 1, 'map-1')],
        })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );

    // Same flip id the MangaCard stamps on its cover (m7 hand-off).
    expect(
      container.querySelector('[data-flip-id="dev-md-dc332d04-d3b0-413c-a767-70f5e451b031"]'),
    ).not.toBeNull();
    // The sticky continuation mounts lazily on first show, so at the hero it is absent
    // entirely (no duplicate action, nothing in the tab order).
    expect(screen.queryByRole('region', { name: 'Continue reading' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start reading' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start reading · Ch. 1' })).toBeNull();
  });

  it('Given a loaded hero, Then it sits on the canvas with a page-level Back and no summary plate', () => {
    const onBack = vi.fn<() => void>();
    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          manga: {
            ...makeDetail().manga,
            alternativeTitles: [{ value: 'Alt One' }, { value: 'Alt Two' }],
          },
          chapters: [chapter('c-1', 1, 'map-1')],
        })}
        isLoading={false}
        isError={false}
        onBack={onBack}
        onOpenChapter={() => {}}
      />,
    );
    expect(container.querySelector('[data-detail-summary-plate]')).toBeNull();
    const summary = container.querySelector<HTMLElement>('[data-detail-summary]');
    expect(summary).not.toBeNull();
    expect(summary?.className).not.toMatch(/\bbg-(background|card|muted)\b/);
    const back = screen.getByRole('button', { name: 'Back' });
    expect(summary).not.toContainElement(back);
    expect(summary).not.toHaveAttribute('data-detail-summary-plate');
    // The art has no room for the alternative titles: they are in the About tab.
    expect(summary).not.toHaveTextContent('Alt One');
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(screen.getByText('Alt One · Alt Two')).toBeInTheDocument();
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalled();
  });

  it('Given a title without a cover, Then the theme texture stands in for the art', () => {
    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );
    const cover = container.querySelector('[data-detail-cover]');
    expect(cover?.querySelector('.texture-cover')).not.toBeNull();
    expect(cover?.querySelector('img')).toBeNull();
  });

  it('Given a detail hero cover refused by the image format gate, Then it renders the calm cover initial and never a destructive alert box', async () => {
    resetByteFetchScheduler();
    configureByteFetchScheduler({ minSpacingMs: 0 });
    const { db, adapter, fetchBytes } = await createImageCacheFixture();
    fetchBytes.mockResolvedValue(
      ok({
        data: new Uint8Array([0xff, 0x0a, 0x00, 0x01]).buffer,
        mimeType: 'image/jpeg',
      }),
    );

    const detail = makeDetail({
      manga: {
        ...makeDetail().manga,
        canonicalTitle: 'Kuro no Shoukanshi',
        coverImageUrl: 'https://uploads.mangadex.org/covers/jxl-as-jpg.jpg',
        providerMappings: [
          {
            id: toProviderMappingId('map-1'),
            providerId: toProviderId('mangadex'),
            providerMangaId: toProviderMangaId('remote-1'),
          },
        ],
      },
    });

    const { container } = render(
      <CoverCacheProvider db={db} adapter={adapter}>
        <MangaDetailPage
          mangaId={MANGA_ID}
          data={detail}
          isLoading={false}
          isError={false}
          onOpenChapter={() => {}}
        />
      </CoverCacheProvider>,
    );

    await waitFor(() => {
      const cover = container.querySelector('[data-detail-cover]');
      expect(cover?.querySelector('[data-cover-initial]')?.textContent).toBe('K');
    });
    const cover = container.querySelector('[data-detail-cover]');
    expect(cover?.querySelector('[data-cover-failure]')).toBeNull();
    expect(cover?.querySelector('[role="alert"]')).toBeNull();
    resetByteFetchScheduler();
  });

  it('Given a title page, Then the solid bar repeats the title for sight only and icon actions keep their names', () => {
    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ chapters: [chapter('c-1', 1, 'map-1')] })}
        isLoading={false}
        isError={false}
        onBack={() => {}}
        onAddToLibrary={() => {}}
        onOpenChapter={() => {}}
      />,
    );
    const barTitle = container.querySelector('[data-detail-bar-title]');
    expect(barTitle).toHaveTextContent('Kuro no Shoukanshi');
    expect(barTitle).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add to library' })).toBeInTheDocument();
    // A title that fits is plain text, with nothing to unfold.
    expect(container.querySelector('[data-detail-title-toggle]')).toBeNull();
  });

  it('Given what a shop says, Then the first line answers who, whether it is finished and how often, and numbers follow', () => {
    const page = (manga: Partial<MangaDetailData['manga']>, chapters: Chapter[] = []) => (
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          manga: { ...makeDetail().manga, status: 'unknown', authors: [], ...manga },
          chapters,
        })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />
    );
    const { container, rerender } = render(page({}));
    const line = () => container.querySelector('[data-detail-summary] > p')!;
    expect(line().querySelector('[data-title-status]')).toBeNull();
    expect(container.querySelector('[data-detail-numbers]')).toBeNull();

    const weekly = [2, 9, 16, 23].map((daysAgo, index) => ({
      ...chapter(`c-${index}`, 50 - index, 'map-1'),
      title: `Chapter ${50 - index}`,
      publishedAt: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString(),
    }));
    const known = { authors: [{ name: 'Aki Mori' }], releaseYear: 2019, communityScore: 8.71 };
    rerender(page({ ...known, status: 'ongoing' }, weekly));
    expect(line()).toHaveTextContent('Aki MoriOngoingnew every 7 days');
    expect(container.querySelector('[data-detail-numbers]')).toHaveTextContent(
      'Started2019Score8.7',
    );
    // A finished title has no next chapter to wait for.
    rerender(page({ ...known, status: 'completed' }, weekly));
    expect(line()).toHaveTextContent('Aki MoriCompleted');
    expect(line()).not.toHaveTextContent('new every');
  });

  it('Given a finished title, Then About says its audience and that the last chapter is here, and a genre opens', () => {
    const onOpenTag = vi.fn<(tag: { label: string }) => void>();
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          manga: {
            ...makeDetail().manga,
            status: 'completed',
            demographic: 'seinen',
            finalChapter: '12',
            tags: [{ label: 'Horror' }, { label: 'Ghosts' }],
          },
          chapters: [{ ...chapter('c-12', 12, 'map-1'), title: 'Chapter 12' }],
        })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onOpenTag={onOpenTag}
        canOpenTag={(tag) => tag.label === 'Horror'}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(screen.getByText('Seinen')).toBeVisible();
    expect(screen.getByText('12, and it is here')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Ghosts/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More Horror' }));
    expect(onOpenTag).toHaveBeenCalledWith({ label: 'Horror' });
  });

  it('Given a saved title, Then Share and the menu are on the bar and the filled heart takes a saved title out', () => {
    const onUnheart = vi.fn<() => void>();
    const share = vi.fn<(data: ShareData) => Promise<void>>(async () => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }));
    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          manga: {
            ...makeDetail().manga,
            providerMappings: [
              {
                ...mapping('map-1', 'mangadex', 'r-1'),
                providerUrl: 'https://mangadex.org/title/r-1',
              },
            ],
          },
          chapters: [chapter('c-1', 1, 'map-1')],
          libraryEntry: inLibrary,
        })}
        isLoading={false}
        isError={false}
        onToggleFavorite={() => {}}
        onUnheart={onUnheart}
        onOpenReaderSettings={() => {}}
        onOpenChapter={() => {}}
      />,
    );
    const bar = within(container.querySelector<HTMLElement>('[data-detail-top-bar]')!);
    expect(bar.getByRole('button', { name: 'More actions for Kuro no Shoukanshi' })).toBeVisible();
    fireEvent.click(bar.getByRole('button', { name: 'Share Kuro no Shoukanshi' }));
    expect(share).toHaveBeenCalledExactlyOnceWith({
      title: 'Kuro no Shoukanshi',
      url: 'https://mangadex.org/title/r-1',
    });
    const actions = container.querySelector<HTMLElement>('[data-detail-actions]')!;
    expect(within(actions).getAllByRole('button')).toHaveLength(2);
    const heart = within(actions).getByRole('button', { name: 'In library' });
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(heart);
    expect(onUnheart).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('Given a cut title, When it is pressed, Then it unfolds and folds again', () => {
    const scrollHeight = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.tagName === 'H1' && this.className.includes('line-clamp-3') ? 200 : 0;
      });
    try {
      render(
        <MangaDetailPage
          mangaId={MANGA_ID}
          data={makeDetail()}
          isLoading={false}
          isError={false}
          onOpenChapter={() => {}}
        />,
      );
      const toggle = screen.getByRole('button', { name: 'Full title: Kuro no Shoukanshi' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('heading', { level: 1 }).className).not.toContain('line-clamp-3');
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it('Given chapters that are still loading, Then the reading action keeps its place', () => {
    const props = {
      mangaId: MANGA_ID,
      data: makeDetail(),
      isLoading: false,
      isError: false,
      onAddToLibrary: () => {},
      onOpenChapter: () => {},
    } as const;
    const { container, rerender } = render(<MangaDetailPage {...props} isChaptersLoading />);
    const actions = container.querySelector('[data-detail-actions]')!;
    expect(actions.firstElementChild?.className).toContain('tablet:w-44');
    // With no chapter coming, the library action takes the row and shows its label.
    rerender(<MangaDetailPage {...props} />);
    expect(screen.getByText('Add to library').className).not.toContain('sr-only');
  });

  it('Given the section tabs, Then they are trackless line tabs with a stuck-only solid surface', () => {
    const { container } = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ chapters: [chapter('c-1', 1, 'map-1')] })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
      />,
    );
    const tablist = screen.getByRole('tablist', { name: 'Manga details' });
    expect(tablist.className).toContain('border-b');
    expect(tablist.className).toContain('bg-transparent');
    const bar = container.querySelector('[data-detail-tabs-bar]');
    expect(bar).not.toHaveAttribute('data-stuck');
    expect(container.querySelector('[data-detail-tabs-sentinel]')).not.toBeNull();
    const surface = container.querySelector('[data-detail-stuck-surface]');
    expect(surface?.className).toContain('opacity-0');
    expect(surface?.className).toContain('motion-reduce:transition-none');
    expect(surface?.className).toContain('bg-background');
  });

  it('Given chapters, Then the toolbar has no repeated heading, one non-wrapping tool row and the filter outside it', () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          chapters: [chapter('c-1', 1, 'map-1')],
          manga: {
            ...makeDetail().manga,
            providerMappings: [mapping('map-1', 'mangadex', 'remote-1')],
          },
        })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onDownloadCommand={() => {}}
      />,
    );
    expect(screen.queryByRole('heading', { level: 2, name: 'Chapters' })).toBeNull();
    const tools = document.querySelector<HTMLElement>(
      '[data-chapter-controls] [data-chapter-tools]',
    );
    expect(tools?.className).toContain('flex-nowrap');
    const filter = screen.getByRole('radiogroup', { name: 'Filter chapters' });
    expect(within(filter).getAllByRole('radio')).toHaveLength(3);
    expect(tools).not.toContainElement(filter);
    for (const name of [/^Sort chapters/, 'Download chapters']) {
      expect(tools).toContainElement(screen.getByRole('button', { name }));
    }
  });
});

const DUPLICATE_ID = toMangaId('dev-md-duplicate');
const DUPLICATE_MAPPING = toProviderMappingId('map-duplicate');

const duplicateCandidate = {
  mangaId: DUPLICATE_ID,
  canonicalTitle: 'Kuro no Shoukanshi',
  providerIds: ['prov-b'],
  score: 0.9,
  confidence: 'high' as const,
  matchedTitle: 'Kuro no Shoukanshi',
};

function mergePreview(): MergePreview {
  const targetEntry = {
    id: 'entry-1',
    status: 'reading' as const,
    favorite: false,
    categoryIds: ['cat-a'],
    unreadCount: 2,
    progressPercent: 40,
    lastReadChapterId: toChapterId('chapter-1'),
  };
  return {
    target: {
      mangaId: MANGA_ID,
      canonicalTitle: 'Kuro no Shoukanshi',
      merged: false,
      providerIds: ['prov-a'],
      mappingCount: 1,
      chapterCount: 2,
      readChapterCount: 1,
      trackingLinkCount: 0,
      hasUserOverrides: false,
      defaultProviderMappingId: toProviderMappingId(MAP_A),
      libraryEntry: targetEntry,
    },
    source: {
      mangaId: DUPLICATE_ID,
      canonicalTitle: 'Kuro no Shoukanshi',
      merged: false,
      providerIds: ['prov-b'],
      mappingCount: 1,
      chapterCount: 1,
      readChapterCount: 0,
      trackingLinkCount: 0,
      hasUserOverrides: false,
      defaultProviderMappingId: DUPLICATE_MAPPING,
    },
    mappings: [
      {
        id: toProviderMappingId(MAP_A),
        providerId: 'prov-a',
        providerMangaId: 'remote-a',
        side: 'target',
        action: 'keep',
        isTargetDefault: true,
        isSourceDefault: false,
        isTargetPreferred: false,
        isSourcePreferred: false,
      },
      {
        id: DUPLICATE_MAPPING,
        providerId: 'prov-b',
        providerMangaId: 'remote-b',
        side: 'source',
        action: 'move',
        isTargetDefault: false,
        isSourceDefault: true,
        isTargetPreferred: false,
        isSourcePreferred: false,
      },
    ],
    duplicateMappingCount: 0,
    duplicateChapterCount: 0,
    resultDefaultMappingId: toProviderMappingId(MAP_A),
    canMerge: true,
    issues: [
      {
        code: 'identity.merge.both_in_library',
        message: 'Both titles are in your library.',
        severity: 'warning',
      },
    ],
  };
}

function unmergePreview(): UnmergeMappingPreview {
  return {
    mangaId: MANGA_ID,
    canonicalTitle: 'Kuro no Shoukanshi',
    mapping: {
      id: toProviderMappingId(MAP_B),
      providerId: 'prov-b',
      providerMangaId: 'remote-b',
    },
    chapterCount: 1,
    readChapterCount: 1,
    historyCount: 0,
    remainingMappingCount: 1,
    trackingLinkCount: 0,
    libraryActiveMappingWillChange: false,
    libraryLastReadWillChange: true,
    canUnmerge: true,
    issues: [
      {
        code: 'identity.unmerge.library_progress',
        message: 'Reading progress for the moved chapters follows the new title.',
        severity: 'warning',
      },
    ],
  };
}

function openDuplicates() {
  fireEvent.click(screen.getByRole('tab', { name: 'Shops' }));
  fireEvent.click(screen.getByRole('button', { name: 'Possible duplicates' }));
}

describe('MangaDetailPage identity merge', () => {
  it('Given duplicate detection states, Then loading, empty and candidate rows are rendered without provider calls', () => {
    const view = render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ isLoading: true }}
      />,
    );

    // The duplicate review lives on the Sources tab now, not under the chapter list.
    expect(screen.queryByRole('region', { name: 'Possible duplicates' })).toBeNull();
    openDuplicates();
    expect(screen.getByRole('region', { name: 'Possible duplicates' })).toBeInTheDocument();

    view.rerender(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ items: [] }}
      />,
    );
    expect(screen.getByText('No possible duplicates found.')).toBeInTheDocument();

    view.rerender(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ items: [duplicateCandidate] }}
        onMerge={async () => {}}
        loadMergePreview={async () => mergePreview()}
      />,
    );
    expect(screen.getByText(/90% match/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Merge' })).toBeInTheDocument();
  });

  it('Given a candidate, When merging, Then the preview lists both titles, mappings and warnings before the confirmed write', async () => {
    const onMerge = vi.fn<(input: { targetId: string; sourceId: string }) => Promise<void>>(
      async () => {},
    );
    const onMerged = vi.fn<(targetId: string) => void>();
    const loadPreview = vi.fn<() => Promise<MergePreview>>(async () => mergePreview());

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: inLibrary })}
        isLoading={false}
        isError={false}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onOpenChapter={() => {}}
        duplicates={{ items: [duplicateCandidate] }}
        onMerge={onMerge}
        onMerged={onMerged}
        loadMergePreview={loadPreview}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    openDuplicates();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Merge duplicates')).toBeInTheDocument();
    expect(loadPreview).toHaveBeenCalledWith(MANGA_ID, DUPLICATE_ID);
    expect(await within(dialog).findByRole('region', { name: 'Kept title' })).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'Merged title' })).toBeInTheDocument();
    expect(within(dialog).getByText('Provider B')).toBeInTheDocument();
    expect(within(dialog).getByText('Both titles are in your library.')).toBeInTheDocument();
    expect(onMerge).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge titles' }));
    await waitFor(() =>
      expect(onMerge).toHaveBeenCalledWith({ targetId: MANGA_ID, sourceId: DUPLICATE_ID }),
    );
    await waitFor(() => expect(onMerged).toHaveBeenCalledWith(MANGA_ID));
  });

  it('Given a candidate, When the candidate is kept instead, Then the preview reloads for the reversed target and confirm uses it', async () => {
    // `delay: null` dispatches each synthetic interaction without a timer between
    // events. Under CPU contention those timers let Base UI's press/selection
    // delays fire mid-gesture, which swallows the trigger click and leaves the
    // select closed. The interaction, not its wall-clock spacing, is under test.
    const user = userEvent.setup({ delay: null });
    const onMerge = vi.fn<(input: { targetId: string; sourceId: string }) => Promise<void>>(
      async () => {},
    );
    const loadPreview = vi.fn<() => Promise<MergePreview>>(async () => mergePreview());

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ items: [duplicateCandidate] }}
        onMerge={onMerge}
        loadMergePreview={loadPreview}
      />,
    );

    openDuplicates();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('region', { name: 'Kept title' });

    await user.click(within(dialog).getByLabelText('Keep title'));
    await user.click(await screen.findByRole('option', { name: 'Kuro no Shoukanshi' }));
    await waitFor(() => expect(loadPreview).toHaveBeenLastCalledWith(DUPLICATE_ID, MANGA_ID));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge titles' }));
    await waitFor(() =>
      expect(onMerge).toHaveBeenCalledWith({ targetId: DUPLICATE_ID, sourceId: MANGA_ID }),
    );
  });

  it('Given a merged title, When splitting a provider source, Then the dialog warns about moving progress and confirms first', async () => {
    const onUnmerge = vi.fn<(mappingId: string) => Promise<void>>(async () => {});
    const loadPreview = vi.fn<() => Promise<UnmergeMappingPreview>>(async () => unmergePreview());
    const detail = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [
          mapping(MAP_A, 'prov-a', 'remote-a'),
          mapping(MAP_B, 'prov-b', 'remote-b'),
        ],
        defaultProviderMappingId: toProviderMappingId(MAP_A),
      },
    });

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail}
        isLoading={false}
        isError={false}
        providerLabels={{ 'prov-a': 'Provider A', 'prov-b': 'Provider B' }}
        onOpenChapter={() => {}}
        onUnmerge={onUnmerge}
        loadUnmergePreview={loadPreview}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Shops' }));
    const providers = screen.getByRole('region', { name: 'Shops' });
    const row = within(providers)
      .getByText(/remote-b/)
      .closest('li');
    if (row === null) throw new Error('provider row missing');
    fireEvent.click(within(row).getByRole('button', { name: 'Split title' }));

    const dialog = await screen.findByRole('dialog');
    expect(loadPreview).toHaveBeenCalledWith(MAP_B);
    expect(
      await within(dialog).findByText(
        'Reading progress for the moved chapters follows the new title.',
      ),
    ).toBeInTheDocument();
    expect(onUnmerge).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Split shop' }));
    await waitFor(() => expect(onUnmerge).toHaveBeenCalledWith(MAP_B));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Given an unmerge preview failure, Then the dialog shows the error and keeps confirming disabled', async () => {
    const detail = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [
          mapping(MAP_A, 'prov-a', 'remote-a'),
          mapping(MAP_B, 'prov-b', 'remote-b'),
        ],
        defaultProviderMappingId: toProviderMappingId(MAP_A),
      },
    });

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onUnmerge={async () => {}}
        loadUnmergePreview={async () => {
          throw new Error('INTERNAL_SECRET preview handle');
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Shops' }));
    const providers = screen.getByRole('region', { name: 'Shops' });
    const row = within(providers)
      .getByText(/remote-b/)
      .closest('li');
    if (row === null) throw new Error('provider row missing');
    fireEvent.click(within(row).getByRole('button', { name: 'Split title' }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Could not build the split preview.',
    );
    expect(screen.queryByText(/INTERNAL_SECRET/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Split shop' })).toBeDisabled();
  });

  it('Given a merge is pending, Then every duplicate row action stays disabled', () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ items: [duplicateCandidate] }}
        isMergePending
        onMerge={async () => {}}
        loadMergePreview={async () => mergePreview()}
      />,
    );

    openDuplicates();
    expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();
  });

  it('Given the merge preview is still loading, Then confirming waits for it to resolve', async () => {
    let resolvePreview: (preview: MergePreview) => void = () => {};
    const loadPreview = vi.fn<() => Promise<MergePreview>>(
      () =>
        new Promise<MergePreview>((resolve) => {
          resolvePreview = resolve;
        }),
    );

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ items: [duplicateCandidate] }}
        onMerge={async () => {}}
        loadMergePreview={loadPreview}
      />,
    );

    openDuplicates();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Merge titles' });
    expect(confirm).toBeDisabled();

    await act(async () => {
      resolvePreview(mergePreview());
    });
    await waitFor(() => expect(confirm).toBeEnabled());
  });

  it('Given the merge preview fails, Then the error is shown and confirming stays disabled', async () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail()}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ items: [duplicateCandidate] }}
        onMerge={async () => {}}
        loadMergePreview={async () => {
          throw new Error('INTERNAL_SECRET preview');
        }}
      />,
    );

    openDuplicates();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Could not build the merge preview.',
    );
    expect(within(dialog).getByRole('button', { name: 'Merge titles' })).toBeDisabled();
  });

  it('Given a failed merge, When the dialog is closed and reopened, Then the stale error is cleared', async () => {
    const onMerge = vi.fn<(input: { targetId: string; sourceId: string }) => Promise<void>>(
      async () => {
        throw new Error('INTERNAL_SECRET merge');
      },
    );

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: inLibrary })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ items: [duplicateCandidate] }}
        onMerge={onMerge}
        loadMergePreview={async () => mergePreview()}
      />,
    );

    openDuplicates();

    const openMerge = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByRole('region', { name: 'Kept title' });
      return dialog;
    };

    const dialog = await openMerge();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge titles' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Could not merge the titles.',
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const reopened = await openMerge();
    expect(within(reopened).queryByRole('alert')).toBeNull();

    // Escape goes through the dialog's onOpenChange path instead of the
    // footer button, so both dismissals have to clear the failed attempt.
    fireEvent.click(within(reopened).getByRole('button', { name: 'Merge titles' }));
    expect(await within(reopened).findByRole('alert')).toHaveTextContent(
      'Could not merge the titles.',
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const reopenedAgain = await openMerge();
    expect(within(reopenedAgain).queryByRole('alert')).toBeNull();
  });

  it('Given a failed split, When the dialog is closed and reopened, Then the stale error is cleared', async () => {
    const onUnmerge = vi.fn<(mappingId: string) => Promise<void>>(async () => {
      throw new Error('INTERNAL_SECRET split');
    });
    const detail = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [
          mapping(MAP_A, 'prov-a', 'remote-a'),
          mapping(MAP_B, 'prov-b', 'remote-b'),
        ],
        defaultProviderMappingId: toProviderMappingId(MAP_A),
      },
    });

    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onUnmerge={onUnmerge}
        loadUnmergePreview={async () => unmergePreview()}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Shops' }));
    const providers = screen.getByRole('region', { name: 'Shops' });
    const openSplit = () => {
      const row = within(providers)
        .getByText(/remote-b/)
        .closest('li');
      if (row === null) throw new Error('provider row missing');
      fireEvent.click(within(row).getByRole('button', { name: 'Split title' }));
    };

    openSplit();
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/Reading progress for the moved chapters/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Split shop' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not split the shop.');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    openSplit();
    const reopened = await screen.findByRole('dialog');
    await within(reopened).findByText(/Reading progress for the moved chapters/);
    expect(within(reopened).queryByRole('alert')).toBeNull();
  });
});

describe('MangaDetailPage identity merge failure copy', () => {
  const userFacing = {
    code: 'identity.merge.conflict',
    message: 'Both titles changed. Try again.',
  };

  function renderMerge(handlers: {
    onMerge?: () => Promise<void>;
    loadMergePreview?: () => Promise<MergePreview>;
  }) {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({ libraryEntry: inLibrary })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        duplicates={{ items: [duplicateCandidate] }}
        onMerge={handlers.onMerge ?? (async () => {})}
        loadMergePreview={handlers.loadMergePreview ?? (async () => mergePreview())}
      />,
    );
    openDuplicates();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
  }

  it('Given a merge preview that throws an AppError, Then its user-facing message is shown', async () => {
    renderMerge({
      loadMergePreview: async () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- a serialized AppError crosses the data process as a plain object
        throw userFacing;
      },
    });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(userFacing.message);
  });

  it('Given a merge preview that throws an Error, Then the internal text never renders', async () => {
    renderMerge({
      loadMergePreview: async () => {
        throw new Error('INTERNAL_SECRET preview');
      },
    });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Could not build the merge preview.',
    );
    expect(dialog).not.toHaveTextContent('INTERNAL_SECRET');
  });

  it('Given a merge that throws an AppError, Then its user-facing message is shown', async () => {
    renderMerge({
      onMerge: async () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- a serialized AppError crosses the data process as a plain object
        throw userFacing;
      },
    });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('region', { name: 'Kept title' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge titles' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(userFacing.message);
  });

  it('Given a merge that throws an Error, Then the internal text never renders', async () => {
    renderMerge({
      onMerge: async () => {
        throw new Error('INTERNAL_SECRET merge');
      },
    });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('region', { name: 'Kept title' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge titles' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Could not merge the titles.',
    );
    expect(dialog).not.toHaveTextContent('INTERNAL_SECRET');
  });

  function renderSplit(onUnmerge: () => Promise<void>) {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={makeDetail({
          manga: {
            ...makeDetail().manga,
            providerMappings: [
              mapping(MAP_A, 'prov-a', 'remote-a'),
              mapping(MAP_B, 'prov-b', 'remote-b'),
            ],
            defaultProviderMappingId: toProviderMappingId(MAP_A),
          },
        })}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onUnmerge={onUnmerge}
        loadUnmergePreview={async () => unmergePreview()}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Shops' }));
    const row = within(screen.getByRole('region', { name: 'Shops' }))
      .getByText(/remote-b/)
      .closest('li');
    if (row === null) throw new Error('provider row missing');
    fireEvent.click(within(row).getByRole('button', { name: 'Split title' }));
  }

  it('Given a split that throws an AppError, Then its user-facing message is shown', async () => {
    renderSplit(async () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a serialized AppError crosses the data process as a plain object
      throw { code: 'identity.unmerge.conflict', message: 'That source was already split.' };
    });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/Reading progress for the moved chapters/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Split shop' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'That source was already split.',
    );
  });

  it('Given a split that throws an Error, Then the internal text never renders', async () => {
    renderSplit(async () => {
      throw new Error('INTERNAL_SECRET split');
    });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/Reading progress for the moved chapters/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Split shop' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not split the shop.');
    expect(dialog).not.toHaveTextContent('INTERNAL_SECRET');
  });

  it('Given a live window, Then the chapter list shows those rows and their language', () => {
    const data = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [mapping('map-1', 'mangadex', 'remote-1')],
      },
      chapters: [chapter('c-en', 1, 'map-1')],
    });
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={data}
        isLoading={false}
        isError={false}
        chapterWindow={{
          chapters: [
            {
              ...chapter('c-es', 2, 'map-1'),
              title: 'Capítulo 2',
              language: 'es',
            },
          ],
        }}
        onOpenChapter={() => {}}
      />,
    );
    expect(screen.getByText('Chapter 2')).toBeInTheDocument();
    expect(screen.queryByText('Chapter 1')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Chapter 2' })).toHaveAccessibleDescription(
      /^ES\b/,
    );
  });

  it('Given a typed no-match, Then it shows available choices while the last-read chapter stays addressable', () => {
    const data = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [mapping('map-1', 'mangadex', 'remote-1')],
      },
      chapters: [chapter('c-1', 1, 'map-1')],
      libraryEntry: { ...inLibrary, lastReadChapterId: toChapterId('c-1') },
    });
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={data}
        isLoading={false}
        isError={false}
        chapterWindow={{ chapters: [], noMatch: { available: ['en', 'ja'] } }}
        onOpenChapter={() => {}}
      />,
    );
    const alert = screen.getByTestId('chapter-no-match');
    expect(alert).toHaveTextContent('1 chapter has unknown language (und).');
    expect(alert).toHaveTextContent('This shop offers: en, ja, und.');
    expect(screen.getByRole('button', { name: 'Continue Ch. 1' })).toBeEnabled();
  });

  it('Given a filtered window and a foreign-language lastRead, Then Continue pins the stored chapter and opens it', () => {
    const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
    const data = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [mapping('map-1', 'mangadex', 'remote-1')],
      },
      chapters: [
        { ...chapter('c-en-1', 1, 'map-1'), title: 'Chapter 1', language: 'en' },
        { ...chapter('c-es-2', 2, 'map-1'), title: 'Capítulo 2', language: 'es' },
      ],
      libraryEntry: { ...inLibrary, lastReadChapterId: toChapterId('c-en-1') },
    });
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={data}
        isLoading={false}
        isError={false}
        chapterWindow={{
          chapters: [{ ...chapter('c-es-2', 2, 'map-1'), title: 'Capítulo 2', language: 'es' }],
          filteredByLanguage: true,
          availableLanguages: ['en', 'es'],
        }}
        onOpenChapter={onOpenChapter}
      />,
    );
    expect(screen.getByText('Chapter 2')).toBeInTheDocument();
    const continueButton = screen.getByRole('button', { name: 'Continue Ch. 1' });
    fireEvent.click(continueButton);
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('c-en-1'));
  });

  it('Given an explicit language filter and only unknown-language local chapters, Then the alert lists the und count', () => {
    const data = makeDetail({
      manga: {
        ...makeDetail().manga,
        providerMappings: [mapping('map-1', 'mangadex', 'remote-1')],
      },
      chapters: [
        { ...chapter('c-und-1', 1, 'map-1'), title: 'Legacy 1', language: 'und' },
        { ...chapter('c-und-2', 2, 'map-1'), title: 'Legacy 2', language: 'und' },
      ],
    });
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={data}
        isLoading={false}
        isError={false}
        chapterWindow={{
          chapters: [],
          filteredByLanguage: true,
          availableLanguages: ['en', 'ja'],
        }}
        onOpenChapter={() => {}}
      />,
    );
    const alert = screen.getByTestId('chapter-no-match');
    expect(alert).toHaveTextContent('2 chapters have unknown language (und).');
    expect(alert).toHaveTextContent('This shop offers: en, ja, und.');
    expect(screen.queryByText('No chapters available')).not.toBeInTheDocument();
    expect(screen.getByTestId('chapter-summary')).toHaveTextContent(
      '2 chapters have unknown language.',
    );
  });
});

describe('MangaDetailPage status branches', () => {
  it('renders error states without optional retry and back handlers and not-found back action', () => {
    const props = {
      mangaId: MANGA_ID,
      data: undefined,
      isLoading: false,
      onOpenChapter: () => {},
    };
    const { rerender } = render(<MangaDetailPage {...props} isError />);
    expect(screen.getByText('Could not load manga')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    rerender(<MangaDetailPage {...props} isError={false} sourceError="Source failed." />);
    expect(screen.getByText('Source failed.')).toBeInTheDocument();
    rerender(
      <MangaDetailPage
        {...props}
        isError={false}
        sourceError="Source failed."
        onRetrySource={() => {}}
        onBack={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go Back' })).toBeInTheDocument();

    rerender(<MangaDetailPage {...props} isError={false} />);
    expect(screen.getByText('Manga not found')).toBeInTheDocument();
  });

  it('renders facts for custom cover, tracking links, tags, ratings and missing library metadata', () => {
    const detail = makeDetail({
      manga: {
        ...makeDetail().manga,
        alternativeTitles: [{ value: 'Alt One' }, { value: 'Alt Two' }],
        authors: [{ name: 'Author One' }],
        artists: [{ name: 'Artist One' }],
        tags: [{ id: 't1', label: 'Action' }, { label: 'No Id' }],
        contentRating: 'explicit',
        coverImageUrl: 'https://example.test/cover.jpg',
        trackingLinks: [
          {
            service: 'MAL',
            externalId: 'one',
            externalUrl: 'https://myanimelist.net/1',
            lastSyncedAt: '2024-01-02T00:00:00Z',
          },
          { service: 'AniList', externalId: 'two' },
          { service: 'Bad', externalId: 'three', externalUrl: 'javascript:alert(1)' },
        ],
      },
      libraryEntry: { ...inLibrary, favorite: true },
    });
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail}
        isLoading={false}
        isError={false}
        onOpenChapter={() => {}}
        onBack={() => {}}
        onUnheart={() => {}}
        providerLabels={{ 'prov-a': 'Provider A' }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(screen.getByText('Alt One · Alt Two')).toBeInTheDocument();
    expect(screen.getByText('Explicit')).toBeInTheDocument();
    // Under the title and in the facts.
    expect(screen.getAllByText('Author One')).toHaveLength(2);
    expect(screen.getByText('Artist One')).toBeInTheDocument();
    expect(screen.getByText('Action')).toBeInTheDocument();
    expect(screen.getByText('No Id')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /one/ })).toBeInTheDocument();
    expect(screen.getByText(/synced/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'In library' })).toBeInTheDocument();
  });
});

describe('MangaDetailPage offline confidence', () => {
  const chapters = [
    chapter('c-1', 1, 'map-1'),
    chapter('c-2', 2, 'map-1'),
    chapter('c-3', 3, 'map-1'),
    chapter('c-4', 4, 'map-1'),
  ];
  const detail = () =>
    makeDetail({
      chapters,
      libraryEntry: inLibrary,
    });
  const download = (
    chapterId: string,
    status: 'complete' | 'partial' | 'failed' | 'queued' | 'downloading' | 'cancelled',
  ) => ({
    chapterId: toChapterId(chapterId),
    status,
    pageCount: 10,
    completedPages: status === 'complete' ? 10 : status === 'partial' ? 4 : 0,
    failedPages: status === 'failed' ? 10 : status === 'partial' ? 6 : 0,
  });

  it('Given some chapters offline, Then the hero badge and fact row show the offline count', () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail()}
        isLoading={false}
        isError={false}
        downloads={[
          download('c-1', 'complete'),
          download('c-2', 'partial'),
          download('c-3', 'failed'),
        ]}
        onOpenChapter={() => {}}
      />,
    );

    expect(screen.getByLabelText('2 of 4 chapters offline')).toHaveTextContent('2/4 offline');
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const facts = screen.getByLabelText('Reading progress');
    expect(within(facts).getByText('Offline')).toBeInTheDocument();
    expect(within(facts).getByText('2 of 4 chapters offline')).toBeInTheDocument();
  });

  it('Given every chapter offline, Then the hero badge reads Offline and the fact row counts all chapters', () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail()}
        isLoading={false}
        isError={false}
        downloads={chapters.map((entry) => download(entry.id, 'complete'))}
        onOpenChapter={() => {}}
      />,
    );

    expect(screen.getByLabelText('4 of 4 chapters offline')).toHaveTextContent('Offline');
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const facts = screen.getByLabelText('Reading progress');
    expect(within(facts).getByText('Offline')).toBeInTheDocument();
    expect(within(facts).getByText('4 of 4 chapters offline')).toBeInTheDocument();
  });

  it('Given no offline chapters, Then the badge is absent and the fact only holds its place', () => {
    render(
      <MangaDetailPage
        mangaId={MANGA_ID}
        data={detail()}
        isLoading={false}
        isError={false}
        downloads={[download('c-1', 'queued')]}
        onOpenChapter={() => {}}
      />,
    );

    expect(screen.queryByLabelText(/chapters offline/)).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const facts = screen.getByLabelText('Reading progress');
    const reserved = within(facts).getByText('Offline').closest('[data-slot="fact"]');
    expect(reserved).toHaveAttribute('aria-hidden', 'true');
    expect(reserved).toHaveClass('invisible');
    expect(within(facts).queryByText('0 of 4 chapters offline')).toBeNull();
  });
});
