/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  onFailure: vi.fn<(...args: never[]) => void>(),
  onSuccess: vi.fn<(...args: never[]) => void>(),
  onSaveStart: vi.fn<(...args: never[]) => void>(),
  onSaveEnd: vi.fn<(...args: never[]) => void>(),
}));

vi.mock('../../lib/app-feedback.js', () => ({
  feedback: {
    onFailure: mocks.onFailure,
    onSuccess: mocks.onSuccess,
    onSaveStart: mocks.onSaveStart,
    onSaveEnd: mocks.onSaveEnd,
  },
}));

import { queryClient } from '../query-client.js';

function executeMutation(options: Record<string, unknown>, variables?: unknown) {
  return queryClient
    .getMutationCache()
    .build(queryClient, options as never)
    .execute(variables as never);
}

beforeEach(() => {
  queryClient.clear();
  mocks.onFailure.mockReset();
  mocks.onSuccess.mockReset();
  mocks.onSaveStart.mockReset();
  mocks.onSaveEnd.mockReset();
});

describe('query retry defaults', () => {
  it('never retries a rate-limited query, including gateway quota and budget refusals', async () => {
    const rateLimited = {
      code: 'platform.gateway-refused',
      message: 'Your shared gateway allowance is used up. Try again in 15s.',
      details: {
        status: 429,
        gatewayError: 'rate_limited',
        source: 'gateway_quota',
        scope: 'user_rate',
        retryAfterSeconds: 15,
      },
    };
    const queryFn = vi.fn<() => Promise<never>>(async () => {
      throw rateLimited;
    });

    await expect(
      queryClient.fetchQuery({
        queryKey: ['rate-limited-default'],
        queryFn,
        retryDelay: 0,
      }),
    ).rejects.toBe(rateLimited);

    expect(queryFn).toHaveBeenCalledTimes(1);
  });
});

describe('query error feedback', () => {
  it('reports a failed query with its key head as the source', async () => {
    const error = { code: 'provider.down', message: 'boom' };
    await expect(
      queryClient.fetchQuery({
        queryKey: ['providers', 'mangadex'],
        queryFn: async () => {
          throw error;
        },
      }),
    ).rejects.toBe(error);

    expect(mocks.onFailure).toHaveBeenCalledWith(error, {
      source: 'query providers',
      feedback: undefined,
      hasCachedData: false,
    });
  });

  it('uses the generic query source when the key head is not a string', async () => {
    await expect(
      queryClient.fetchQuery({
        queryKey: [42],
        queryFn: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');

    expect(mocks.onFailure).toHaveBeenCalledWith(expect.any(Error), {
      source: 'query',
      feedback: undefined,
      hasCachedData: false,
    });
  });

  it('passes query meta feedback through and marks cached data on a failed refetch', async () => {
    const meta = { feedback: { surface: 'toast' } } as never;
    await queryClient.fetchQuery({
      queryKey: ['library'],
      queryFn: async () => 'cached',
      staleTime: 0,
    });

    await expect(
      queryClient.fetchQuery({
        queryKey: ['library'],
        queryFn: async () => {
          throw new Error('refetch failed');
        },
        staleTime: 0,
        meta,
      }),
    ).rejects.toThrow('refetch failed');

    expect(mocks.onFailure).toHaveBeenCalledWith(expect.any(Error), {
      source: 'query library',
      feedback: { surface: 'toast' },
      hasCachedData: true,
    });
  });
});

describe('mutation feedback', () => {
  it('a saving mutation brackets success with save start/end and shows the success line', async () => {
    const mutation = queryClient.getMutationCache().build(queryClient, {
      mutationKey: ['save-title'],
      mutationFn: async () => 'done',
      meta: { feedback: { saving: true, success: 'Title saved.' } },
    } as never);

    await mutation.execute(undefined as never);

    expect(mocks.onSaveStart).toHaveBeenCalledWith(mutation.mutationId);
    expect(mocks.onSaveEnd).toHaveBeenCalledWith(mutation.mutationId, 'saved');
    expect(mocks.onSuccess).toHaveBeenCalledWith('Title saved.');
    expect(mocks.onFailure).not.toHaveBeenCalled();
  });

  it('a non-saving mutation shows only its success line', async () => {
    await executeMutation({
      mutationKey: ['announce'],
      mutationFn: async () => 1,
      meta: { feedback: { success: 'Announced.' } },
    });

    expect(mocks.onSaveStart).not.toHaveBeenCalled();
    expect(mocks.onSaveEnd).not.toHaveBeenCalled();
    expect(mocks.onSuccess).toHaveBeenCalledWith('Announced.');
  });

  it('a plain successful mutation reports nothing', async () => {
    await executeMutation({ mutationFn: async () => 1 });

    expect(mocks.onSaveStart).not.toHaveBeenCalled();
    expect(mocks.onSaveEnd).not.toHaveBeenCalled();
    expect(mocks.onSuccess).not.toHaveBeenCalled();
    expect(mocks.onFailure).not.toHaveBeenCalled();
  });

  it('a saving mutation failure ends the save as failed and reports with a working retry', async () => {
    let attempts = 0;
    const mutationFn = vi.fn<() => Promise<unknown>>(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('save exploded');
      return 'recovered';
    });
    const mutation = queryClient.getMutationCache().build(queryClient, {
      mutationKey: ['save-title'],
      mutationFn,
      meta: { feedback: { saving: true } },
    } as never);

    await expect(mutation.execute(undefined as never)).rejects.toThrow('save exploded');

    expect(mocks.onSaveStart).toHaveBeenCalledWith(mutation.mutationId);
    expect(mocks.onSaveEnd).toHaveBeenCalledWith(mutation.mutationId, 'failed');
    const failureCall = mocks.onFailure.mock.calls.find(
      ([, context]) => (context as { source?: string }).source === 'mutation save-title',
    );
    expect(failureCall).toBeDefined();
    const onRetry = (failureCall![1] as { onRetry: () => void }).onRetry;

    onRetry();
    await vi.waitFor(() => expect(attempts).toBe(2));
    expect(mutationFn).toHaveBeenCalledTimes(2);
  });

  it('a mutation error without a mutation key reports the generic mutation source', async () => {
    await expect(
      executeMutation({
        mutationFn: async () => {
          throw new Error('plain failure');
        },
      }),
    ).rejects.toThrow('plain failure');

    expect(mocks.onFailure).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ source: 'mutation' }),
    );
    expect(mocks.onSaveEnd).not.toHaveBeenCalled();
  });

  it('the retry of a failed retry is swallowed instead of rejecting', async () => {
    const mutationFn = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('always fails');
    });
    const mutation = queryClient.getMutationCache().build(queryClient, {
      mutationKey: ['always-fails'],
      mutationFn,
    } as never);

    await expect(mutation.execute(undefined as never)).rejects.toThrow('always fails');
    const failureCall = mocks.onFailure.mock.calls.at(-1)!;
    const onRetry = (failureCall[1] as { onRetry: () => void }).onRetry;

    expect(() => onRetry()).not.toThrow();
    await vi.waitFor(() => expect(mutationFn).toHaveBeenCalledTimes(2));
    // Let the rebuilt mutation's rejection settle inside the retry guard.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
