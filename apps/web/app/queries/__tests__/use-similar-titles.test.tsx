import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { LibraryItem } from '@/features/library/types.js';

const mocks = vi.hoisted(() => ({
  providers: vi.fn<() => Promise<unknown>>(),
  preview: vi.fn<(explicitContent: boolean) => Promise<unknown>>(),
}));

vi.mock('../discover-query-options.js', () => ({
  discoverProvidersQueryOptions: () => ({
    queryKey: ['providers'],
    queryFn: () => mocks.providers(),
  }),
  discoverPreviewQueryOptions: (
    _db: unknown,
    providerId: string,
    sectionId: string,
    explicitContent: boolean,
  ) => ({
    queryKey: ['preview', providerId, sectionId, explicitContent],
    queryFn: () => mocks.preview(explicitContent),
  }),
}));

import { useSimilarTitles } from '../use-similar-titles.js';

const db = {} as LocalDataHandle;
const only = {
  manga: { id: 'only', providerMappings: [{ providerId: 'source' }] },
} as unknown as LibraryItem;

function Titles({ explicitContent }: { explicitContent: boolean | undefined }) {
  const { titles } = useSimilarTitles({ db, only, explicitContent });
  return <output>{titles.map((title) => title.id).join(' ')}</output>;
}

beforeEach(() => {
  mocks.providers
    .mockReset()
    .mockResolvedValue([{ providerId: 'source', sections: [{ id: 'popular' }] }]);
  mocks.preview.mockReset().mockResolvedValue({ results: [{ id: 'only' }, { id: 'next' }] });
});

it.each([true, false])(
  'Given the content setting is still loading, Then the source is asked only once it is known (%s)',
  async (setting) => {
    const client = new QueryClient();
    const page = (explicitContent: boolean | undefined) => (
      <QueryClientProvider client={client}>
        <Titles explicitContent={explicitContent} />
      </QueryClientProvider>
    );
    // The providers are known already, so only the setting holds the request back.
    client.setQueryData(['providers'], await mocks.providers());
    const { rerender } = render(page(undefined));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.preview).not.toHaveBeenCalled();

    rerender(page(setting));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^next$/));
    expect(mocks.preview.mock.calls).toEqual([[setting]]);
  },
);
