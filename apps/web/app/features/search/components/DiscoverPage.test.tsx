/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  toMangaId,
  toProviderMappingId,
  type AppErrorKind,
  type MangaIdentity,
  type NetworkCause,
} from '@app/shared';
import { DiscoverPage } from './DiscoverPage.js';

describe('DiscoverPage', () => {
  it('fills the shell main instead of rendering a second main landmark', () => {
    const { container } = render(
      <DiscoverPage
        data={{ providers: [] }}
        selectedProviderId={null}
        expandedSection={null}
        isLoading={false}
        onSelectProvider={() => {}}
        onOpenManga={() => {}}
        onSeeAllSection={() => {}}
        onBackFromSection={() => {}}
      />,
    );

    expect(container.querySelector('main')).toBeNull();
    expect(screen.getByRole('region', { name: 'Discover' })).toBeInTheDocument();
  });
});

const MANGA: MangaIdentity = {
  id: toMangaId('m1'),
  canonicalTitle: 'One',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing',
  contentRating: 'safe',
  providerMappings: [],
  defaultProviderMappingId: toProviderMappingId('map-1'),
  merged: false,
};

function pageData(
  sections: readonly {
    readonly id: string;
    readonly title: string;
    readonly status?: 'ok' | 'empty' | 'error' | 'loading';
    readonly error?: {
      readonly kind: AppErrorKind;
      readonly message: string;
      readonly networkCause?: NetworkCause;
      readonly details?: string;
    };
    readonly results?: readonly MangaIdentity[];
  }[],
) {
  return {
    providers: [
      {
        providerId: 'p',
        providerName: 'Provider',
        sections: sections.map((section) => ({
          capability: `discovery.${section.id}`,
          results: section.results ?? [],
          ...section,
        })),
      },
    ],
  };
}

function renderPage(props: Partial<Parameters<typeof DiscoverPage>[0]> = {}) {
  return render(
    <DiscoverPage
      data={pageData([{ id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] }])}
      selectedProviderId="p"
      expandedSection={null}
      isLoading={false}
      onSelectProvider={() => {}}
      onOpenManga={() => {}}
      onSeeAllSection={() => {}}
      onBackFromSection={() => {}}
      {...props}
    />,
  );
}

describe('Discover page composition', () => {
  it('shows Spotlight from the Trending section and renders section items in a rail', () => {
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
      ]),
    });
    expect(screen.getByTestId('discover-spotlight')).toHaveTextContent('Spotlight · Trending');
    expect(
      screen.getByTestId('discover-section-latest').querySelector('[data-rail]'),
    ).not.toBeNull();
    expect(screen.getByRole('tablist', { name: 'Discover providers' })).toBeInTheDocument();
  });

  it('keeps the provider tab strip for a single provider (one tab, still named)', () => {
    renderPage();
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toHaveTextContent('Provider');
  });

  it('Spotlight Open and Add to library reach their handlers', () => {
    const onOpenManga = vi.fn<(mangaId: MangaIdentity['id']) => void>();
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
      ]),
      onOpenManga,
      onResultAction,
    });

    const spotlight = screen.getByTestId('discover-spotlight');
    fireEvent.click(within(spotlight).getByRole('button', { name: 'Open' }));
    expect(onOpenManga).toHaveBeenCalledWith(MANGA.id);
    fireEvent.click(within(spotlight).getByRole('button', { name: 'Add to library' }));
    expect(onResultAction).toHaveBeenCalledWith(MANGA, 'add-to-library');
  });

  it('a loading section holds a rail-shaped skeleton, not a grid', () => {
    renderPage({
      data: pageData([{ id: 'latest', title: 'Latest', status: 'loading', results: [] }]),
    });
    const section = screen.getByRole('region', { name: 'Latest' });
    expect(section.querySelector('[data-rail]')).not.toBeNull();
    expect(section.querySelectorAll('[data-slot="rail-item"]')).toHaveLength(4);
  });
});

describe('DiscoverPage failure surfaces', () => {
  it('shows one page-level error with Retry all when every active provider section fails', () => {
    const onRetrySection = vi.fn<(sectionId: string) => void>();
    renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'offline', message: 'Offline.' },
        },
        {
          id: 'trending',
          title: 'Trending',
          status: 'error',
          error: { kind: 'offline', message: 'Offline.' },
        },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: { kind: 'offline', message: 'Offline.' },
        },
      ]),
      onRetrySection,
    });

    const pageError = screen.getByTestId('discover-all-sections-error');
    expect(pageError).toHaveTextContent('Offline.');
    expect(screen.queryByTestId('discover-section-latest-error')).toBeNull();
    fireEvent.click(within(pageError).getByRole('button', { name: 'Retry' }));
    expect(onRetrySection.mock.calls).toEqual([['latest'], ['trending'], ['popular']]);
  });

  it('Given one section fails, Then its row keeps a Retry while the healthy section still renders', () => {
    const onRetrySection = vi.fn<(sectionId: string) => void>();
    renderPage({
      data: pageData([
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: { kind: 'provider-unavailable', message: 'Popular is unavailable.' },
        },
      ]),
      onRetrySection,
    });

    expect(screen.getByText('One')).toBeInTheDocument();
    expect(screen.getByTestId('discover-section-popular-error')).toHaveTextContent(
      'Popular couldn’t load',
    );
    fireEvent.click(
      within(screen.getByTestId('discover-section-popular-error')).getByRole('button', {
        name: 'Retry',
      }),
    );
    expect(onRetrySection).toHaveBeenCalledWith('popular');
  });

  it('Given a section fails with a network cause, Then it shows the copy and copies a redacted line', async () => {
    const onCopyDetails = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(true);
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: {
            kind: 'provider-unavailable',
            message: 'The source had a problem.',
            networkCause: 'server',
            details: 'Cause: server error · Code: provider-unavailable · Status: 503',
          },
        },
      ]),
      onCopyDetails,
    });

    const alert = screen.getByTestId('discover-section-popular-error');
    expect(alert).toHaveTextContent('The source had a problem.');
    expect(alert).not.toHaveTextContent('503');
    fireEvent.click(within(alert).getByRole('button', { name: 'Copy details' }));
    expect(onCopyDetails).toHaveBeenCalledWith(
      'Cause: server error · Code: provider-unavailable · Status: 503',
    );
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('Given a section fails, Then it offers the active provider’s Check connection slot', () => {
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: { kind: 'provider-unavailable', message: 'Popular is unavailable.' },
        },
      ]),
      renderCheckConnection: (providerId, providerName) => (
        <span>{`check ${providerId} ${providerName}`}</span>
      ),
    });

    const alert = screen.getByTestId('discover-section-popular-error');
    expect(within(alert).getByText('check p Provider')).toBeInTheDocument();
  });

  it('Given a section is empty, Then it says so instead of disappearing', () => {
    renderPage({
      data: pageData([{ id: 'latest', title: 'Latest', status: 'empty' }]),
    });

    expect(screen.getByTestId('discover-section-latest-empty')).toHaveTextContent(
      'Nothing here yet.',
    );
  });

  it('Given settings fail, Then content still renders with a settings Retry', () => {
    const onRetrySettings = vi.fn<() => void>();
    renderPage({
      settingsFailure: {
        kind: 'settings',
        title: 'Settings could not be read',
        message: 'Discover is showing safe content only.',
      },
      onRetrySettings,
    });

    expect(screen.getByText('One')).toBeInTheDocument();
    expect(screen.getByTestId('discover-settings-error')).toHaveTextContent(
      'Settings could not be read',
    );
    fireEvent.click(
      within(screen.getByTestId('discover-settings-error')).getByRole('button', { name: 'Retry' }),
    );
    expect(onRetrySettings).toHaveBeenCalledTimes(1);
  });

  it('Given the library fails inside a section, Then the copy names the library and offers Back', () => {
    renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      failure: {
        kind: 'database',
        title: 'Could not open your library',
        message: 'The local library could not be opened.',
      },
      onRetry: () => {},
    });

    expect(screen.getByText('Could not open your library')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go Back' })).toBeInTheDocument();
  });

  it('Given no providers and no failure, Then the provider hint renders', () => {
    renderPage({
      data: { providers: [] },
      selectedProviderId: null,
      showProviderHint: true,
      onBrowseProviders: vi.fn<() => void>(),
    });

    // EmptyState fades in with GSAP; jsdom keeps it invisible until the animation runs.
    expect(screen.getByText('Browse providers').closest('button')).not.toBeNull();
  });

  it('Given a failed first expanded page, Then Back and Retry stay visible', () => {
    const onRetry = vi.fn<() => void>();
    renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [],
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: false,
        error: { kind: 'provider-unavailable', message: 'Latest is unavailable.' },
      },
      onRetryExpandedSection: onRetry,
    });

    expect(screen.getByRole('button', { name: 'Back to discover' })).toBeInTheDocument();
    expect(screen.getByText('Latest couldn’t load')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('Given a failed next page, Then loaded results stay and load-more Retry is offered', () => {
    const onRetry = vi.fn<() => void>();
    renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [MANGA],
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: true,
        nextPageError: { kind: 'provider-unavailable', message: 'The next page did not load.' },
      },
      onRetryExpandedSection: onRetry,
    });

    expect(screen.getByText('One')).toBeInTheDocument();
    expect(screen.getByTestId('discover-section-load-more-error')).toHaveTextContent(
      'Couldn’t load more',
    );
    fireEvent.click(
      within(screen.getByTestId('discover-section-load-more-error')).getByRole('button', {
        name: 'Retry',
      }),
    );
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('DiscoverPage session surfaces', () => {
  it('Given a signed-out session, Then one compact prompt replaces the provider browser', () => {
    const onSignIn = vi.fn<() => void>();
    renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'offline', message: 'x' },
        },
      ]),
      sessionPrompt: 'signed-out',
      onSignIn,
    });

    const prompt = screen.getByTestId('provider-sign-in-prompt');
    expect(prompt).toHaveTextContent('Sign in to browse providers');
    expect(screen.queryByTestId('discover-section-latest-error')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('tablist', { name: 'Discover providers' })).toBeNull();

    fireEvent.click(within(prompt).getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('Given an expired session, Then the prompt says so instead of a network error', () => {
    renderPage({ sessionPrompt: 'expired', onSignIn: () => {} });

    expect(screen.getByTestId('provider-sign-in-prompt')).toHaveTextContent('Your session ended');
    expect(screen.queryByText(/network/i)).toBeNull();
  });

  it('Given a settling account read, Then only the skeleton paints, never provider content', () => {
    renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'provider-unavailable', message: 'Latest is unavailable.' },
        },
      ]),
      sessionPending: true,
    });

    expect(screen.queryByTestId('discover-section-latest-error')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    // The provider strip and its sections are held back until the account answers.
    expect(screen.queryByRole('tablist', { name: 'Discover providers' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Latest' })).toBeNull();
    expect(document.querySelector('[data-discover-loading]')).not.toBeNull();
  });
});
