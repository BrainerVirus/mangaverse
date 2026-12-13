// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  describeProviderFailure,
  isProviderNetworkFailure,
  providerCallError,
  type ProviderFailure,
} from '../provider-failure.js';

function dnsFailure(hostname: unknown, depth = 0): Error {
  const signal = {
    code: 'network.dns-failed',
    message: 'getaddrinfo ENOTFOUND secret-host.example',
    details: hostname === undefined ? undefined : { dnsHostname: hostname },
  };
  let error: unknown = signal;
  for (let index = 0; index < depth; index += 1) {
    error = new Error('fetch failed', { cause: error });
  }
  return error instanceof Error ? error : new Error('fetch failed', { cause: error });
}

describe('describeProviderFailure', () => {
  it('an unexpected error uses the fallback message and a redacted details line', () => {
    const failure = describeProviderFailure(
      new Error('socket exploded at https://secret.example/x'),
    );

    expect(failure.kind).toBe('unexpected');
    expect(failure.message).toBe('Something went wrong. Try again.');
    expect(failure).not.toHaveProperty('networkCause');
    expect(failure).not.toHaveProperty('dnsHostname');
    expect(failure.details).toContain('Code: unexpected');
    expect(failure.details).not.toContain('secret.example');
  });

  it('a caller fallback replaces the default unexpected message', () => {
    expect(describeProviderFailure(new Error('boom'), 'Custom fallback.').message).toBe(
      'Custom fallback.',
    );
  });

  it('a non-error failure still classifies instead of throwing', () => {
    const failure = describeProviderFailure('plain string failure');

    expect(failure.kind).toBe('unexpected');
    expect(failure.message).toBe('Something went wrong. Try again.');
  });

  it('a DNS-coded failure surfaces its cause and the recorded resolver hostname', () => {
    const failure = describeProviderFailure(dnsFailure('resolver.example'));

    expect(failure.networkCause).toBe('dns');
    expect(failure.dnsHostname).toBe('resolver.example');
    expect(failure.details).toContain('Cause: dns');
    expect(failure.details).not.toContain('secret-host.example');
  });

  it('finds the DNS signal through wrapped causes within the depth budget', () => {
    const failure = describeProviderFailure(dnsFailure('deep.example', 3));

    expect(failure.networkCause).toBe('dns');
    expect(failure.dnsHostname).toBe('deep.example');
  });

  it('a DNS failure without a recorded hostname reports no hostname', () => {
    const failure = describeProviderFailure(dnsFailure(undefined));

    expect(failure.networkCause).toBe('dns');
    expect(failure).not.toHaveProperty('dnsHostname');
  });

  it('a non-string hostname detail is not surfaced', () => {
    const failure = describeProviderFailure(dnsFailure(42));

    expect(failure.networkCause).toBe('dns');
    expect(failure).not.toHaveProperty('dnsHostname');
  });

  it('a DNS signal buried past the depth budget is not surfaced as a hostname', () => {
    const failure = describeProviderFailure(dnsFailure('too-deep.example', 6));

    expect(failure).not.toHaveProperty('dnsHostname');
  });
});

describe('isProviderNetworkFailure', () => {
  const failure = (overrides: Partial<ProviderFailure>): ProviderFailure => ({
    kind: 'unexpected',
    message: 'x',
    details: 'x',
    ...overrides,
  });

  it.each(['provider-unavailable', 'offline', 'rate-limited'] as const)(
    '%s with a network cause is a network failure',
    (kind) => {
      expect(isProviderNetworkFailure(failure({ kind, networkCause: 'dns' }))).toBe(true);
    },
  );

  it.each(['provider-unavailable', 'offline', 'rate-limited'] as const)(
    '%s without a network cause is not a network failure',
    (kind) => {
      expect(isProviderNetworkFailure(failure({ kind }))).toBe(false);
    },
  );

  it('other kinds are never network failures even with a cause recorded', () => {
    expect(isProviderNetworkFailure(failure({ kind: 'not-found', networkCause: 'dns' }))).toBe(
      false,
    );
    expect(isProviderNetworkFailure(failure({ kind: 'database', networkCause: 'dns' }))).toBe(
      false,
    );
    expect(isProviderNetworkFailure(failure({ kind: 'unexpected' }))).toBe(false);
  });
});

describe('providerCallError', () => {
  it('rewraps with the provider id, the original as cause, and a normalized message', () => {
    const original = new Error('fetch failed for https://secret.example/token=abc');
    const wrapped = providerCallError(original, 'fake-provider');

    expect(wrapped).toBeInstanceOf(Error);
    expect(wrapped.cause).toBe(original);
    expect(wrapped).toMatchObject({ providerId: 'fake-provider' });
    expect(wrapped.message).not.toContain('secret.example');
    expect(wrapped.message.length).toBeGreaterThan(0);
  });

  it('an abort DOMException normalizes to the aborted copy', () => {
    const wrapped = providerCallError(
      new DOMException('The operation was aborted.', 'AbortError'),
      'fake',
    );

    expect(wrapped.message).toBe('Request was aborted.');
    expect(wrapped).toMatchObject({ providerId: 'fake' });
  });

  it('a typed provider error keeps its code-shaped message', () => {
    const wrapped = providerCallError(
      { code: 'provider.not_found', message: 'No such title upstream.', providerId: 'fake' },
      'fake',
    );

    expect(wrapped.message).toBe('No such title upstream.');
    expect(wrapped.cause).toEqual(expect.objectContaining({ code: 'provider.not_found' }));
  });
});
