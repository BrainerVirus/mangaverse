/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import userEvent from '@testing-library/user-event';
import { toLibraryEntryId, toMangaId, type LibraryEntry, type MangaIdentity } from '@app/shared';
import type * as MotionModule from '@app/design-system/motion';
import { SearchPage } from './SearchPage.js';
import type { SearchPageData, SearchViewState } from '../types.js';

// The grid's m10 stagger starts cards at autoAlpha 0 (`visibility: hidden`), which role
// queries cannot see until GSAP ticks — jsdom never ticks it here. The library grid test
// stubs the same hook out; the skeleton reveal above the grid stays real.
vi.mock('@app/design-system/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof MotionModule>();
  return { ...actual, useGridStaggerReveal: () => ({ current: null }) };
});

// jsdom has no ResizeObserver; the shared setup stubs one, but the hero-input describe
// unstubs globals per test, so re-stub here (the page and grid measure their containers).
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub);

// The combobox engine scrolls the highlighted option into view; jsdom has no layout.
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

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
  return screen.queryAllByRole('status').filter(
    (region) =>
      region.closest('[aria-label="Search filters"]') === null &&
      // The SDK's own announcer (mounted by the language combobox) is not a page status.
      region.getAttribute('data-ui-sdk-announcer') === null,
  );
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

    const grid = screen.getByRole('region', { name: 'Search results' });
    const status = pageStatus();
    expect(grid).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Local Berserk/ })).toBeInTheDocument();
    expect(status).toHaveTextContent('Searching shops…');
    // Pending status renders below the results grid so toggling it during typing never shifts
    // cards above the fold or jumps WebKit's scrollTop (#897).
    expect(grid.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.queryByText('No matches for “berserk”')).toBeNull();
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

    expect(screen.queryByText('No matches for “berserk”')).toBeNull();
    expect(pageStatus()).toHaveTextContent('Searching shops…');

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

    expect(screen.getByText('No matches for “berserk”')).toBeInTheDocument();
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

    expect(screen.getByText('Shop search unavailable')).toBeInTheDocument();
    expect(screen.queryByText('No matches for “berserk”')).toBeNull();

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
    expect(alert).toHaveTextContent('Shop search unavailable');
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

    expect(screen.getByRole('button', { name: /^Local Berserk/ })).toBeInTheDocument();
    expect(pageStatus()).toHaveTextContent('Shop search unavailable');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByText('Could not load search')).toBeNull();
    expect(screen.queryByText('No matches for “berserk”')).toBeNull();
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
    expect(screen.queryByText('Shop search unavailable')).toBeNull();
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

    expect(screen.queryByText('No matches for “berserk”')).toBeNull();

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

    expect(screen.queryByText('No matches for “berserk”')).toBeNull();
    expect(screen.getByText('Shop search unavailable')).toBeInTheDocument();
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
    expect(screen.queryByText('Shop search unavailable')).toBeNull();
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

    fireEvent.click(screen.getByRole('button', { name: 'All shops' }));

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
      // The unstub also drops the ResizeObserver stub the page/grid measurement needs.
      vi.stubGlobal('ResizeObserver', ResizeObserverStub);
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
      expect(screen.getByText('Search your library and your enabled shops.')).toBeInTheDocument();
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

    it('keeps the phone actions row before a query, with Save search disabled', async () => {
      const user = userEvent.setup();
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(max-width: 599.98px)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
      const page = (query: string) => (
        <SearchPage
          {...baseProps}
          data={makeData(query)}
          viewState={{ query }}
          onViewStateChange={onViewStateChange}
        />
      );
      const { rerender } = render(page(''));

      expect(screen.getByRole('button', { name: 'Save search' })).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
      expect(screen.queryByText('Search your library and your enabled shops.')).toBeNull();
      // The field stands alone: no glass bar shares its row.
      expect(screen.getByTestId('search-bar')).not.toHaveAttribute('data-glass-tier');

      rerender(page('berserk'));
      expect(screen.getByRole('button', { name: 'Save search' })).toBeEnabled();
      // The empty page has a clear button of its own; the field's comes first.
      await user.click(screen.getAllByRole('button', { name: 'Clear search' })[0]!);
      expect(onViewStateChange).toHaveBeenLastCalledWith({ query: '' });
      expect(screen.getByRole('searchbox', { name: 'Search manga' })).toHaveFocus();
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
      'Sign in to browse shops',
    );
    expect(screen.queryByText('Shop search unavailable')).toBeNull();
    expect(screen.queryByText(/network is blocking/i)).toBeNull();
    expect(screen.queryByText(/0 results/)).toBeNull();
    // Provider surfaces are replaced; the library search that needs no account stays.
    expect(screen.queryByRole('region', { name: 'Shops' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Search results' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Local Berserk/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('Given a wide column, Then the sticky bar holds the field and no Filters button is needed', () => {
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    const bar = screen.getByTestId('search-bar');
    expect(bar).toHaveAttribute('data-glass-tier', 'regular');
    expect(bar).toContainElement(screen.getByRole('searchbox', { name: 'Search manga' }));
    // jsdom measures no width, so the page takes the wide inline-column presentation.
    expect(screen.queryByRole('button', { name: /Filters/ })).toBeNull();
    expect(screen.getByRole('region', { name: 'Search filters' })).toBeInTheDocument();
  });

  it('Given every filter active, When a summary chip is removed, Then only that filter drops', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    const filters = {
      providerId: 'prov-a',
      language: 'en',
      includedTags: ['action'],
      excludedTags: ['drama'],
      contentRating: 'safe' as const,
      sort: 'title' as const,
    };

    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'Provider A' }]}
        viewState={{ query: 'berserk', filters }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByRole('button', { name: 'Remove shop filter Provider A' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove language filter English' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove included tag action' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove excluded tag drama' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove content rating filter Safe' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove sort filter Title' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Remove language filter English' }));
    expect(onViewStateChange).toHaveBeenLastCalledWith({
      query: 'berserk',
      filters: { ...filters, language: undefined },
    });

    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onViewStateChange).toHaveBeenLastCalledWith({ query: 'berserk', filters: {} });
  });

  it('Given the language combobox, When a name is typed and entered, Then the code commits', async () => {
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

    const input = screen.getByRole('combobox', { name: 'Language' });
    await user.type(input, 'jap');
    expect(await screen.findByRole('option', { name: /Japanese/ })).toBeVisible();
    await user.keyboard('{Enter}');

    expect(onViewStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ language: 'ja' }) }),
    );
    expect(input).toHaveValue('Japanese');
  });

  it('Given the language combobox, When an unknown code is entered, Then it is refused by name', async () => {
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

    const input = screen.getByRole('combobox', { name: 'Language' });
    await user.type(input, 'xx-YY{Enter}');

    expect(await screen.findByText(/“xx-YY” isn't a language we know/)).toBeVisible();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(onViewStateChange).not.toHaveBeenCalled();
  });

  it('Given a chosen language, When unknown text replaces it, Then the refusal stays named', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();

    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        viewState={{ query: 'berserk', filters: { language: 'en' } }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    const input = screen.getByRole('combobox', { name: 'Language' });
    expect(input).toHaveValue('English');
    await user.click(input);
    await user.clear(input);
    await user.type(input, 'xx-YY{Enter}');

    expect(await screen.findByText(/“xx-YY” isn't a language we know/)).toBeVisible();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    // Clearing the chosen language may commit `undefined`; the refused text never commits.
    expect(onViewStateChange.mock.calls.some(([next]) => next.filters?.language === 'xx-YY')).toBe(
      false,
    );
  });

  it('Given three sources, When one answers and one fails, Then the tally names both', () => {
    render(
      <SearchPage
        data={makeData('berserk', ['Local Berserk'])}
        isLoading={false}
        isError={false}
        providerStatuses={[
          { providerId: 'prov-a', label: 'Provider A', pending: false },
          { providerId: 'prov-b', label: 'Provider B', pending: false },
          {
            providerId: 'prov-c',
            label: 'Provider C',
            pending: false,
            failure: {
              kind: 'provider-unavailable',
              message: 'The source had a problem.',
              details: 'Cause: server error · Code: provider-unavailable',
            },
          },
        ]}
        onRetryProvider={() => {}}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(pageStatus()).toHaveTextContent('2 of 3 shops answered · Provider C failed');
    expect(pageStatus()).toHaveTextContent('Shop search unavailable');
  });

  it('Given sources still answering, Then the pending line carries the tally', () => {
    render(
      <SearchPage
        data={makeData('berserk', ['Local Berserk'])}
        isLoading={false}
        isError={false}
        providerStatuses={[
          { providerId: 'prov-a', label: 'Provider A', pending: false },
          { providerId: 'prov-b', label: 'Provider B', pending: true },
          { providerId: 'prov-c', label: 'Provider C', pending: true },
        ]}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(pageStatus()).toHaveTextContent('Searching shops…');
    expect(screen.getByText('1 of 3 shops answered')).toBeInTheDocument();
  });

  it('Given a query, When Escape is pressed in the field, Then the query clears and filters stay', () => {
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        viewState={{ query: 'berserk', filters: { language: 'en' } }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Search manga' }), { key: 'Escape' });

    expect(onViewStateChange).toHaveBeenCalledWith({
      query: '',
      filters: { language: 'en' },
    });
  });

  it('Given results, When ArrowDown is pressed in the field, Then focus lands in the grid', () => {
    render(
      <SearchPage
        data={makeData('berserk', ['Local Berserk', 'Second Berserk'])}
        isLoading={false}
        isError={false}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    const input = screen.getByRole('searchbox', { name: 'Search manga' });
    input.focus();
    fireEvent.keyDown(input, { key: 'ArrowDown' });

    expect(screen.getByRole('button', { name: /^Local Berserk/ })).toHaveFocus();
  });

  it('Given a provider-scoped empty search, When Search all sources is chosen, Then only the provider drops', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'Provider A' }]}
        viewState={{ query: 'berserk', filters: { providerId: 'prov-a', language: 'en' } }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    // The empty state fades in (autoAlpha), so its button is only role-visible once it settles.
    await user.click(await screen.findByRole('button', { name: 'Search all shops' }));

    expect(onViewStateChange).toHaveBeenLastCalledWith({
      query: 'berserk',
      filters: { providerId: undefined, language: 'en' },
    });
  });

  it('Given a provider content-selection no-match, Then Search shows the typed notice with available choices instead of silent empty results', () => {
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'Provider A' }]}
        languageScopes={[
          {
            providerId: 'prov-a',
            label: 'Provider A',
            available: ['en', 'ja'],
            noMatch: true,
            source: 'provider',
          },
        ]}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    const alert = screen.getByTestId('search-content-no-match');
    expect(alert).toHaveTextContent('No content matches your language selection');
    expect(alert).toHaveTextContent('Provider A offers: en, ja.');
    expect(screen.queryByText('No matches for “berserk”')).toBeNull();
  });

  it('Given a temporary language filter with no results, Then Search shows the filter no-match notice and clears only the filter', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'Provider A' }]}
        languageScopes={[
          {
            providerId: 'prov-a',
            label: 'Provider A',
            available: ['en', 'ja'],
            noMatch: false,
            source: 'app',
          },
        ]}
        viewState={{ query: 'berserk', filters: { language: 'haw' } }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    const alert = screen.getByTestId('search-content-no-match');
    expect(alert).toHaveTextContent('No results match the language filter');
    expect(alert).toHaveTextContent('The temporary filter haw applies only to this search');
    expect(alert).toHaveTextContent('Provider A offers: en, ja.');
    expect(screen.queryByText('No matches for “berserk”')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Clear language filter' }));
    expect(onViewStateChange).toHaveBeenLastCalledWith({
      query: 'berserk',
      filters: { language: undefined },
    });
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

    expect(screen.getByText('Searching shops…')).toBeInTheDocument();
    expect(screen.queryByText('Shop search unavailable')).toBeNull();
    expect(screen.queryByText(/0 results/)).toBeNull();
  });
});

describe('SearchPage branch coverage', () => {
  it('updates sort and rating through the select controls', () => {
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    const { rerender } = render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        explicitContent
        viewState={{ query: 'berserk' }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    // Drive the behavior select by its keyboard-open path and a plain click on the
    // item, so the test does not depend on userEvent pointer delays under CI load.
    const choose = (selectName: string, optionName: string) => {
      fireEvent.keyDown(screen.getByRole('combobox', { name: selectName }), { key: 'ArrowDown' });
      fireEvent.click(screen.getByRole('option', { name: optionName }));
    };

    choose('Sort results', 'Title');
    expect(onViewStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ sort: 'title' }) }),
    );

    choose('Content rating', 'Safe');
    expect(onViewStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ contentRating: 'safe' }) }),
    );
    choose('Content rating', 'Suggestive');
    choose('Content rating', 'Mature');
    choose('Content rating', 'Explicit');

    rerender(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        explicitContent
        viewState={{ query: 'berserk', filters: { contentRating: 'explicit' } }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );
    choose('Content rating', 'Any');
    expect(onViewStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ contentRating: undefined }) }),
    );

    rerender(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        viewState={{ query: 'berserk', filters: { sort: 'latest' } }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );
    choose('Sort results', 'Relevance');
    expect(onViewStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ sort: 'relevance' }) }),
    );
  });

  it('removes every filter chip and falls back for unknown filter values', async () => {
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    const { unmount } = render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'Provider A' }]}
        viewState={{
          query: 'berserk',
          filters: {
            providerId: 'prov-missing',
            language: 'zz',
            includedTags: ['action', 'comedy'],
            excludedTags: ['drama', 'horror'],
            contentRating: 'unknown' as never,
            sort: 'bogus' as never,
          },
        }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Remove shop filter prov-missing' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove language filter zz' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Remove content rating filter unknown' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove sort filter bogus' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Remove shop filter prov-missing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove included tag action' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove excluded tag drama' }));
    expect(onViewStateChange).toHaveBeenCalledTimes(3);
    expect(onViewStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filters: expect.objectContaining({ excludedTags: ['horror'] }),
      }),
    );
    unmount();

    const { unmount: unmount2 } = render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        viewState={{
          query: 'berserk',
          filters: { providerId: undefined, language: 'en', includedTags: [], excludedTags: [] },
        }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Remove language filter English' })).toBeVisible();
    unmount2();
  });

  it('opens the save dialog, guards composing Enter and trims the saved name', async () => {
    const user = userEvent.setup({ delay: null });
    const onSaveSearch = vi.fn<(name: string) => void>();
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onSaveSearch={onSaveSearch}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Save search' }));
    const input = await screen.findByLabelText('Saved search name');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onSaveSearch).not.toHaveBeenCalled();
    await user.type(input, '  My search  ');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSaveSearch).toHaveBeenCalledWith('My search');
    expect(screen.queryByRole('dialog', { name: 'Save this search' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Save search' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Save this search' })).toBeNull();
  });

  it('shows multi-failure retry rows, check connection slots and copy failure', async () => {
    const user = userEvent.setup({ delay: null });
    const onRetryProvider = vi.fn<(id: string) => void>();
    const onCopyDetails = vi.fn<(text: string) => Promise<boolean>>(async () => false);
    const renderCheckConnection = vi.fn<(id: string, name: string) => ReactNode>((id) => (
      <span key={id}>Check {id}</span>
    ));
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
            failure: { kind: 'provider-unavailable', message: 'A failed', details: 'A details' },
          },
          {
            providerId: 'prov-b',
            label: 'Provider B',
            pending: false,
            failure: { kind: 'provider-unavailable', message: 'B failed', details: 'B details' },
          },
        ]}
        onRetryProvider={onRetryProvider}
        onCopyDetails={onCopyDetails}
        renderCheckConnection={renderCheckConnection}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Local results found no match and 2 shops failed.',
    );
    expect(screen.getByText('Check prov-a')).toBeInTheDocument();
    expect(screen.getByText('Check prov-b')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry Provider A' }));
    expect(onRetryProvider).toHaveBeenCalledWith('prov-a');
    await user.click(screen.getByRole('button', { name: 'Copy details' }));
    expect(await screen.findByText('Couldn’t copy')).toBeInTheDocument();
  });

  it('renders multi-failure notice above results with check connections and copy success', async () => {
    const user = userEvent.setup({ delay: null });
    const onRetryProvider = vi.fn<(id: string) => void>();
    const onCopyDetails = vi.fn<(text: string) => Promise<boolean>>(async () => true);
    const renderCheckConnection = vi.fn<(id: string, name: string) => ReactNode>((id) => (
      <span key={id}>Check {id}</span>
    ));
    render(
      <SearchPage
        data={makeData('berserk', ['Local Berserk'])}
        isLoading={false}
        isError={false}
        providerStatuses={[
          {
            providerId: 'prov-a',
            label: 'Provider A',
            pending: false,
            failure: {
              kind: 'provider-unavailable',
              message: 'A failed',
              details: 'A details',
            },
          },
          {
            providerId: 'prov-b',
            label: 'Provider B',
            pending: false,
            failure: {
              kind: 'provider-unavailable',
              message: 'B failed',
              details: 'A details',
            },
          },
        ]}
        onRetryProvider={onRetryProvider}
        onCopyDetails={onCopyDetails}
        renderCheckConnection={renderCheckConnection}
        libraryMangaIds={new Set([makeIdentity('Local Berserk').id])}
        onResultAction={() => {}}
        onBrowseProviders={() => {}}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    const output = pageStatuses()[0]!;
    expect(output).toHaveTextContent('Shop search unavailable');
    expect(onRetryProvider).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Retry Provider B' }));
    expect(onRetryProvider).toHaveBeenCalledWith('prov-b');
    await user.click(screen.getByRole('button', { name: 'Copy details' }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(onCopyDetails).toHaveBeenCalledWith('A details');
  });

  it('renders sole failure without retry/copy options, a retryable local error and browse providers empty', async () => {
    const user = userEvent.setup({ delay: null });
    const onRetry = vi.fn<() => void>();
    const onBrowseProviders = vi.fn<() => void>();
    const { unmount } = render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providerStatuses={[
          {
            providerId: 'prov-a',
            label: 'Provider A',
            pending: false,
            failure: { kind: 'provider-unavailable', message: 'A failed', details: 'A details' },
          },
        ]}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('A failed');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy details' })).toBeNull();
    unmount();

    const { unmount: unmount2 } = render(
      <SearchPage
        data={undefined}
        isLoading={false}
        isError
        onRetry={onRetry}
        onBrowseProviders={onBrowseProviders}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
    unmount2();

    render(
      <SearchPage
        data={makeData('')}
        isLoading={false}
        isError={false}
        viewState={{ query: '' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onBrowseProviders={onBrowseProviders}
      />,
    );
    const prompt = await screen.findByRole('button', { name: 'Open the store' });
    await user.click(prompt);
    expect(onBrowseProviders).toHaveBeenCalled();
  });

  it('handles keyboard composition, empty Escape and Enter focus fallbacks', () => {
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    render(
      <SearchPage
        data={makeData('')}
        isLoading={false}
        isError={false}
        viewState={{ query: '' }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );
    const input = screen.getByRole('searchbox', { name: 'Search manga' });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'a', isComposing: true });
    expect(onViewStateChange).not.toHaveBeenCalled();
  });

  it('passes onResultAction, library ids and unknown source labels through results', () => {
    render(
      <SearchPage
        data={makeData('berserk', ['Local Berserk'])}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'Provider A' }]}
        providerStatuses={[{ providerId: 'prov-a', label: 'Provider A', pending: true }]}
        libraryMangaIds={new Set()}
        onResultAction={() => {}}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: /^Local Berserk/ })).toBeInTheDocument();
  });

  it('Given a provider-only result, When its overflow menu opens, Then Add to library and Quick look reach onResultAction', async () => {
    const user = userEvent.setup();
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    const data = makeData('berserk', ['Local Berserk']);
    const manga = data.results[0]!;
    render(
      <SearchPage
        data={data}
        isLoading={false}
        isError={false}
        libraryMangaIds={new Set()}
        onResultAction={onResultAction}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More actions for Local Berserk' }));
    await user.click(screen.getByRole('menuitem', { name: 'Add to library' }));
    expect(onResultAction).toHaveBeenCalledWith(manga, 'add-to-library');

    await user.click(screen.getByRole('button', { name: 'More actions for Local Berserk' }));
    await user.click(screen.getByRole('menuitem', { name: 'Quick look' }));
    expect(onResultAction).toHaveBeenCalledWith(manga, 'quick-look');
  });

  it('Given an in-library search result entry, Then the overflow menu offers the library quick actions', async () => {
    const user = userEvent.setup();
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    const data = makeData('berserk', ['Local Berserk']);
    const manga = data.results[0]!;
    const entry: LibraryEntry = {
      id: toLibraryEntryId('entry-local'),
      mangaId: toMangaId(String(manga.id)),
      favorite: false,
      categoryIds: [],
      status: 'reading',
      unreadCount: 1,
    };
    render(
      <SearchPage
        data={data}
        isLoading={false}
        isError={false}
        libraryMangaIds={new Set([manga.id])}
        libraryEntries={new Map([[manga.id, entry]])}
        onResultAction={onResultAction}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More actions for Local Berserk' }));
    expect(screen.getByRole('menuitem', { name: 'Favorite' })).toBeInTheDocument();
    expect(
      screen.getByRole('menuitemradio', { name: 'Status: Reading (current)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Categories' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Download next unread' })).toBeEnabled();
    expect(screen.getByRole('menuitem', { name: 'Remove from library' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Add to library' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Favorite' }));
    expect(onResultAction).toHaveBeenCalledWith(manga, 'toggle-favorite');
  });

  it('renders dns suggestion with provider failure and notices when provider summary is present', () => {
    const onRetryProvider = vi.fn<(id: string) => void>();
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providerStatuses={[
          { providerId: 'prov-a', label: 'Provider A', pending: false },
          {
            providerId: 'prov-b',
            label: 'Provider B',
            pending: false,
            failure: { kind: 'provider-unavailable', message: 'B failed', details: 'B details' },
          },
        ]}
        dnsSuggestion={<span>DNS suggestion</span>}
        onRetryProvider={onRetryProvider}
        viewState={{ query: 'berserk' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.getByText('DNS suggestion')).toBeInTheDocument();
  });

  it('Given an empty search with a near recent query, Then a Did you mean suggestion, the query heading and Clear search render', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    render(
      <SearchPage
        data={{
          results: [],
          recentSearches: [
            { id: 'recent-1', query: 'glasswing academy', searchedAt: '2026-10-20T00:00:00Z' },
          ],
          viewState: { query: 'glasswing acadmey' },
        }}
        isLoading={false}
        isError={false}
        viewState={{ query: 'glasswing acadmey' }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    expect(
      screen.getByRole('heading', { level: 2, name: 'No matches for “glasswing acadmey”' }),
    ).toBeVisible();
    expect(screen.getByText('Did you mean')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'glasswing academy' }));
    expect(onViewStateChange).toHaveBeenLastCalledWith({ query: 'glasswing academy' });
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onViewStateChange).toHaveBeenLastCalledWith({ query: '' });
  });

  it('Given an empty provider-scoped search, Then the copy invites widening and both actions render', async () => {
    const onViewStateChange = vi.fn<(next: SearchViewState) => void>();
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'Provider A' }]}
        viewState={{ query: 'berserk', filters: { providerId: 'prov-a' } }}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );
    expect(
      screen.getByText('Check the spelling, or widen the search to every shop.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Search all shops' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeVisible();
  });

  it('Given a status nothing matches, Then the copy blames the status and not the spelling', () => {
    render(
      <SearchPage
        data={makeData('berserk')}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'prov-a', label: 'Provider A' }]}
        viewState={{ query: 'berserk', filters: { status: 'completed' } }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.getByText(/^Not every shop says whether a title is finished/)).toBeVisible();
    expect(screen.queryByText(/^Check the spelling/)).toBeNull();
  });

  it('Given the search input, Then it keeps 16px text on mobile/coarse pointers to prevent iOS Safari auto-zoom', () => {
    render(
      <SearchPage
        data={makeData('')}
        isLoading={false}
        isError={false}
        viewState={{ query: '' }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    const searchInput = screen.getByTestId('search-input');
    expect(searchInput).toHaveClass('text-base', 'md:pointer-fine:text-sm');
    expect(searchInput).not.toHaveClass('text-sm');
  });
});
