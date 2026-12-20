import {
  PLATFORM_IPC,
  platformInvalidUrl,
  platformIpcRequestSchema,
  platformPermissionDenied,
  platformUnexpected,
  type PlatformIpcRequest,
} from '@app/platform';
import { err, type AppResult } from '@app/shared';
import type { IpcMain, WebFrameMain } from 'electron';

import type { ProviderClearanceSettingsController } from './provider-clearance-settings.js';
import { toIpcAppResult } from './platform-ipc.js';

const CLEARANCE_HELPER_CHANNELS = [PLATFORM_IPC.CLEARANCE_HELPER_SET] as const;

export function registerClearanceHelperIpc({
  ipcMain,
  isTrustedFrame,
  controller,
}: {
  ipcMain: Pick<IpcMain, 'handle'>;
  isTrustedFrame: (frame: WebFrameMain | null) => frame is WebFrameMain;
  controller: ProviderClearanceSettingsController;
}): void {
  async function run(request: PlatformIpcRequest): Promise<AppResult<unknown>> {
    switch (request.channel) {
      case PLATFORM_IPC.CLEARANCE_HELPER_SET:
        return controller.apply(request.args[0]);
      default:
        return err(platformInvalidUrl('Invalid clearance helper request.'));
    }
  }

  for (const channel of CLEARANCE_HELPER_CHANNELS) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedFrame(event.senderFrame)) {
        return err(platformPermissionDenied('This frame may not configure the clearance helper.'));
      }
      const request = platformIpcRequestSchema.safeParse({ channel, args });
      if (!request.success) return err(platformInvalidUrl('Invalid clearance helper request.'));
      return run(request.data).then(toIpcAppResult, () =>
        err(platformUnexpected('Could not configure the clearance helper.')),
      );
    });
  }
}
