import type { AppDrizzleDb } from '@app/db';
import { describe, expect, it } from 'vitest';

import { searchProviderQueryOptions, shouldRetryProviderSearch } from '../search-query-options.js';

const db = {} as AppDrizzleDb;

function retryOfProviderSearch(): (failureCount: number, error: unknown) => boolean {
  const retry = searchProviderQueryOptions(db, 'mangadex', 'berserk').retry;
  if (typeof retry !== 'function') {
    throw new Error('expected the provider search to use a retry predicate');
  }
  return retry;
}

describe('provider search retry policy', () => {
  it('Given a rate-limit failure, Then it is never retried', () => {
    const rateLimited = {
      code: 'extensions.sdk.ratelimit.blocked',
      message: 'Request was aborted while waiting for a rate-limit slot.',
    };

    expect(shouldRetryProviderSearch(0, rateLimited)).toBe(false);
    expect(retryOfProviderSearch()(0, rateLimited)).toBe(false);
  });

  it('Given a wrapped 429, Then it is not retried', () => {
    const wrapped = new Error('Provider search is unavailable.', {
      cause: {
        code: 'extensions.sdk.request.http_error',
        message: 'HTTP 429.',
        details: { status: 429, retryAfterMs: 2_000 },
      },
    });

    expect(shouldRetryProviderSearch(0, wrapped)).toBe(false);
  });

  it('Given a gateway 429 or budget refusal, Then it is not retried', () => {
    const gatewayRate = new Error('Provider search failed.', {
      cause: {
        code: 'platform.gateway-refused',
        message: 'Your shared gateway allowance is used up. Try again in 20s.',
        details: {
          status: 429,
          gatewayError: 'rate_limited',
          source: 'gateway_quota',
          scope: 'user_rate',
          retryAfterMs: 20_000,
          retryAfterSeconds: 20,
        },
      },
    });
    const gatewayBudget = {
      code: 'platform.gateway-refused',
      message: 'The shared gateway is at its limit right now. Try again in 45s.',
      details: {
        status: 503,
        gatewayError: 'budget_reached',
        source: 'gateway_quota',
        scope: 'budget',
        retryAfterSeconds: 45,
      },
    };
    const upstreamPark = {
      code: 'platform.gateway-refused',
      message: 'MangaDex is limiting requests. Try again in 30s.',
      details: {
        status: 429,
        gatewayError: 'rate_limited',
        source: 'upstream_mangadex',
        scope: 'endpoint_parked',
        retryAfterSeconds: 30,
      },
    };

    expect(shouldRetryProviderSearch(0, gatewayRate)).toBe(false);
    expect(retryOfProviderSearch()(0, gatewayRate)).toBe(false);
    expect(shouldRetryProviderSearch(0, gatewayBudget)).toBe(false);
    expect(shouldRetryProviderSearch(0, upstreamPark)).toBe(false);
  });

  it('Given a transient failure, Then it is retried once', () => {
    const transient = new Error('provider offline');

    expect(shouldRetryProviderSearch(0, transient)).toBe(true);
    expect(shouldRetryProviderSearch(1, transient)).toBe(false);
    expect(retryOfProviderSearch()(0, transient)).toBe(true);
  });

  it('Given an unrelated HTTP failure, Then it keeps the one transient retry', () => {
    const serverError = new Error('HTTP 500.', {
      cause: {
        code: 'extensions.sdk.request.http_error',
        message: 'HTTP 500.',
        details: { status: 500 },
      },
    });

    expect(shouldRetryProviderSearch(0, serverError)).toBe(true);
  });
});
