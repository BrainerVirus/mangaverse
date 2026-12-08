/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { notifyFailure } = vi.hoisted(() => ({
  notifyFailure: vi.fn<(input: unknown) => void>(),
}));

vi.mock('@app/design-system', () => ({ notify: { failure: notifyFailure } }));

import {
  closeProviderFailureDetails,
  getProviderFailureDetailsSnapshot,
} from '../provider-failure-details.js';
import { reportBackgroundProviderFailure } from '../provider-failure-report.js';
import {
  PROVIDER_FAILURE_TOAST_WINDOW_MS,
  getProviderUnreachable,
  resetProviderFailureToastThrottle,
  resetProviderReachability,
} from '../provider-reachability.js';

/** A classified network failure: HTTP 503 carries the `server` cause. */
function serverFailure(): Error {
  return Object.assign(new Error('Internal stack at https://secret.example/token'), {
    status: 503,
  });
}

beforeEach(() => {
  notifyFailure.mockReset();
  closeProviderFailureDetails();
  resetProviderReachability();
  resetProviderFailureToastThrottle();
});

describe('reportBackgroundProviderFailure', () => {
  it('marks the provider unreachable and toasts once inside the window', () => {
    reportBackgroundProviderFailure({
      providerId: 'provider-a',
      providerName: 'Provider A',
      error: serverFailure(),
      now: 1_000,
    });
    reportBackgroundProviderFailure({
      providerId: 'provider-a',
      providerName: 'Provider A',
      error: serverFailure(),
      now: 1_000 + PROVIDER_FAILURE_TOAST_WINDOW_MS - 1,
    });

    expect(notifyFailure).toHaveBeenCalledTimes(1);
    expect(getProviderUnreachable('provider-a')?.cause).toBe('server');
    const toast = notifyFailure.mock.calls[0]?.[0] as {
      message: string;
      action: { label: string; onClick: () => void };
    };
    expect(toast.message).toBe('Provider A is unreachable. The source had a problem.');
    expect(toast.message).not.toContain('secret');
    expect(toast.action.label).toBe('Details');
  });

  it('Given the window has passed, Then the next failure toasts again', () => {
    reportBackgroundProviderFailure({
      providerId: 'provider-a',
      providerName: 'Provider A',
      error: serverFailure(),
      now: 0,
    });
    reportBackgroundProviderFailure({
      providerId: 'provider-a',
      providerName: 'Provider A',
      error: serverFailure(),
      now: PROVIDER_FAILURE_TOAST_WINDOW_MS,
    });

    expect(notifyFailure).toHaveBeenCalledTimes(2);
  });

  it('Given Details is opened, Then it carries only the redacted summary', () => {
    reportBackgroundProviderFailure({
      providerId: 'provider-a',
      providerName: 'Provider A',
      error: serverFailure(),
      now: 0,
    });
    const toast = notifyFailure.mock.calls[0]?.[0] as { action: { onClick: () => void } };
    toast.action.onClick();

    expect(getProviderFailureDetailsSnapshot()).toEqual({
      providerName: 'Provider A',
      message: 'The source had a problem.',
      details: 'Cause: server error · Code: provider-unavailable · Status: 503',
    });
    expect(getProviderFailureDetailsSnapshot()?.details).not.toContain('secret');
  });

  it('Given a non-network failure, Then it neither marks nor toasts', () => {
    reportBackgroundProviderFailure({
      providerId: 'provider-a',
      providerName: 'Provider A',
      error: Object.assign(new Error('missing'), { status: 404 }),
      now: 0,
    });

    expect(notifyFailure).not.toHaveBeenCalled();
    expect(getProviderUnreachable('provider-a')).toBeUndefined();
  });
});
