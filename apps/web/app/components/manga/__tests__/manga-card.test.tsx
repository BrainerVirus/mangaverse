import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import userEvent from '@testing-library/user-event';
import { LONG_PRESS_MS } from '@/lib/long-press.js';
import {
  resetTouchScrollActivity,
  TOUCH_RECENT_SCROLL_MS,
  TOUCH_TAP_SLOP_PX,
} from '@/lib/touch-tap-guard.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { LibraryHeart } from '../LibraryHeart.js';
import { MangaCard } from '../manga-card.js';
import type {
  MangaId,
  ProviderMappingId,
  ProviderId,
  ProviderMangaId,
  MangaIdentity,
} from '@app/shared';

const createMockManga = (overrides: Partial<MangaIdentity> = {}): MangaIdentity => ({
  id: 'test-id' as MangaId,
  canonicalTitle: 'Test Manga',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing' as const,
  contentRating: 'safe' as const,
  providerMappings: [
    {
      id: 'provider-map-1' as ProviderMappingId,
      providerId: 'test-provider' as ProviderId,
      providerMangaId: 'external-123' as ProviderMangaId,
      providerUrl: 'https://example.com/manga/123',
    },
  ],
  defaultProviderMappingId: 'provider-map-1' as ProviderMappingId,
  merged: false,
  ...overrides,
});

describe('MangaCard source label', () => {
  const mappedManga = createMockManga();
  const providerId = 'test-provider';

  it('Given a provider display name, Then the card shows it instead of the raw id', () => {
    const html = renderToStaticMarkup(<MangaCard manga={mappedManga} sourceLabel="MangaDex" />);

    expect(html).toContain('MangaDex');
    expect(html).not.toContain(providerId);
  });

  it('Given no registered provider name, Then the card prints no raw id', () => {
    const html = renderToStaticMarkup(<MangaCard manga={mappedManga} />);

    expect(html).not.toContain(providerId);
  });
});

const offlineSummary = (
  state: 'partial' | 'complete' | 'none' | 'unavailable',
  offlineChapters = state === 'complete' ? 4 : state === 'partial' ? 3 : 0,
): {
  state: 'partial' | 'complete' | 'none' | 'unavailable';
  offlineChapters: number;
  totalChapters: number;
  failedChapters: number;
} => ({
  state,
  offlineChapters,
  totalChapters: state === 'unavailable' ? 0 : 4,
  failedChapters: 0,
});

describe('MangaCard offline badge', () => {
  it.each(['grid', 'rail'] as const)(
    'Given a %s poster with a partial title, Then offline sits with the title and unread opposite the heart',
    (variant) => {
      render(
        <MangaCard
          manga={createMockManga()}
          variant={variant}
          unreadCount={2}
          offline={offlineSummary('partial')}
        />,
      );

      const offline = screen.getByLabelText('3 of 4 chapters offline');
      expect(offline).toHaveTextContent('3/4 offline');
      // Solid over the art: the soft fill is see-through, and dark ink on the dark fade is lost.
      expect(offline).toHaveClass('bg-secondary');
      expect(offline).toHaveAttribute('aria-label', '3 of 4 chapters offline');
      expect(offline.closest('[data-poster-text]')).not.toBeNull();
      expect(screen.getByText('2 unread').closest('.pointer-events-none')).toHaveClass(
        'absolute',
        'left-2',
        'top-2',
      );
    },
  );

  it.each(['list', 'compact'] as const)(
    'Given a %s row with offline chapters, Then the badge is in the meta row, not over the cover',
    (variant) => {
      render(
        <MangaCard
          manga={createMockManga()}
          variant={variant}
          unreadCount={2}
          offline={offlineSummary('partial')}
        />,
      );

      const offline = screen.getByText('3/4 offline');
      expect(offline.closest('[data-manga-cover]')).toBeNull();
      expect(offline).toHaveClass('type-meta');
      expect(screen.getByText('2 unread')).toBeInTheDocument();
    },
  );

  it.each([
    ['none', offlineSummary('none')],
    ['unavailable', offlineSummary('unavailable')],
    ['omitted', undefined],
  ])('Given %s offline state, Then no offline badge renders', (_label, offline) => {
    render(
      <MangaCard
        manga={createMockManga()}
        variant="grid"
        {...(offline === undefined ? {} : { offline })}
      />,
    );

    expect(screen.queryByText('Offline')).toBeNull();
    expect(screen.queryByText(/offline$/)).toBeNull();
  });
});

describe('MangaCard', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders with manga prop', () => {
    const manga = createMockManga({ canonicalTitle: 'One Piece' });
    render(<MangaCard manga={manga} />);

    expect(screen.getByText('One Piece')).toBeInTheDocument();
  });

  it('displays cover image when provided', () => {
    const manga = createMockManga({
      coverImageUrl: 'https://example.com/cover.jpg',
    });
    render(<MangaCard manga={manga} />);

    const img = document.querySelector('[data-manga-cover] img') as HTMLImageElement;
    expect(img.src).toBe('https://example.com/cover.jpg');
  });

  it('calls onClick when clicked', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    const manga = createMockManga();

    render(<MangaCard manga={manga} onClick={onClick} />);

    await user.click(screen.getByRole('button', { name: 'Test Manga' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('calls onClick when Enter key is pressed', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    const manga = createMockManga();

    render(<MangaCard manga={manga} onClick={onClick} />);

    const card = screen.getByRole('button', { name: 'Test Manga' });
    card.focus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('calls onClick when Space key is pressed', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    const manga = createMockManga();

    render(<MangaCard manga={manga} onClick={onClick} />);

    const card = screen.getByRole('button', { name: 'Test Manga' });
    card.focus();
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each(['grid', 'rail'] as const)(
    'Given the %s variant, Then the 2:3 cover is the whole card and the title sits inside it',
    (variant) => {
      const { container } = render(
        <MangaCard manga={createMockManga()} variant={variant} statusLabel="Reading" />,
      );

      const card = container.querySelector('[data-manga-card]');
      expect(card).toHaveClass('aspect-2/3', 'rounded-box');
      const cover = container.querySelector('[data-manga-cover]');
      expect(cover).toHaveClass('absolute', 'inset-0');
      expect(cover).toHaveAttribute('data-flip-id', 'test-id');
      // Absolute text: no title length or late data can change the card's box.
      expect(screen.getByText('Test Manga')).toHaveClass('line-clamp-2');
      expect(screen.getByText('Test Manga').closest('[data-poster-text]')).toHaveClass('absolute');
    },
  );

  it.each(['grid', 'list', 'compact'] as const)(
    'Given a %s card with an action runner, When the heart is tapped, Then it asks to save or remove and never opens the title',
    async (variant) => {
      // The heart's pop reads the reduced-motion preference, which jsdom does not implement.
      vi.stubGlobal('matchMedia', () => ({
        matches: true,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      const user = userEvent.setup();
      const onClick = vi.fn<() => void>();
      const onAction = vi.fn<(action: string) => void>();
      const card = (saved: boolean) => (
        <MangaCard
          manga={createMockManga()}
          variant={variant}
          onClick={onClick}
          onAction={onAction}
          libraryItem={saved}
        />
      );
      const { rerender } = render(card(false));
      const heart = screen.getByRole('button', { name: 'Save to library: Test Manga' });
      expect(heart).toHaveAttribute('aria-pressed', 'false');
      await user.click(heart);
      expect(onAction).toHaveBeenLastCalledWith('add-to-library');

      rerender(card(true));
      expect(heart).toHaveAttribute('aria-pressed', 'true');
      await user.click(heart);
      expect(onAction).toHaveBeenLastCalledWith('unheart');
      expect(onClick).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    },
  );

  it('Given a saved title, When its heart is held, Then it asks to peek and never to remove', () => {
    vi.useFakeTimers();
    const onToggle = vi.fn<(inLibrary: boolean) => void>();
    const onHold = vi.fn<() => void>();
    const manga = createMockManga();
    render(
      <LocaleScope>
        <LibraryHeart
          mangaId={manga.id}
          title="Test Manga"
          saved
          tabIndex={0}
          onToggle={onToggle}
          onHold={onHold}
        />
      </LocaleScope>,
    );
    const heart = screen.getByRole('button', { name: 'Save to library: Test Manga' });

    fireEvent.pointerDown(heart, { pointerType: 'touch', isPrimary: true });
    vi.advanceTimersByTime(LONG_PRESS_MS);
    fireEvent.pointerUp(heart, { pointerType: 'touch', isPrimary: true });
    fireEvent.click(heart, { detail: 1 });
    vi.useRealTimers();

    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it.each(['grid', 'list', 'compact'] as const)(
    'Given no action runner, Then a %s card shows no heart it could not honour',
    (variant) => {
      render(<MangaCard manga={createMockManga()} variant={variant} />);
      expect(screen.queryByRole('button', { name: /^Save to library/ })).toBeNull();
    },
  );

  it.each(['grid', 'list', 'compact'] as const)(
    'Given the %s variant, When it is hovered or focused, Then script never moves or scales the card',
    async (variant) => {
      const user = userEvent.setup();
      const rendered = render(
        <MangaCard manga={createMockManga()} variant={variant} unreadCount={2} />,
      );

      const card = rendered.container.querySelector<HTMLButtonElement>('[data-manga-card] button');
      if (card === null) throw new Error('card button missing');
      await user.hover(card);
      // The lift used to write an inline transform on the button (GSAP y -2, scale 1.02), which
      // moved the card by 4px and re-rastered the cover at fractional pixels.
      expect(card.getAttribute('style')).toBeNull();
      expect(rendered.container.querySelector('[data-manga-card]')?.className).not.toMatch(
        /(^|\s)(hover:|group-hover:|focus:|focus-visible:)?-?(scale|translate)-/,
      );

      await user.unhover(card);
      card.focus();
      expect(card.getAttribute('style')).toBeNull();
    },
  );

  it('Given an unread count, Then the card shows a badge and hides zero', () => {
    const first = render(<MangaCard manga={createMockManga()} unreadCount={3} />);
    expect(screen.getByText('3 unread')).toBeInTheDocument();
    first.unmount();

    render(<MangaCard manga={createMockManga()} unreadCount={0} />);
    expect(screen.queryByText('0 unread')).toBeNull();
  });

  it('Given the grid variant, Then the source and title sit inside the poster', () => {
    render(<MangaCard manga={createMockManga()} variant="grid" sourceLabel="MangaDex" />);
    expect(screen.getByText('Test Manga')).toBeInTheDocument();
    expect(screen.getByText('MangaDex')).toBeInTheDocument();
    expect(screen.getByText('Test Manga').closest('[data-manga-card]')).not.toBeNull();
  });

  it('Given list and compact variants, Then no overlay plate is added over the cover', () => {
    const list = render(<MangaCard manga={createMockManga()} variant="list" />);
    expect(list.container.querySelector('[data-card-plate]')).toBeNull();
    list.unmount();

    const compact = render(<MangaCard manga={createMockManga()} variant="compact" />);
    expect(compact.container.querySelector('[data-card-plate]')).toBeNull();
  });

  it('renders list variant correctly', () => {
    const manga = createMockManga();
    const { container } = render(<MangaCard manga={manga} variant="list" />);

    expect(container.querySelector('[data-manga-card] > div')).toHaveClass('flex-row', 'gap-3');
  });

  it('renders compact variant correctly', () => {
    const manga = createMockManga();
    const { container } = render(<MangaCard manga={manga} variant="compact" />);

    expect(container.querySelector('[data-manga-card] > div')).toHaveClass('flex-row');
  });

  it('Given a source label, Then the list variant shows the provider display name', () => {
    const manga = createMockManga({
      canonicalTitle: 'Test Manga',
      providerMappings: [
        {
          id: 'provider-map-1' as ProviderMappingId,
          providerId: 'manga-provider' as ProviderId,
          providerMangaId: 'external-123' as ProviderMangaId,
          providerUrl: 'https://example.com',
        },
      ],
    });

    render(<MangaCard manga={manga} variant="list" sourceLabel="Manga Provider" />);

    expect(screen.getByText('Manga Provider')).toBeInTheDocument();
    // The provider id is an implementation token, never a card label.
    expect(screen.queryByText('manga-provider')).toBeNull();
  });

  it('displays tags when available and not compact', () => {
    const manga = createMockManga({
      tags: [{ label: 'Action' }, { label: 'Adventure' }, { label: 'Comedy' }],
    });

    render(<MangaCard manga={manga} variant="list" />);

    expect(screen.getByText('Action')).toBeInTheDocument();
    expect(screen.getByText('Adventure')).toBeInTheDocument();
  });

  it('shows content rating badge for suggestive content', () => {
    const manga = createMockManga({ contentRating: 'suggestive' });

    render(<MangaCard manga={manga} />);

    expect(screen.getByText('Suggestive')).toBeInTheDocument();
  });

  it('shows content rating badge for explicit content', () => {
    const manga = createMockManga({ contentRating: 'explicit' });

    render(<MangaCard manga={manga} />);

    expect(screen.getByText('Explicit')).toBeInTheDocument();
  });

  it('does not show content rating badge for safe content', () => {
    const manga = createMockManga({ contentRating: 'safe' });

    render(<MangaCard manga={manga} />);

    expect(screen.queryByText('safe')).not.toBeInTheDocument();
  });

  it('is a native button, so Tab, Enter and Space work without extra wiring', () => {
    const onClick = vi.fn<() => void>();
    const manga = createMockManga();
    render(<MangaCard manga={manga} onClick={onClick} />);

    const element = screen.getByRole('button', { name: 'Test Manga' });
    expect(element?.tagName).toBe('BUTTON');
    expect(element?.getAttribute('type')).toBe('button');
    // The button is tabbable by default; a manual tabIndex and key handlers
    // would only duplicate what the platform already does.
    expect(element?.getAttribute('tabIndex')).toBeNull();
  });

  it.each(['list', 'compact'] as const)(
    'Given the %s variant, Then unread and rating badges remain legible in card metadata',
    (variant) => {
      render(
        <MangaCard
          manga={createMockManga({ contentRating: 'suggestive' })}
          variant={variant}
          unreadCount={4}
        />,
      );

      expect(screen.getByText('4 unread')).toBeInTheDocument();
      expect(screen.getByText('Suggestive')).toBeInTheDocument();
    },
  );

  it('Given the grid variant, Then unread stamps overlay the cover and rating is on the title fade', () => {
    render(
      <MangaCard
        manga={createMockManga({ contentRating: 'suggestive' })}
        variant="grid"
        unreadCount={4}
      />,
    );

    const unread = screen.getByText('4 unread');
    const rating = screen.getByText('Suggestive');
    expect(unread.closest('.pointer-events-none')).toHaveClass('absolute');
    expect(rating.closest('[data-manga-cover]')).toBeNull();
    // The library lays its selection checkbox over the same corner; the row must not take the tap.
    expect(unread.closest('.pointer-events-none')).toBeInTheDocument();
  });
});

describe('MangaCard spoken name', () => {
  it.each(['grid', 'rail', 'cover', 'tile', 'list', 'compact', 'line'] as const)(
    'Given a %s card with unread chapters, an offline badge and a rating, Then its name starts with the title',
    (variant) => {
      render(
        <MangaCard
          manga={createMockManga({ contentRating: 'suggestive' })}
          variant={variant}
          unreadCount={2}
          offline={offlineSummary('partial')}
          sourceLabel="MangaDex"
          progressPercent={40}
        />,
      );
      const face = document.querySelector('[data-manga-card-title]')!.closest('button')!;
      expect(face).toHaveAccessibleName(/^Test Manga/);
    },
  );

  it.each(['grid', 'rail'] as const)(
    'Given a %s poster with badges, Then its name says them after the title and offline still draws above it',
    (variant) => {
      render(
        <MangaCard
          manga={createMockManga()}
          variant={variant}
          unreadCount={2}
          offline={offlineSummary('partial')}
        />,
      );
      const face = document.querySelector('[data-manga-card-title]')!.closest('button')!;
      expect(face).toHaveAccessibleName(/^Test Manga.*3 of 4 chapters offline.*2 unread$/);
      expect(face.querySelector('[data-poster-text]')!.lastElementChild).toHaveClass('order-first');
    },
  );
});

describe('the source’s own numbers', () => {
  const manga = createMockManga();
  const poster = (numbers: object) => {
    const { container } = render(<MangaCard manga={manga} variant="rail" numbers={numbers} />);
    return container.querySelector('[data-poster-text]')!;
  };

  it('shows the score with one decimal and the count, and speaks both in words', () => {
    const text = poster({ communityScore: 8.71, chapterCount: 142 });
    expect(text.querySelector('[data-community-score]')).toHaveTextContent(
      '8.7Rated 8.7 out of 10',
    );
    expect(text.querySelector('[data-chapter-count]')).toHaveTextContent('142 ch.Chapters: 142');
  });

  it('leaves a missing number out, with no line at all when both are missing', () => {
    const one = poster({ chapterCount: 12 });
    expect(one.querySelector('[data-community-score]')).toBeNull();
    expect(one.querySelector('[data-chapter-count]')).not.toBeNull();
    expect(poster({}).children).toHaveLength(1);
  });

  it('says whether the title is finished instead of the count, and nothing when nobody knows', () => {
    const text = poster({ publication: 'completed', communityScore: 8.7, chapterCount: 142 });
    expect(text.querySelector('[data-title-status="completed"]')).toHaveTextContent('Completed');
    expect(text.querySelector('[data-community-score]')).not.toBeNull();
    expect(text.querySelector('[data-chapter-count]')).toBeNull();
    const unknown = poster({ publication: 'unknown', chapterCount: 142 });
    expect(unknown.querySelector('[data-title-status]')).toBeNull();
    expect(unknown.querySelector('[data-chapter-count]')).not.toBeNull();
  });

  it('gives the shop and the status a line each, and the rating a badge', () => {
    render(
      <MangaCard
        manga={createMockManga({ contentRating: 'suggestive' })}
        variant="grid"
        sourceLabel="MangaDex"
        numbers={{ publication: 'completed', communityScore: 8.7 }}
      />,
    );
    const text = document.querySelector('[data-poster-text]')!;
    expect([...text.children].map((line) => line.textContent)).toEqual([
      'Test Manga',
      'MangaDex',
      'Completed8.7Rated 8.7 out of 10',
      'Suggestive',
    ]);
  });

  it('keeps an empty line for a score that may still land', () => {
    expect(poster({ keepLine: true }).children).toHaveLength(2);
  });

  it('a news row names the newest chapter and counts what just came out', () => {
    const numbers = { latestChapter: '77', newChapters: 2, communityScore: 9 };
    render(<MangaCard manga={manga} variant="line" numbers={numbers} />);
    const row = screen.getByRole('button', { name: /^Test Manga/ });
    expect(row).toHaveAccessibleName(/Chapter 77.*New chapters: 2/);
    expect(row).not.toHaveTextContent('9');
  });
});

describe('MangaCard touch-scroll guard', () => {
  beforeEach(() => {
    cleanup();
    resetTouchScrollActivity();
  });

  it('opens immediately on a stationary touch tap and tolerates small finger tremor', () => {
    const onClick = vi.fn<() => void>();
    render(<MangaCard manga={createMockManga()} variant="grid" onClick={onClick} />);
    const face = screen.getByRole('button', { name: 'Test Manga' });

    fireEvent.pointerDown(face, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 100,
      clientY: 200,
    });
    fireEvent.pointerMove(face, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 103,
      clientY: 204,
    });
    fireEvent.pointerUp(face, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 103,
      clientY: 204,
    });
    fireEvent.click(face, { detail: 1 });

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['grid', 'vertical drag', 0, TOUCH_TAP_SLOP_PX + 2],
    ['rail', 'horizontal swipe', -(TOUCH_TAP_SLOP_PX + 4), 1],
    ['list', 'vertical drag without menu', 0, -(TOUCH_TAP_SLOP_PX + 3)],
  ] as const)(
    'cancels navigation on a %s card when a touch %s exceeds the slop threshold',
    (variant, _gesture, dx, dy) => {
      const onClick = vi.fn<() => void>();
      render(
        <MangaCard
          manga={createMockManga()}
          variant={variant}
          showOverflow={variant !== 'list'}
          onClick={onClick}
        />,
      );
      const face = screen.getByRole('button', { name: 'Test Manga' });

      fireEvent.pointerDown(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: 120,
        clientY: 240,
      });
      fireEvent.pointerMove(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: 120 + dx,
        clientY: 240 + dy,
      });
      fireEvent.pointerUp(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: 120 + dx,
        clientY: 240 + dy,
      });
      fireEvent.click(face, { detail: 1 });

      expect(onClick).not.toHaveBeenCalled();
    },
  );

  it('cancels navigation when an ancestor scrolls during or right before a touch tap', () => {
    vi.useFakeTimers();
    vi.setSystemTime(20_000);
    try {
      const onClick = vi.fn<() => void>();
      const { container } = render(
        <div data-scroller>
          <MangaCard manga={createMockManga()} variant="grid" onClick={onClick} />
        </div>,
      );
      const scroller = container.querySelector('[data-scroller]')!;
      const face = screen.getByRole('button', { name: 'Test Manga' });

      // Scroll occurring during the touch gesture.
      fireEvent.pointerDown(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: 50,
        clientY: 50,
      });
      scroller.dispatchEvent(new Event('scroll'));
      fireEvent.pointerUp(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: 50,
        clientY: 50,
      });
      fireEvent.click(face, { detail: 1 });
      expect(onClick).not.toHaveBeenCalled();

      // Tap-to-stop during active momentum scrolling.
      scroller.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(TOUCH_RECENT_SCROLL_MS - 30);
      fireEvent.pointerDown(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 2,
        clientX: 50,
        clientY: 50,
      });
      fireEvent.pointerUp(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 2,
        clientX: 50,
        clientY: 50,
      });
      fireEvent.click(face, { detail: 1 });
      expect(onClick).not.toHaveBeenCalled();

      // Once scrolling settles, a stationary tap opens immediately.
      vi.advanceTimersByTime(TOUCH_RECENT_SCROLL_MS);
      fireEvent.pointerDown(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 3,
        clientX: 50,
        clientY: 50,
      });
      fireEvent.pointerUp(face, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 3,
        clientX: 50,
        clientY: 50,
      });
      fireEvent.click(face, { detail: 1 });
      expect(onClick).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels LibraryHeart toggles when a touch drag exceeds the slop threshold', () => {
    const onToggle = vi.fn<(inLibrary: boolean) => void>();
    render(
      <LocaleScope>
        <LibraryHeart
          mangaId={createMockManga().id}
          title="Test Manga"
          saved={false}
          tabIndex={0}
          onToggle={onToggle}
        />
      </LocaleScope>,
    );
    const heart = screen.getByRole('button', { name: 'Save to library: Test Manga' });

    fireEvent.pointerDown(heart, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(heart, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 10,
      clientY: 10 + TOUCH_TAP_SLOP_PX + 4,
    });
    fireEvent.pointerUp(heart, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 10,
      clientY: 10 + TOUCH_TAP_SLOP_PX + 4,
    });
    fireEvent.click(heart, { detail: 1 });

    expect(onToggle).not.toHaveBeenCalled();
  });

  it('Given a cover density card (Most read), Then the library heart toggles addToLibrary and poster cover art stays isolated behind the fade', () => {
    const onAction = vi.fn<(action: string) => void>();
    const { container, rerender } = render(
      <MangaCard manga={createMockManga()} variant="cover" onAction={onAction} />,
    );
    const heart = container.querySelector<HTMLButtonElement>('[data-library-heart]');
    expect(heart).not.toBeNull();
    fireEvent.click(heart!);
    expect(onAction).toHaveBeenCalledWith('add-to-library');

    rerender(<MangaCard manga={createMockManga()} variant="rail" onAction={onAction} />);
    const cover = container.querySelector('[data-manga-cover]');
    const fade = container.querySelector('.poster-fade');
    const text = container.querySelector('[data-poster-text]');
    expect(cover).toHaveClass('z-0', 'isolate');
    expect(fade).toHaveClass('z-10');
    expect(text).toHaveClass('z-10');
  });
});
