// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PlatformDns } from '@app/platform';
import { getDefaultAppSettings, ok } from '@app/shared';
import { createSqlJsHarness } from '@/data/testing';
import { getAppSettings, upsertAppSettings } from '@/data/settings-repository';
import { CloudflareDnsSuggestion } from './CloudflareDnsSuggestion.js';

// jsdom makes `@app/db`'s module URL non-file, so point the harness at the migrations on disk.
process.env.MANGAVERSE_MIGRATIONS_FOLDER ??= join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../../packages/db/migrations',
);

const target = { providerId: 'test-provider', hostname: 'source.example' };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderSuggestion(trialResult: boolean) {
  const { db } = await createSqlJsHarness();
  const previous = {
    ...getDefaultAppSettings(),
    dnsResolver: 'quad9' as const,
    reduceMotion: true,
  };
  await upsertAppSettings(db, previous);
  const tryCloudflare = vi.fn<PlatformDns['tryCloudflare']>().mockResolvedValue(ok(trialResult));
  const setResolver = vi
    .fn<PlatformDns['setResolver']>()
    .mockResolvedValue(ok({ resolver: 'cloudflare', usingSystemFallback: false }));
  vi.stubGlobal('mangaversePlatform', {
    getCapabilities() {},
    networkDns: { tryCloudflare, setResolver },
  });
  const onRetry = vi.fn<() => void>();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CloudflareDnsSuggestion db={db} resolver="quad9" target={target} onRetry={onRetry} />
    </QueryClientProvider>,
  );
  return { db, previous, tryCloudflare, setResolver, onRetry };
}

it('does not change DNS until clicked and saves Cloudflare only after the source resolves', async () => {
  const { db, previous, tryCloudflare, setResolver, onRetry } = await renderSuggestion(true);
  expect(tryCloudflare).not.toHaveBeenCalled();
  expect(setResolver).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Try Cloudflare DNS' }));

  await waitFor(() => expect(onRetry).toHaveBeenCalledOnce());
  expect(tryCloudflare).toHaveBeenCalledExactlyOnceWith(target);
  expect(setResolver).toHaveBeenCalledExactlyOnceWith({
    dnsResolver: 'cloudflare',
    dnsCustomUrl: '',
  });
  expect(await getAppSettings(db)).toEqual({ ...previous, dnsResolver: 'cloudflare' });
});

it('reports a failed lookup without changing the previous setting or retrying the source', async () => {
  const { db, previous, tryCloudflare, setResolver, onRetry } = await renderSuggestion(false);
  fireEvent.click(screen.getByRole('button', { name: 'Try Cloudflare DNS' }));

  expect(await screen.findByText(/your previous DNS setting was kept/i)).toBeVisible();
  expect(tryCloudflare).toHaveBeenCalledExactlyOnceWith(target);
  expect(setResolver).not.toHaveBeenCalled();
  expect(onRetry).not.toHaveBeenCalled();
  expect(await getAppSettings(db)).toEqual(previous);
});
