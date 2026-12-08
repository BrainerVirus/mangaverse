import { describe, expect, it, vi } from 'vitest';
import type { ConnectionProbeResult } from '@app/shared';
import type { RequestHop } from './main-process-fetch.js';
import { probeNetworkTarget, type NetworkProbeDeps } from './network-probe.js';
import { createProviderAllowlist } from './provider-allowlist.js';

function allowlistWith(domains: readonly string[]) {
  const allowlist = createProviderAllowlist();
  allowlist.replaceAll([{ providerId: 'mangadex', domains }]);
  return allowlist;
}

function deps(requestHop: RequestHop, overrides: Partial<NetworkProbeDeps> = {}): NetworkProbeDeps {
  return {
    allowlist: allowlistWith(['api.mangadex.org', '*.mangadex.network']),
    transport: {
      resolveHostAddresses: async () => ['93.184.216.34'],
      requestHop,
    },
    isOnline: () => true,
    ...overrides,
  };
}

function reply(status: number): RequestHop {
  return vi.fn<RequestHop>(async (request) => ({
    kind: 'response' as const,
    status,
    headers: {},
    body: Buffer.alloc(0),
    finalUrl: request.url.toString(),
  }));
}

function failure(code: string): RequestHop {
  return vi.fn<RequestHop>(async () => {
    throw Object.assign(new Error('transport failed'), { code });
  });
}

async function outcome(
  target: string,
  requestHop: RequestHop,
  overrides: Partial<NetworkProbeDeps> = {},
): Promise<ConnectionProbeResult> {
  const result = await probeNetworkTarget(target, deps(requestHop, overrides));
  expect(result.ok).toBe(true);
  return (result as { value: ConnectionProbeResult }).value;
}

describe('probeNetworkTarget', () => {
  it('Given the neutral control, Then it probes example.com through the allowlist policy', async () => {
    const hop = reply(200);

    await expect(outcome('neutral', hop)).resolves.toMatchObject({ outcome: 'reachable' });
    expect(vi.mocked(hop).mock.calls[0]?.[0]?.url.toString()).toBe('https://example.com/');
    expect(vi.mocked(hop).mock.calls[0]?.[0]).toMatchObject({ readBody: false });
  });

  it('Given a registered provider, Then it probes its first concrete declared host', async () => {
    const hop = reply(204);

    await expect(outcome('mangadex', hop)).resolves.toMatchObject({ outcome: 'reachable' });
    expect(vi.mocked(hop).mock.calls[0]?.[0]?.url.toString()).toBe('https://api.mangadex.org/');
  });

  it('Given an offline device, Then no lookup or hop runs', async () => {
    const hop = reply(200);
    const resolveHostAddresses = vi.fn<(hostname: string) => Promise<readonly string[]>>(
      async () => ['93.184.216.34'],
    );

    const value = await outcome('neutral', hop, {
      isOnline: () => false,
      transport: { resolveHostAddresses, requestHop: hop },
    });

    expect(value).toEqual({ outcome: 'offline', cause: 'offline' });
    expect(resolveHostAddresses).not.toHaveBeenCalled();
    expect(hop).not.toHaveBeenCalled();
  });

  it('Given an unregistered provider, Then it refuses without a request', async () => {
    const hop = reply(200);
    const result = await probeNetworkTarget('unknown', deps(hop));

    expect(result.ok).toBe(false);
    expect(hop).not.toHaveBeenCalled();
  });

  it.each([
    ['ENOTFOUND', { outcome: 'unreachable', cause: 'dns' }],
    ['ECONNREFUSED', { outcome: 'unreachable', cause: 'refused' }],
    ['ECONNRESET', { outcome: 'unreachable', cause: 'reset' }],
    ['CERT_HAS_EXPIRED', { outcome: 'unreachable', cause: 'tls' }],
    ['ETIMEDOUT', { outcome: 'unreachable', cause: 'timeout' }],
  ])('Given %s, Then the probe reports the mapped cause', async (code, expected) => {
    await expect(outcome('mangadex', failure(code))).resolves.toMatchObject(expected);
  });

  it('Given a 403, Then the site is refusing, not unreachable', async () => {
    await expect(outcome('mangadex', reply(403))).resolves.toMatchObject({
      outcome: 'refused',
      cause: 'blocked',
    });
  });

  it('Given a 429, Then the site is rate limiting', async () => {
    await expect(outcome('mangadex', reply(429))).resolves.toMatchObject({
      outcome: 'refused',
      cause: 'rate-limited',
    });
  });

  it('Given any other status, Then the site answered and is reachable', async () => {
    await expect(outcome('mangadex', reply(500))).resolves.toMatchObject({ outcome: 'reachable' });
  });

  it('Given the transport blocks the address, Then the probe reports blocked', async () => {
    const hop = reply(200);
    const value = await outcome('mangadex', hop, {
      transport: {
        resolveHostAddresses: async () => ['127.0.0.1'],
        requestHop: hop,
      },
    });

    expect(value).toMatchObject({ outcome: 'blocked', cause: 'blocked' });
    expect(hop).not.toHaveBeenCalled();
  });

  it('reports the time the attempt took, never a URL', async () => {
    const value = await outcome('mangadex', reply(200));

    expect(value.latencyMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(value)).not.toContain('api.mangadex.org');
  });
});
