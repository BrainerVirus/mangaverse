import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import userEvent from '@testing-library/user-event';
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
    'Given a %s cover card with a partial title, Then the offline badge sits bottom-end opposite unread',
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
      expect(offline).toHaveAttribute('aria-label', '3 of 4 chapters offline');
      expect(offline.closest('.pointer-events-none')).toHaveClass(
        'absolute',
        'right-2',
        'bottom-2',
      );
      const unread = screen.getByText('2 unread');
      expect(unread.closest('.pointer-events-none')).toHaveClass('absolute', 'left-2', 'top-2');
      // The cover plates overlay the cover inside the press button, not a meta row.
      expect(offline.closest('button')?.querySelector('[data-manga-cover]')).not.toBeNull();
    },
  );

  it('Given a complete title on a grid card, Then it shows the compact Offline badge on the cover only', () => {
    render(
      <MangaCard manga={createMockManga()} variant="grid" offline={offlineSummary('complete')} />,
    );

    const badges = screen.getAllByText('Offline');
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveAttribute('aria-label', '4 of 4 chapters offline');
    expect(badges[0]?.closest('.pointer-events-none')).toHaveClass(
      'absolute',
      'right-2',
      'bottom-2',
    );
  });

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

  it('renders grid variant correctly', () => {
    const manga = createMockManga();
    const { container } = render(<MangaCard manga={manga} variant="grid" />);

    expect(container.querySelector('[data-manga-card]')).toHaveClass(
      'rounded-box',
      'border-edge',
      'bg-card',
      'shadow-sm',
    );
    expect(container.querySelector('[data-manga-cover]')).toHaveAttribute(
      'data-flip-id',
      'test-id',
    );
    expect(container.querySelector('[data-manga-cover]')).toHaveClass('aspect-2/3');
    expect(
      container.querySelector('[data-manga-card] > div > button')?.firstElementChild,
    ).toHaveClass('relative');
  });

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

  it('Given the grid variant, Then the cover is inset and the title remains in the frame', () => {
    const { container } = render(<MangaCard manga={createMockManga()} variant="grid" />);

    // The cover must not touch the 1px border: a rounded clip against a border at a fractional
    // device pixel leaks the art into the border ring (Windows 125/150%).
    expect(container.querySelector('[data-manga-card] > div')).toHaveClass('p-1.5');
    expect(container.querySelector('[data-manga-cover]')).toHaveClass('rounded-control');
    expect(container.querySelector('[data-card-plate]')).toBeNull();
  });

  it('Given an unread count, Then the card shows a badge and hides zero', () => {
    const first = render(<MangaCard manga={createMockManga()} unreadCount={3} />);
    expect(screen.getByText('3 unread')).toBeInTheDocument();
    first.unmount();

    render(<MangaCard manga={createMockManga()} unreadCount={0} />);
    expect(screen.queryByText('0 unread')).toBeNull();
  });

  it('Given the grid variant, Then the source and title sit inside the card below the cover', () => {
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

  it('Given the grid variant, Then unread stamps overlay the cover and rating is in the meta row', () => {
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
