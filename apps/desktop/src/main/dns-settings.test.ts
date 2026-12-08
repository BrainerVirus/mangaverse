import { describe, expect, it, vi } from 'vitest';
import type { PlatformDnsState } from '@app/platform';
import { fetchNetworkResponse, type RequestHop } from './main-process-fetch.js';
import { createDnsController, type DnsOptions } from './dns-settings.js';
import type { ResolveHost } from './dns-resolver.js';

const publicAnswer = { endpoints: [{ address: '93.184.216.34' }] };
const off = { secureDnsMode: 'off', enableBuiltInResolver: false, secureDnsServers: [] };
const modes = [
  ['system', undefined],
  ['cloudflare', 'https://cloudflare-dns.com/dns-query'],
  ['google', 'https://dns.google/dns-query'],
  ['quad9', 'https://dns.quad9.net/dns-query'],
  ['custom', 'https://resolver.example/dns-query'],
] as const;

function setup(resolveHost: ResolveHost = async () => publicAnswer) {
  const configure = vi.fn<(options: DnsOptions) => void>();
  const onState = vi.fn<(state: PlatformDnsState) => void>();
  return { configure, onState, dns: createDnsController({ configure, resolveHost, onState }) };
}

describe('desktop DNS resolver', () => {
  it.each(modes)(
    'applies %s and refuses a private address before any provider connection',
    async (dnsResolver, server) => {
      const { configure, dns } = setup(async (hostname) =>
        hostname === 'provider.example'
          ? { endpoints: [...publicAnswer.endpoints, { address: '0:0:0:0:0:ffff:7f00:1' }] }
          : publicAnswer,
      );
      await dns.apply({ dnsResolver, dnsCustomUrl: dnsResolver === 'custom' ? server : '' });
      expect(configure).toHaveBeenLastCalledWith(
        server === undefined
          ? off
          : { secureDnsMode: 'secure', secureDnsServers: [server], enableBuiltInResolver: false },
      );
      const requestHop = vi.fn<RequestHop>();
      await expect(
        fetchNetworkResponse('https://provider.example/catalog', async () => true, {
          resolveHostAddresses: dns.lookup,
          requestHop,
        }),
      ).rejects.toMatchObject({ code: 'network.blocked-address' });
      expect(requestHop).not.toHaveBeenCalled();
    },
  );

  it('falls back to system DNS, reports it and retries resolution when DoH stops responding', async () => {
    let failing = false;
    let mode: DnsOptions['secureDnsMode'] = 'off';
    const onState = vi.fn<(state: PlatformDnsState) => void>();
    const dns = createDnsController({
      configure: (options) => {
        mode = options.secureDnsMode;
      },
      resolveHost: async () => {
        if (failing && mode === 'secure') throw new Error('unreachable');
        return publicAnswer;
      },
      onState,
    });
    await dns.apply({ dnsResolver: 'quad9', dnsCustomUrl: '' });
    failing = true;
    await expect(dns.lookup('provider.example')).resolves.toEqual(['93.184.216.34']);
    expect(mode).toBe('off');
    expect(onState).toHaveBeenLastCalledWith({ resolver: 'quad9', usingSystemFallback: true });
  });

  it('does not turn off DoH when only a source hostname has no DNS answer', async () => {
    const { configure, dns } = setup(async (hostname) => {
      if (hostname === 'provider.example') throw new Error('name not found');
      return publicAnswer;
    });
    await dns.apply({ dnsResolver: 'google', dnsCustomUrl: '' });
    await expect(dns.lookup('provider.example')).rejects.toThrow('name not found');
    expect(configure).toHaveBeenLastCalledWith(
      expect.objectContaining({ secureDnsMode: 'secure' }),
    );
  });

  it('reports system fallback when the stored resolver is already unreachable on launch', async () => {
    const { configure, onState, dns } = setup(async () => {
      throw new Error('unreachable');
    });
    await dns.apply({ dnsResolver: 'custom', dnsCustomUrl: 'https://offline.example/dns-query' });
    expect(configure.mock.calls.map(([options]) => options.secureDnsMode)).toEqual([
      'off',
      'secure',
      'off',
    ]);
    expect(onState).toHaveBeenLastCalledWith({ resolver: 'custom', usingSystemFallback: true });
  });

  it('tests the exact source without cached answers and restores the previous resolver on failure', async () => {
    const resolveHost = vi.fn<ResolveHost>(async (hostname) => {
      if (hostname === 'provider.example') throw new Error('name not found');
      return publicAnswer;
    });
    const { configure, dns } = setup(resolveHost);
    await dns.apply({ dnsResolver: 'google', dnsCustomUrl: '' });
    await expect(dns.tryCloudflare('provider.example')).resolves.toBe(false);
    expect(resolveHost).toHaveBeenLastCalledWith('provider.example', { cacheUsage: 'disallowed' });
    expect(configure.mock.calls.slice(-2).map(([options]) => options.secureDnsServers)).toEqual([
      ['https://cloudflare-dns.com/dns-query'],
      ['https://dns.google/dns-query'],
    ]);
    expect(dns.getState()).toEqual({ resolver: 'google', usingSystemFallback: false });
  });
});
