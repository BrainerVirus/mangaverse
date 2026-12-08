/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  PROVIDER_FAILURE_TOAST_WINDOW_MS,
  getProviderUnreachable,
  markProviderReachable,
  markProviderUnreachable,
  resetProviderFailureToastThrottle,
  resetProviderReachability,
  shouldToastProviderFailure,
} from '../provider-reachability.js';

const FAILURE = {
  providerId: 'provider-a',
  cause: 'dns' as const,
  message: "Can't reach the source. Your network or DNS may be blocking it.",
  details: 'Cause: dns · Code: provider-unavailable',
};

beforeEach(() => {
  resetProviderReachability();
  resetProviderFailureToastThrottle();
});

describe('provider reachability', () => {
  it('Given a classified network failure, When recorded, Then that provider is unreachable', () => {
    markProviderUnreachable(FAILURE);

    expect(getProviderUnreachable('provider-a')).toEqual(FAILURE);
  });

  it('Given an unreachable provider, When a later call succeeds, Then the badge clears', () => {
    markProviderUnreachable(FAILURE);
    markProviderReachable('provider-a');

    expect(getProviderUnreachable('provider-a')).toBeUndefined();
  });

  it('Given one unreachable provider, Then a different provider is unaffected', () => {
    markProviderUnreachable(FAILURE);
    markProviderUnreachable({ ...FAILURE, providerId: 'provider-b', cause: 'timeout' });

    markProviderReachable('provider-a');

    expect(getProviderUnreachable('provider-a')).toBeUndefined();
    expect(getProviderUnreachable('provider-b')?.cause).toBe('timeout');
  });
});

describe('provider failure toast throttle', () => {
  it('Given a window, Then one toast is allowed, repeats are suppressed, and a later one is allowed', () => {
    expect(shouldToastProviderFailure('provider-a', 1_000)).toBe(true);
    expect(
      shouldToastProviderFailure('provider-a', 1_000 + PROVIDER_FAILURE_TOAST_WINDOW_MS - 1),
    ).toBe(false);
    expect(shouldToastProviderFailure('provider-a', 1_000 + PROVIDER_FAILURE_TOAST_WINDOW_MS)).toBe(
      true,
    );
  });

  it('Given one provider throttled, Then another provider may still toast', () => {
    expect(shouldToastProviderFailure('provider-a', 0)).toBe(true);
    expect(shouldToastProviderFailure('provider-a', 1)).toBe(false);
    expect(shouldToastProviderFailure('provider-b', 1)).toBe(true);
  });
});
