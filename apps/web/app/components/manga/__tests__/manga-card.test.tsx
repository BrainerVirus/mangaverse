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

    const img = screen.getByRole('img') as HTMLImageElement;
    expect(img.src).toBe('https://example.com/cover.jpg');
  });

  it('calls onClick when clicked', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    const manga = createMockManga();

    render(<MangaCard manga={manga} onClick={onClick} />);

    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('calls onClick when Enter key is pressed', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    const manga = createMockManga();

    render(<MangaCard manga={manga} onClick={onClick} />);

    const card = screen.getByRole('button');
    card.focus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('calls onClick when Space key is pressed', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    const manga = createMockManga();

    render(<MangaCard manga={manga} onClick={onClick} />);

    const card = screen.getByRole('button');
    card.focus();
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders grid variant correctly', () => {
    const manga = createMockManga();
    const { container } = render(<MangaCard manga={manga} variant="grid" />);

    const button = container.querySelector('button');
    expect(button).toHaveClass('aspect-3/4');
  });

  it.each(['grid', 'list', 'compact'] as const)(
    'Given the %s variant, When it is hovered or focused, Then script never moves or scales the card',
    async (variant) => {
      const user = userEvent.setup();
      render(<MangaCard manga={createMockManga()} variant={variant} unreadCount={2} />);

      const card = screen.getByRole('button');
      await user.hover(card);
      // The lift used to write an inline transform on the button (GSAP y -2, scale 1.02), which
      // moved the card by 4px and re-rastered the cover at fractional pixels.
      expect(card.getAttribute('style')).toBeNull();
      expect(card.className).not.toMatch(
        /(^|\s)(hover:|group-hover:|focus:|focus-visible:)?-?(scale|translate)-/,
      );

      await user.unhover(card);
      card.focus();
      expect(card.getAttribute('style')).toBeNull();
    },
  );

  it('Given the grid variant, Then the cover sits in a matte inside the border and the title plate buries its bottom edge', () => {
    const { container } = render(<MangaCard manga={createMockManga()} variant="grid" />);

    // The cover must not touch the 1px border: a rounded clip against a border at a fractional
    // device pixel leaks the art into the border ring (Windows 125/150%).
    expect(container.querySelector('button')).toHaveClass('p-0.5');
    expect(container.querySelector('[data-card-plate]')).toHaveClass(
      'bottom-0',
      'left-0',
      'right-0',
    );
  });

  it('Given an unread count, Then the card shows a badge and hides zero', () => {
    const first = render(<MangaCard manga={createMockManga()} unreadCount={3} />);
    expect(screen.getByText('3 unread')).toBeInTheDocument();
    first.unmount();

    render(<MangaCard manga={createMockManga()} unreadCount={0} />);
    expect(screen.queryByText('0 unread')).toBeNull();
  });

  it('Given the grid variant, Then the title and source sit on a card-toned plate over the art', () => {
    const { container } = render(<MangaCard manga={createMockManga()} variant="grid" />);

    const plate = container.querySelector('[data-card-plate]');
    expect(plate).not.toBeNull();
    expect(plate).toHaveClass('from-card', 'via-card', 'to-transparent');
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

    const button = container.querySelector('button');
    expect(button).toHaveClass('flex');
    expect(button).toHaveClass('gap-4');
  });

  it('renders compact variant correctly', () => {
    const manga = createMockManga();
    const { container } = render(<MangaCard manga={manga} variant="compact" />);

    const button = container.querySelector('button');
    expect(button).toHaveClass('flex-row');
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
    const { container } = render(<MangaCard manga={manga} onClick={onClick} />);

    const element = container.querySelector('button');
    expect(element?.tagName).toBe('BUTTON');
    expect(element?.getAttribute('type')).toBe('button');
    // The button is tabbable by default; a manual tabIndex and key handlers
    // would only duplicate what the platform already does.
    expect(element?.getAttribute('tabIndex')).toBeNull();
  });

  it.each(['list', 'compact'] as const)(
    'Given the %s variant, Then the unread and rating stamps sit in the text column instead of over the title',
    (variant) => {
      render(
        <MangaCard
          manga={createMockManga({ contentRating: 'suggestive' })}
          variant={variant}
          unreadCount={4}
        />,
      );

      const card = screen.getByRole('button');
      expect(card).toHaveClass('flex', 'text-start');
      for (const stamp of [screen.getByText('4 unread'), screen.getByText('Suggestive')]) {
        expect(stamp.className).not.toMatch(/(^| )absolute( |$)/);
        expect(stamp.parentElement?.className).not.toMatch(/(^| )absolute( |$)/);
      }
    },
  );

  it('Given the grid variant, Then the unread and rating stamps share one wrapping row on the cover', () => {
    render(
      <MangaCard
        manga={createMockManga({ contentRating: 'suggestive' })}
        variant="grid"
        unreadCount={4}
      />,
    );

    const unread = screen.getByText('4 unread');
    const rating = screen.getByText('Suggestive');
    expect(unread.parentElement).toBe(rating.parentElement);
    expect(unread.parentElement).toHaveClass('absolute', 'flex-wrap');
    // The library lays its selection checkbox over the same corner; the row must not take the tap.
    expect(unread.parentElement).toHaveClass('pointer-events-none');
  });
});
