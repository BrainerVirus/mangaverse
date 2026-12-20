import { contextBridge, ipcRenderer } from 'electron';
import {
  NETWORK_DNS_STATE_IPC,
  PLATFORM_IPC,
  UPDATE_AVAILABLE_IPC,
  UPDATE_STATE_IPC,
  WINDOW_CHROME_IPC,
} from '@app/platform';
import type {
  DesktopPlatformBridge,
  PlatformDnsState,
  PlatformUpdateInfo,
  PlatformUpdateState,
  PlatformWindowChrome,
} from '@app/platform';

// Signal only: the trusted renderer consumes the URL once over the existing IPC.
ipcRenderer.on('mangaverse:install-pending', () => {
  window.dispatchEvent(new Event('mangaverse:install-pending'));
});

const bridge: DesktopPlatformBridge = {
  getCapabilities: () => ipcRenderer.invoke(PLATFORM_IPC.CAPABILITIES_GET),
  clipboardReadText: () => ipcRenderer.invoke(PLATFORM_IPC.CLIPBOARD_READ_TEXT),
  clipboardWriteText: (text: string) => ipcRenderer.invoke(PLATFORM_IPC.CLIPBOARD_WRITE_TEXT, text),
  fileOpenText: (options) => ipcRenderer.invoke(PLATFORM_IPC.FILE_OPEN_TEXT, options),
  fileSaveText: (options) => ipcRenderer.invoke(PLATFORM_IPC.FILE_SAVE_TEXT, options),
  fullscreenEnter: () => ipcRenderer.invoke(PLATFORM_IPC.FULLSCREEN_ENTER),
  fullscreenExit: () => ipcRenderer.invoke(PLATFORM_IPC.FULLSCREEN_EXIT),
  fullscreenIsActive: () => ipcRenderer.invoke(PLATFORM_IPC.FULLSCREEN_IS_ACTIVE),
  protocolGetPendingInstallUrl: () =>
    ipcRenderer.invoke(PLATFORM_IPC.PROTOCOL_GET_PENDING_INSTALL_URL),
  externalLinkOpen: (url: string) => ipcRenderer.invoke(PLATFORM_IPC.EXTERNAL_LINK_OPEN, url),
  secureStorageGet: (key: string) => ipcRenderer.invoke(PLATFORM_IPC.SECURE_STORAGE_GET, key),
  secureStorageSet: (key: string, value: string) =>
    ipcRenderer.invoke(PLATFORM_IPC.SECURE_STORAGE_SET, key, value),
  secureStorageDelete: (key: string) => ipcRenderer.invoke(PLATFORM_IPC.SECURE_STORAGE_DELETE, key),
  diagnosticsGetSnapshot: () => ipcRenderer.invoke(PLATFORM_IPC.DIAGNOSTICS_GET),
  localServiceGetInfo: () => ipcRenderer.invoke(PLATFORM_IPC.LOCAL_SERVICE_GET_INFO),
  networkFetchBytes: (url: string) => ipcRenderer.invoke(PLATFORM_IPC.NETWORK_FETCH_BYTES, url),
  networkProbe: (input) => ipcRenderer.invoke(PLATFORM_IPC.NETWORK_PROBE, input),
  clearanceHelperSetConfig: (settings) =>
    ipcRenderer.invoke(PLATFORM_IPC.CLEARANCE_HELPER_SET, settings),
  networkDns: {
    setResolver: (settings) => ipcRenderer.invoke(PLATFORM_IPC.NETWORK_DNS_SET, settings),
    tryCloudflare: (target) => ipcRenderer.invoke(PLATFORM_IPC.NETWORK_DNS_TRY_CLOUDFLARE, target),
    getState: () => ipcRenderer.invoke(PLATFORM_IPC.NETWORK_DNS_GET_STATE),
    onState: (listener) => {
      const wrapped = (_event: unknown, state: PlatformDnsState) => listener(state);
      ipcRenderer.on(NETWORK_DNS_STATE_IPC, wrapped);
      return () => ipcRenderer.removeListener(NETWORK_DNS_STATE_IPC, wrapped);
    },
  },
  providerNetworkReplace: (providers, revision) =>
    ipcRenderer.invoke(PLATFORM_IPC.PROVIDER_NETWORK_REPLACE, { providers, revision }),
  providerNetworkRevoke: (providerId, revision) =>
    ipcRenderer.invoke(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, { providerId, revision }),
  providerNetworkNextRevision: () =>
    ipcRenderer.invoke(PLATFORM_IPC.PROVIDER_NETWORK_NEXT_REVISION),
  providerNetworkRequest: (input) =>
    ipcRenderer.invoke(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, input),
  providerNetworkStore: (input) => ipcRenderer.invoke(PLATFORM_IPC.PROVIDER_NETWORK_STORE, input),
  providerNetworkStoreUserInitiated: (input) =>
    ipcRenderer.invoke(PLATFORM_IPC.PROVIDER_NETWORK_STORE_USER_INITIATED, input),
  pageStorePut: (key: string, data: ArrayBuffer, mimeType: string) =>
    ipcRenderer.invoke(PLATFORM_IPC.PAGE_STORE_PUT, key, data, mimeType),
  pageStoreUrl: (key: string) => ipcRenderer.invoke(PLATFORM_IPC.PAGE_STORE_URL, key),
  pageStoreVerify: (key: string) => ipcRenderer.invoke(PLATFORM_IPC.PAGE_STORE_VERIFY, key),
  pageStoreDelete: (key: string) => ipcRenderer.invoke(PLATFORM_IPC.PAGE_STORE_DELETE, key),
  pageStoreListKeys: () => ipcRenderer.invoke(PLATFORM_IPC.PAGE_STORE_LIST_KEYS),
  rendererImportState: () => ipcRenderer.invoke(PLATFORM_IPC.RENDERER_IMPORT_STATE),
  rendererImportComplete: (report) =>
    ipcRenderer.invoke(PLATFORM_IPC.RENDERER_IMPORT_COMPLETE, report),
  updateSetReaderActive: (active: boolean) =>
    ipcRenderer.invoke(PLATFORM_IPC.UPDATE_SET_READER_ACTIVE, active),
  updateInstall: () => ipcRenderer.invoke(PLATFORM_IPC.UPDATE_INSTALL),
  updateDismiss: () => ipcRenderer.invoke(PLATFORM_IPC.UPDATE_DISMISS),
  updateGetState: () => ipcRenderer.invoke(PLATFORM_IPC.UPDATE_GET_STATE),
  updateCheckNow: () => ipcRenderer.invoke(PLATFORM_IPC.UPDATE_CHECK_NOW),
  onUpdateState: (listener: (state: PlatformUpdateState) => void) => {
    const wrapped = (_event: unknown, state: PlatformUpdateState) => listener(state);
    ipcRenderer.on(UPDATE_STATE_IPC, wrapped);
    return () => {
      ipcRenderer.removeListener(UPDATE_STATE_IPC, wrapped);
    };
  },
  windowChromeGet: () => ipcRenderer.invoke(PLATFORM_IPC.WINDOW_CHROME_GET),
  windowSetTitleBarColors: (color: string, symbolColor: string) =>
    ipcRenderer.invoke(PLATFORM_IPC.WINDOW_SET_TITLE_BAR_COLORS, color, symbolColor),
  onWindowChrome: (listener: (chrome: PlatformWindowChrome) => void) => {
    const wrapped = (_event: unknown, chrome: PlatformWindowChrome) => listener(chrome);
    ipcRenderer.on(WINDOW_CHROME_IPC, wrapped);
    return () => {
      ipcRenderer.removeListener(WINDOW_CHROME_IPC, wrapped);
    };
  },
  onUpdateAvailable: (listener: (info: PlatformUpdateInfo) => void) => {
    const wrapped = (_event: unknown, info: PlatformUpdateInfo) => listener(info);
    ipcRenderer.on(UPDATE_AVAILABLE_IPC, wrapped);
    return () => {
      ipcRenderer.removeListener(UPDATE_AVAILABLE_IPC, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld('mangaversePlatform', bridge);
