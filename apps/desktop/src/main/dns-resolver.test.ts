import { describe, expect, it, vi } from 'vitest';
import { createHostAddressResolver, type ResolveHost } from './dns-resolver.js';

function resolver(endpoints: readonly { address: string; family?: 'ipv4' | 'ipv6' | 'unspec' }[]) {
  return vi.fn<ResolveHost>(async () => ({ endpoints }));
}

describe('createHostAddressResolver', () => {
  it('maps Electron endpoints to addresses in order', async () => {
    const resolveHost = resolver([
      { address: '93.184.216.34', family: 'ipv4' },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 'ipv6' },
    ]);

    const resolveHostAddresses = createHostAddressResolver(resolveHost);

    await expect(resolveHostAddresses('example.com')).resolves.toEqual([
      '93.184.216.34',
      '2606:2800:220:1:248:1893:25c8:1946',
    ]);
    expect(resolveHost).toHaveBeenCalledExactlyOnceWith('example.com');
  });

  it('drops duplicate answers so a repeated endpoint is checked once', async () => {
    const resolveHostAddresses = createHostAddressResolver(
      resolver([
        { address: '93.184.216.34', family: 'ipv4' },
        { address: '93.184.216.34', family: 'ipv4' },
        { address: '93.184.216.35', family: 'ipv4' },
      ]),
    );

    await expect(resolveHostAddresses('example.com')).resolves.toEqual([
      '93.184.216.34',
      '93.184.216.35',
    ]);
  });

  it('drops an empty endpoint but keeps the rest', async () => {
    const resolveHostAddresses = createHostAddressResolver(
      resolver([
        { address: '', family: 'unspec' },
        { address: '93.184.216.34', family: 'ipv4' },
      ]),
    );

    await expect(resolveHostAddresses('example.com')).resolves.toEqual(['93.184.216.34']);
  });

  it('returns an empty list when the resolver has no endpoint', async () => {
    const resolveHostAddresses = createHostAddressResolver(resolver([]));

    await expect(resolveHostAddresses('empty.example')).resolves.toEqual([]);
  });

  it('propagates a resolver failure for the transport to type', async () => {
    const resolveHost = vi.fn<ResolveHost>(async () => {
      throw Object.assign(new Error('lookup failed'), { code: 'ENOTFOUND' });
    });

    await expect(createHostAddressResolver(resolveHost)('missing.example')).rejects.toMatchObject({
      code: 'ENOTFOUND',
    });
  });
});
