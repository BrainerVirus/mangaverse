/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import userEvent from '@testing-library/user-event';
import type { MangaIdentity } from '@app/shared';
import { SearchPage } from './SearchPage.js';
import type { SearchPageData, SearchViewState } from '../types.js';

function makeIdentity(title: string): MangaIdentity {
  return {
    id: `manga-${title}` as MangaIdentity['id'],
    canonicalTitle: title,
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [],
    defaultProviderMappingId: 'map-1' as MangaIdentity['defaultProviderMappingId'],
    merged: false,
  };
}

function makeData(query: string, titles: readonly string[] = []): SearchPageData {
  return {
    results: titles.map(makeIdentity),
    recentSearches: [],
    viewState: { query },
  };
}

/**
 * The page's one status message. Each tag field keeps its own (empty) live
 * region for rejected tags, so those are left out.
 */
function pageStatuses(): HTMLElement[] {
  return screen
    .queryAllByRole('status')
    .filter((region) => region.closest('[aria-label="Search filters"]') === null);
}

function pageStatus(): HTMLElement {
  const regions = pageStatuses();
  expect(regions).toHaveLength(1);
  return regions[0]!;
}

function tagChips(editor: HTMLElement): string[] {
  return [...editor.querySelectorAll('[data-slot="token-input-token"]')].map(
    (chip) => chip.textContent,
  );
}

describe('SearchPage', () => {
  it('fills the shell main instead of rendering a second main landmark', () => {
    const { container } = render(
      <SearchPage
        data={{ results: [], recentSearches: [], viewState: { query: '' } }}
        isLoading={false}
        isError={false}
        viewState={{ query: '' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(container.querySelector('main')).toBeNull();
    expect(screen.getByRole('region', { name: 'Search' })).toBeInTheDocument();
  });

  it('keeps local results visible while providers are still searching', () => {
    render(
      <SearchPage
        data={makeData('berserk', ['Local Berserk'])}
        isLoading={false}
        isError={false}
        isProviderPending
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByRole('region', { name: 'Search results' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Local Berserk' })).toBeInTheDocument();
    expect(pageStatus()).toHaveTextContent('Searching providers…');
    expect(screen.queryByText('No results found')).toBeNull();
  });

  it('delays the empty state until providers settle', () => {
    const { rerender } = render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        isProviderPending
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.queryByText('No results found')).toBeNull();
    expect(pageStatus()).toHaveTextContent('Searching providers…');

    rerender(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        isProviderPending={false}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByText('No results found')).toBeInTheDocument();
    expect(pageStatuses()).toEqual([]);
  });

  it('does not announce a provider search for a blank query', () => {
    render(
      <SearchPage
        data={{
          results: [],
          recentSearches: [
            { id: 'recent-1', query: 'berserk', searchedAt: '2026-10-20T00:00:00Z' },
          ],
          viewState: { query: '' },
        }}
        isLoading={false}
        isError={false}
        isProviderPending
        viewState={{ query: '' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(pageStatuses()).toEqual([]);
    expect(screen.getByRole('button', { name: 'berserk' })).toBeInTheDocument();
  });

  it('shows only the local loading state while local data is loading', () => {
    render(
      <SearchPage
        data={undefined}
        isLoading
        isError={false}
        isProviderPending
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull();
    expect(pageStatuses()).toEqual([]);
  });

  it('shows a retryable provider-unavailable state when no local results match', () => {
    const onRetryProvider = vi.fn<() => void>();

    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        isProviderError
        onRetryProvider={onRetryProvider}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByText('Provider search unavailable')).toBeInTheDocument();
    expect(screen.queryByText('No results found')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryProvider).toHaveBeenCalledTimes(1);
  });

  it('shows the resolved cause copy, Retry and Copy details for a failed provider', async () => {
    const user = userEvent.setup();
    const onRetryProvider = vi.fn<(providerId: string) => void>();
    const onCopyDetails = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(true);

    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providerStatuses={[
          {
            providerId: 'prov-a',
            label: 'Provider A',
            pending: false,
            failure: {
              kind: 'provider-unavailable',
              message: 'The source had a problem.',
              networkCause: 'server',
              details: 'Cause: server error · Code: provider-unavailable · Status: 503',
            },
          },
        ]}
        onRetryProvider={onRetryProvider}
        onCopyDetails={onCopyDetails}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Provider search unavailable');
    expect(alert).toHaveTextContent('The source had a problem.');
    expect(alert).not.toHaveTextContent('503');
    expect(alert).not.toHaveTextContent('http');

    await user.click(screen.getByRole('button', { name: 'Copy details' }));
    expect(onCopyDetails).toHaveBeenCalledWith(
      'Cause: server error · Code: provider-unavailable · Status: 503',
    );
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(onRetryProvider).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryProvider).toHaveBeenCalledWith('prov-a');
  });

  it('offers the Check connection slot beside Retry for each failed provider', () => {
    const renderCheckConnection = vi.fn<(providerId: string, providerName: string) => ReactNode>(
      (providerId, providerName) => <span>{`check ${providerId} ${providerName}`}</span>,
    );

    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providerStatuses={[
          {
            providerId: 'prov-a',
            label: 'Provider A',
            pending: false,
            failure: {
              kind: 'provider-unavailable',
              message: 'The source had a problem.',
              networkCause: 'server',
              details: 'Cause: server error · Code: provider-unavailable · Status: 503',
            },
          },
        ]}
        onRetryProvider={() => {}}
        renderCheckConnection={renderCheckConnection}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByText('check prov-a Provider A')).toBeInTheDocument();
    expect(renderCheckConnection).toHaveBeenCalledWith('prov-a', 'Provider A');
  });

  it('keeps local results and shows a quiet provider notice when providers fail', () => {
    render(
      <SearchPage
        data={makeData('berserk', ['Local Berserk'])}
        isLoading={false}
        isError={false}
        isProviderError
        onRetryProvider={() => {}}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByRole('button', { name: 'Local Berserk' })).toBeInTheDocument();
    expect(pageStatus()).toHaveTextContent('Provider search unavailable');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByText('Could not load search')).toBeNull();
    expect(screen.queryByText('No results found')).toBeNull();
  });

  it('does not surface a provider error for a blank query', () => {
    render(
      <SearchPage
        data={{
          results: [],
          recentSearches: [
            { id: 'recent-1', query: 'berserk', searchedAt: '2026-10-20T00:00:00Z' },
          ],
          viewState: { query: '' },
        }}
        isLoading={false}
        isError={false}
        isProviderError
        onRetryProvider={() => {}}
        viewState={{ query: '' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(pageStatuses()).toEqual([]);
    expect(screen.queryByText('Provider search unavailable')).toBeNull();
    expect(screen.getByRole('button', { name: 'berserk' })).toBeInTheDocument();
  });

  it('replaces the pending state with a provider-unavailable state, never a premature empty state', () => {
    const { rerender } = render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        isProviderPending
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.queryByText('No results found')).toBeNull();

    rerender(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        isProviderError
        onRetryProvider={() => {}}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.queryByText('No results found')).toBeNull();
    expect(screen.getByText('Provider search unavailable')).toBeInTheDocument();
  });

  it('keeps the local load error ahead of any provider state', () => {
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError
        isProviderError
        onRetryProvider={() => {}}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByText('Could not load search')).toBeInTheDocument();
    expect(screen.queryByText('Provider search unavailable')).toBeNull();
    expect(pageStatuses()).toEqual([]);
  });

  it('Given a selected provider, When All providers is clicked, Then the filter drops the provider', () => {
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();

    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'prov-a' }]}
        viewState={{ query: 'berserk', filters: { providerId: 'prov-a' } }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'All providers' }));

    expect(onViewStateChange).toHaveBeenCalledTimes(1);
    expect(onViewStateChange.mock.calls[0]?.[0].filters?.providerId).toBeUndefined();
  });

  it('Given partial tag input, When typing and committing, Then chips are a draft and tags commit once', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();

    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        viewState={{ query: 'berserk' }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    const editor = screen.getByRole('textbox', { name: 'Included tags' });
    await user.click(editor);
    await user.keyboard('action, slice of life');

    // The comma made a chip; the multi-word tag after it is still the draft.
    expect(tagChips(editor)).toEqual(['action']);
    expect(editor).toHaveTextContent('slice of life');
    // Typing alone does not churn the query.
    expect(onViewStateChange).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');

    expect(onViewStateChange).toHaveBeenCalledTimes(1);
    expect(onViewStateChange.mock.calls[0]?.[0].filters?.includedTags).toEqual([
      'action',
      'slice of life',
    ]);
    expect(tagChips(editor)).toEqual(['action', 'slice of life']);
  });

  it('Given committed tags, When a chip is removed while editing, Then the next blur commits the shorter list', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();

    render(
      <>
        <SearchPage
          data={makeData('berserk')}
          isLoading={false}
          isError={false}
          viewState={{ query: 'berserk', filters: { excludedTags: ['drama', 'horror'] } }}
          onViewStateChange={onViewStateChange}
          onOpenManga={() => {}}
        />
        <button type="button">Elsewhere</button>
      </>,
    );

    const editor = screen.getByRole('textbox', { name: 'Excluded tags' });
    expect(tagChips(editor)).toEqual(['drama', 'horror']);
    await user.click(editor);
    const remove = editor.querySelector(
      '[data-slot="token-input-token-remove"][title="Remove drama"]',
    );
    if (!(remove instanceof HTMLElement)) throw new Error('no remove control');
    await user.click(remove);

    expect(tagChips(editor)).toEqual(['horror']);
    expect(onViewStateChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(onViewStateChange).toHaveBeenCalledTimes(1);
    expect(onViewStateChange.mock.calls[0]?.[0].filters?.excludedTags).toEqual(['horror']);
  });

  it('Given a tag being composed, When IME Enter is pressed, Then nothing commits until composition ends', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();

    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        viewState={{ query: 'berserk' }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    const editor = screen.getByRole('textbox', { name: 'Included tags' });
    await user.click(editor);
    await user.keyboard('shoujo');
    fireEvent.compositionStart(editor);
    fireEvent.keyDown(editor, { key: 'Enter', isComposing: true, keyCode: 229 });

    expect(tagChips(editor)).toEqual([]);
    expect(onViewStateChange).not.toHaveBeenCalled();

    fireEvent.compositionEnd(editor);
    await user.keyboard('{Enter}');
    expect(onViewStateChange).toHaveBeenCalledTimes(1);
    expect(onViewStateChange.mock.calls[0]?.[0].filters?.includedTags).toEqual(['shoujo']);
  });

  describe('hero input and save affordance', () => {
    const baseProps = {
      isLoading: false,
      isError: false,
      onOpenManga: () => {},
      onSaveSearch: () => {},
    } as const;

    const stubPointer = (fine: boolean) =>
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: fine && query === '(pointer: fine)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('puts a focused, 44px search field under the title', () => {
      stubPointer(true);
      render(
        <SearchPage
          {...baseProps}
          data={makeData('')}
          viewState={{ query: '' }}
          onViewStateChange={() => {}}
        />,
      );

      const input = screen.getByRole('searchbox', { name: 'Search manga' });
      expect(input).toHaveAttribute('placeholder', 'Search manga…');
      expect(input).toHaveClass('h-11');
      // The approved concept pills the search field, like the Library toolbar.
      expect(input).toHaveClass('rounded-badge');
      expect(input).toHaveFocus();
      expect(
        screen.getByText('Search your library and your enabled providers.'),
      ).toBeInTheDocument();
    });

    it('does not autofocus the search field on a touch pointer', () => {
      stubPointer(false);
      render(
        <SearchPage
          {...baseProps}
          data={makeData('')}
          viewState={{ query: '' }}
          onViewStateChange={() => {}}
        />,
      );

      expect(screen.getByRole('searchbox', { name: 'Search manga' })).not.toHaveFocus();
    });

    it('offers neither Save search nor a Saved searches label before a query', () => {
      render(
        <SearchPage
          {...baseProps}
          data={makeData('')}
          viewState={{ query: '' }}
          onViewStateChange={() => {}}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Save search' })).toBeNull();
      expect(screen.queryByText('Saved searches')).toBeNull();
      expect(screen.getByText('Search your manga')).toBeInTheDocument();
    });

    it('offers Save search once there is a query', () => {
      render(
        <SearchPage
          {...baseProps}
          data={makeData('berserk')}
          viewState={{ query: 'berserk' }}
          onViewStateChange={() => {}}
        />,
      );

      expect(screen.getByRole('button', { name: 'Save search' })).toBeEnabled();
      expect(screen.queryByText('Saved searches')).toBeNull();
    });

    it('lists saved searches by name before a query', () => {
      render(
        <SearchPage
          {...baseProps}
          data={makeData('')}
          savedSearches={[
            { id: 's1', name: 'Action', query: 'action', createdAt: '2026-10-20T00:00:00Z' },
          ]}
          viewState={{ query: '' }}
          onViewStateChange={() => {}}
        />,
      );

      expect(screen.getByText('Saved searches')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Action' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Save search' })).toBeNull();
    });

    it('caps recent searches at eight chips and runs the clicked one', async () => {
      const user = userEvent.setup();
      const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
      const recentSearches = Array.from({ length: 10 }, (_, index) => ({
        id: `recent-${index}`,
        query: `query ${index}`,
        searchedAt: '2026-10-20T00:00:00Z',
      }));

      render(
        <SearchPage
          {...baseProps}
          data={{ results: [], recentSearches, viewState: { query: '' } }}
          viewState={{ query: '' }}
          onViewStateChange={onViewStateChange}
        />,
      );

      const chips = screen.getAllByRole('button', { name: /^query \d$/ });
      expect(chips).toHaveLength(8);
      await user.click(chips[2] as HTMLElement);
      expect(onViewStateChange).toHaveBeenCalledWith({ query: 'query 2' });
    });
  });
});

describe('SearchPage searching and session surfaces', () => {
  it('Given results are still in flight, Then the heading never claims zero results', () => {
    // The previous describe unstubs globals per test; the grid measures itself.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const { rerender } = render(
      <SearchPage
        data={makeData('berserk')}
        isLoading
        isError={false}
        providerStatuses={[{ providerId: 'prov-a', label: 'Provider A', pending: true }]}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Search$/);
    expect(screen.queryByText(/0 results/)).toBeNull();

    rerender(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providerStatuses={[{ providerId: 'prov-a', label: 'Provider A', pending: true }]}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.queryByText(/0 results/)).toBeNull();

    rerender(
      <SearchPage
        data={makeData('berserk', ['Berserk'])}
        isLoading={false}
        isError={false}
        providerStatuses={[{ providerId: 'prov-a', label: 'Provider A', pending: false }]}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByText('1 result')).toBeInTheDocument();
  });

  it('Given a signed-out session, Then one prompt replaces the provider error card', () => {
    const onSignIn = vi.fn<() => void>();
    render(
      <SearchPage
        data={makeData('berserk', ['Local Berserk'])}
        isLoading={false}
        isError={false}
        isProviderError
        sessionPrompt="signed-out"
        onSignIn={onSignIn}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByTestId('provider-sign-in-prompt')).toHaveTextContent(
      'Sign in to browse providers',
    );
    expect(screen.queryByText('Provider search unavailable')).toBeNull();
    expect(screen.queryByText(/network is blocking/i)).toBeNull();
    expect(screen.queryByText(/0 results/)).toBeNull();
    // Provider surfaces are replaced; the library search that needs no account stays.
    expect(screen.queryByRole('region', { name: 'Providers' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Search results' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Local Berserk' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('Given the account read is settling, Then a refusal waits as pending with no zero count', () => {
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        isProviderError
        sessionPending
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByText('Searching providers…')).toBeInTheDocument();
    expect(screen.queryByText('Provider search unavailable')).toBeNull();
    expect(screen.queryByText(/0 results/)).toBeNull();
  });
});
