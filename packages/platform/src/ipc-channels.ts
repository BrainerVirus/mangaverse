/** IPC channel names shared between Electron main and preload. */
export const PLATFORM_IPC = {
  CAPABILITIES_GET: 'platform:capabilities:get',
  CLIPBOARD_READ_TEXT: 'platform:clipboard:read-text',
  CLIPBOARD_WRITE_TEXT: 'platform:clipboard:write-text',
  FILE_OPEN_TEXT: 'platform:file:open-text',
  FILE_SAVE_TEXT: 'platform:file:save-text',
  FULLSCREEN_ENTER: 'platform:fullscreen:enter',
  FULLSCREEN_EXIT: 'platform:fullscreen:exit',
  FULLSCREEN_IS_ACTIVE: 'platform:fullscreen:is-active',
  EXTERNAL_LINK_OPEN: 'platform:external-link:open',
  PROTOCOL_GET_PENDING_INSTALL_URL: 'platform:protocol:get-pending-install-url',
  SECURE_STORAGE_GET: 'platform:secure-storage:get',
  SECURE_STORAGE_SET: 'platform:secure-storage:set',
  SECURE_STORAGE_DELETE: 'platform:secure-storage:delete',
  DIAGNOSTICS_GET: 'platform:diagnostics:get',
  LOCAL_SERVICE_GET_INFO: 'platform:local-service:get-info',
  NETWORK_FETCH_BYTES: 'platform:network:fetch-bytes',
  NETWORK_DNS_SET: 'platform:network:dns:set',
  NETWORK_DNS_TRY_CLOUDFLARE: 'platform:network:dns:try-cloudflare',
  NETWORK_DNS_GET_STATE: 'platform:network:dns:get-state',
  CLEARANCE_HELPER_SET: 'platform:clearance-helper:set',
  NETWORK_PROBE: 'platform:network:probe',
  PROVIDER_NETWORK_REPLACE: 'platform:provider-network:replace',
  PROVIDER_NETWORK_REVOKE: 'platform:provider-network:revoke',
  PROVIDER_NETWORK_NEXT_REVISION: 'platform:provider-network:next-revision',
  PROVIDER_NETWORK_REQUEST: 'platform:provider-network:request',
  PROVIDER_NETWORK_STORE: 'platform:provider-network:store',
  PROVIDER_NETWORK_STORE_USER_INITIATED: 'platform:provider-network:store-user-initiated',
  PAGE_STORE_PUT: 'platform:page-store:put',
  PAGE_STORE_URL: 'platform:page-store:url',
  PAGE_STORE_VERIFY: 'platform:page-store:verify',
  PAGE_STORE_DELETE: 'platform:page-store:delete',
  PAGE_STORE_LIST_KEYS: 'platform:page-store:list-keys',
  RENDERER_IMPORT_STATE: 'platform:renderer-import:state',
  RENDERER_IMPORT_COMPLETE: 'platform:renderer-import:complete',
  UPDATE_SET_READER_ACTIVE: 'platform:update:set-reader-active',
  UPDATE_INSTALL: 'platform:update:install',
  UPDATE_DISMISS: 'platform:update:dismiss',
  UPDATE_GET_STATE: 'platform:update:get-state',
  UPDATE_CHECK_NOW: 'platform:update:check-now',
  WINDOW_CHROME_GET: 'platform:window-chrome:get',
  WINDOW_SET_TITLE_BAR_COLORS: 'platform:window-chrome:set-title-bar-colors',
} as const;

/**
 * Main tells the renderer an update is ready to install. This is a main→renderer event, not a
 * request, so it stays outside `PlatformIpcChannel`.
 */
export const UPDATE_AVAILABLE_IPC = 'platform:update:available' as const;

/** Main→renderer: the update state changed. Also an event, so also outside `PlatformIpcChannel`. */
export const UPDATE_STATE_IPC = 'platform:update:state' as const;

/** Main→renderer: the selected resolver was applied or fell back to system DNS. */
export const NETWORK_DNS_STATE_IPC = 'platform:network:dns:state' as const;

/** Main→renderer: the window entered or left fullscreen. An event, so outside `PlatformIpcChannel`. */
export const WINDOW_CHROME_IPC = 'platform:window-chrome:changed' as const;

export type PlatformIpcChannel = (typeof PLATFORM_IPC)[keyof typeof PLATFORM_IPC];
