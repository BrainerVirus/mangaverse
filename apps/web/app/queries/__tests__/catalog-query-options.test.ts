/**
 * @vitest-environment node
 */
import { QueryClient } from '@tanstack/react-query';
import { createSqlJsHarness } from '@app/db/testing';
import { afterEach, expect, it, vi } from 'vitest';

import { sourceCatalogQueryOptions } from '../catalog-query-options.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('reads the saved catalogue without a request, and answers when there is none', async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchImpl);
  const { db } = await createSqlJsHarness();
  const data = await new QueryClient().fetchQuery(sourceCatalogQueryOptions(db));
  expect(data).toEqual({ catalog: null, expired: null, fetchedAt: null, needsAppUpdate: false });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('keeps the channels apart in the query cache', async () => {
  const { db } = await createSqlJsHarness();
  expect(sourceCatalogQueryOptions(db).queryKey).toEqual(['source-catalog', 'stable']);
  vi.stubGlobal('mangaversePlatform', { appVersion: '0.2.2-nightly.20261222.41' });
  expect(sourceCatalogQueryOptions(db).queryKey).toEqual(['source-catalog', 'nightly']);
});
