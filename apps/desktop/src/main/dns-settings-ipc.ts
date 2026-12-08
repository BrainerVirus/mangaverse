import {
  PLATFORM_IPC,
  platformInvalidUrl,
  platformIpcRequestSchema,
  platformPermissionDenied,
  platformUnexpected,
  type PlatformIpcRequest,
} from '@app/platform';
import { err, ok, type AppResult } from '@app/shared';
import type { IpcMain, WebFrameMain } from 'electron';
import type { createDnsController } from './dns-settings.js';
import { toIpcAppResult } from './platform-ipc.js';
import type { ProviderAllowlist } from './provider-allowlist.js';

export const DNS_CHANNELS = [
  PLATFORM_IPC.NETWORK_DNS_SET,
  PLATFORM_IPC.NETWORK_DNS_GET_STATE,
  PLATFORM_IPC.NETWORK_DNS_TRY_CLOUDFLARE,
] as const;

export function registerDnsIpc({
  ipcMain,
  isTrustedFrame,
  dns,
  allowlist,
}: {
  ipcMain: {
    handle: (
      channel: string,
      handler: (
        event: Pick<Parameters<Parameters<IpcMain['handle']>[1]>[0], 'senderFrame'>,
        ...args: unknown[]
      ) => unknown,
    ) => void;
  };
  isTrustedFrame: (frame: WebFrameMain | null) => frame is WebFrameMain;
  dns: ReturnType<typeof createDnsController>;
  allowlist: ProviderAllowlist;
}) {
  async function run(request: PlatformIpcRequest): Promise<AppResult<unknown>> {
    switch (request.channel) {
      case PLATFORM_IPC.NETWORK_DNS_SET:
        return ok(await dns.apply(request.args[0]));
      case PLATFORM_IPC.NETWORK_DNS_GET_STATE:
        return ok(dns.getState());
      case PLATFORM_IPC.NETWORK_DNS_TRY_CLOUDFLARE: {
        const [{ providerId, hostname }] = request.args;
        if (!allowlist.allowsUrl(providerId, `https://${hostname}/`)) {
          return err(platformPermissionDenied('This provider may not resolve that hostname.'));
        }
        return ok(await dns.tryCloudflare(hostname));
      }
      default:
        return err(platformInvalidUrl('Invalid DNS request.'));
    }
  }

  for (const channel of DNS_CHANNELS) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedFrame(event.senderFrame)) {
        return err(platformPermissionDenied('This frame may not configure DNS.'));
      }
      const request = platformIpcRequestSchema.safeParse({ channel, args });
      if (!request.success) return err(platformInvalidUrl('Invalid DNS request.'));
      return run(request.data).then(toIpcAppResult, () =>
        err(platformUnexpected('Could not configure desktop DNS.')),
      );
    });
  }
}
