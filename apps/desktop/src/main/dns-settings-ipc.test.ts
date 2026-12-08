import { expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebFrameMain } from 'electron';
import { PLATFORM_IPC } from '@app/platform';
import { createDnsController } from './dns-settings.js';
import { registerDnsIpc } from './dns-settings-ipc.js';
import type { ResolveHost } from './dns-resolver.js';
import { createProviderAllowlist } from './provider-allowlist.js';

const TARGET = { providerId: 'provider', hostname: 'source.example' };

function setup(trusted: boolean) {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const resolveHost = vi.fn<ResolveHost>(async () => ({
    endpoints: [{ address: '93.184.216.34' }],
  }));
  const configure = vi.fn<Parameters<typeof createDnsController>[0]['configure']>();
  const dns = createDnsController({ configure, resolveHost, onState: () => undefined });
  const allowlist = createProviderAllowlist();
  allowlist.replaceAll([{ providerId: 'provider', domains: ['source.example'] }]);
  const isTrustedFrame = (frame: WebFrameMain | null): frame is WebFrameMain =>
    trusted && frame !== null;
  registerDnsIpc({
    ipcMain: { handle: (channel, handler) => void handlers.set(channel, handler) },
    isTrustedFrame,
    dns,
    allowlist,
  });
  return {
    configure,
    resolveHost,
    call: (channel: string, ...args: unknown[]) =>
      Promise.resolve(
        handlers.get(channel)!({ senderFrame: trusted ? {} : null } as IpcMainInvokeEvent, ...args),
      ),
  };
}

it('denies DNS changes and trials from outside the owned app frame', async () => {
  const { call, configure, resolveHost } = setup(false);
  expect(await call(PLATFORM_IPC.NETWORK_DNS_SET, { dnsResolver: 'cloudflare' })).toMatchObject({
    ok: false,
  });
  expect(await call(PLATFORM_IPC.NETWORK_DNS_TRY_CLOUDFLARE, TARGET)).toMatchObject({ ok: false });
  expect(configure).toHaveBeenCalledOnce(); // Bootstrap default only.
  expect(resolveHost).not.toHaveBeenCalled();
});

it('authorizes a DNS trial only for a registered provider hostname', async () => {
  const { call, resolveHost } = setup(true);
  expect(
    await call(PLATFORM_IPC.NETWORK_DNS_TRY_CLOUDFLARE, {
      ...TARGET,
      hostname: 'unregistered.example',
    }),
  ).toMatchObject({ ok: false });
  expect(resolveHost).not.toHaveBeenCalled();
  expect(await call(PLATFORM_IPC.NETWORK_DNS_TRY_CLOUDFLARE, TARGET)).toEqual({
    ok: true,
    value: true,
  });
  expect(resolveHost).toHaveBeenCalledExactlyOnceWith('source.example', {
    cacheUsage: 'disallowed',
  });
});

it('rejects an invalid custom endpoint without configuring Electron', async () => {
  const { call, configure } = setup(true);
  expect(
    await call(PLATFORM_IPC.NETWORK_DNS_SET, {
      dnsResolver: 'custom',
      dnsCustomUrl: 'http://resolver.example/dns-query',
    }),
  ).toMatchObject({ ok: false });
  expect(configure).toHaveBeenCalledOnce();
});
