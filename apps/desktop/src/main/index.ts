import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  MessageChannelMain,
  nativeImage,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  utilityProcess,
} from 'electron';
import { hidesApplicationMenu } from './application-menu.js';
import { createAuthVault } from './auth-vault.js';
import {
  detectElectronCapabilities,
  isSafeExternalUrl,
  NETWORK_DNS_STATE_IPC,
  type PlatformCapabilities,
} from '@app/platform';
import {
  APP_ORIGIN,
  APP_SCHEME,
  APP_SCHEME_PRIVILEGES,
  createAppProtocolHandler,
} from './app-protocol.js';
import {
  createInstallProtocolStore,
  ingestArgvForInstallUrls,
  registerInstallProtocolAppEvents,
} from './protocol-handoff.js';
import { createTrustedFrameCheck, registerDataHostIpc, superviseDataHost } from './data-host.js';
import { createDnsController } from './dns-settings.js';
import { registerDnsIpc } from './dns-settings-ipc.js';
import { createOwnedWindows } from './owned-windows.js';
import { registerPlatformIpc } from './platform-ipc.js';
import { createProviderAllowlist } from './provider-allowlist.js';
import { registerProviderNetworkIpc } from './provider-network-ipc.js';
import {
  createElectronClearanceSolver,
  createElectronClearanceWindowFactory,
} from './provider-clearance-window.js';
import { createProviderClearanceSettings } from './provider-clearance-settings.js';
import { registerClearanceHelperIpc } from './provider-clearance-helper-ipc.js';
import { createElectronProviderPartitions } from './provider-partitions.js';
import { createProviderSessionStore } from './provider-session-store.js';
import { createFixtureTransport } from './provider-network-fixture.js';
import {
  createPageProtocolHandler,
  createPageStore,
  PAGE_SCHEME,
  PAGE_SCHEME_PRIVILEGES,
} from './page-store.js';
import { resizePageForDisplay } from './page-display.js';
import { registerPageStoreIpc } from './page-store-ipc.js';
import { createRendererImportStore, registerRendererImportIpc } from './renderer-import.js';
import { createSecureStorageModel, createSecureStorageProbe } from './secure-storage.js';
import { quietLog, registerAutoUpdate } from './updater.js';
import { createScriptUpdater, hasScriptInstall } from './script-updater.js';
import {
  buildContentSecurityPolicy,
  PAGE_CONTENT_SECURITY_POLICY,
  RECIPE_WORKER_CONTENT_SECURITY_POLICY,
  registerDevContentSecurityPolicy,
} from './content-security-policy.js';
import {
  createClearanceNavigationRegistry,
  registerNavigationGuards,
  registerPermissionPolicy,
} from './window-security.js';
import { windowChromeOptions } from './window-chrome.js';
import { registerWindowChromeIpc, watchWindowChrome } from './window-chrome-ipc.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Production loads the static client shell from app://app; nothing listens on a port.
const PRODUCTION_RENDERER_URL = `${APP_ORIGIN}/`;

let mainWindow: BrowserWindow | null = null;
/**
 * Windows this process constructed: only their main frames reach the data host. `createWindow`
 * registers each one where it builds it; there is no app-wide window event, so a window
 * Chromium opens (a popup, with or without an opener) is never owned.
 */
const ownedWindows = createOwnedWindows();

// Must run before app ready: a standard, secure scheme gets an origin, `'self'` and fetch.
protocol.registerSchemesAsPrivileged([APP_SCHEME_PRIVILEGES, PAGE_SCHEME_PRIVILEGES]);

const installProtocolStore = createInstallProtocolStore(() => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  mainWindow.webContents.send('mangaverse:install-pending');
});
registerInstallProtocolAppEvents({ app, store: installProtocolStore });

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

// The Express health/diagnostics server is gone (spec 04 X6): nothing used its HTTP, and the
// renderer reads diagnostics over IPC. The IPC channel stays and reports it as not running.
const LOCAL_SERVICE_INFO = { running: false, host: null, port: null } as const;

function registerAppProtocol() {
  const handler = createAppProtocolHandler({
    root: join(__dirname, '../renderer'),
    contentSecurityPolicy: buildContentSecurityPolicy(false),
    workerContentSecurityPolicy: RECIPE_WORKER_CONTENT_SECURITY_POLICY,
  });
  session.defaultSession.protocol.handle(APP_SCHEME, handler);
}

/** The origins whose main frames are the app: the dev server in dev, app://app otherwise. */
function appOrigins(): readonly string[] {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  // An unparseable dev URL allows no origin rather than throwing at startup.
  const devOrigin = devUrl ? URL.parse(devUrl)?.origin : undefined;
  return devUrl ? [devOrigin].filter((origin) => origin !== undefined) : [APP_ORIGIN];
}

const ownedMainFrames = () => ownedWindows.mainFrames();

// Every web contents (the main window, a popup Chromium makes, DevTools) is guarded: a
// navigation off the app origin is cancelled, http(s) links go to the browser, <webview> is
// refused. This does not own windows (`ownedWindows` stays explicit); it only restricts them.
// Only main-owned clearance windows registered in `clearanceNavigation` may navigate to
// their provider's declared https hosts; all other contents keep the app-only policy.
const clearanceNavigation = createClearanceNavigationRegistry();
registerNavigationGuards(app, {
  appOrigins: appOrigins(),
  isSafeExternalUrl,
  allowDevTools: process.env.VITE_DEV_SERVER_URL !== undefined,
  openExternal: (url) => void shell.openExternal(url),
  clearancePolicyFor: (contents) => clearanceNavigation.policyFor(contents),
});

/**
 * Cached pages live as files under the profile (spec 04 X5, X13). The renderer writes and
 * deletes them over authorized IPC and reads them only through page://, by opaque id.
 */
function registerPageStore(
  isTrustedFrame: ReturnType<typeof createTrustedFrameCheck>,
): ReturnType<typeof createPageStore> {
  const store = createPageStore(join(app.getPath('userData'), 'pages'));
  session.defaultSession.protocol.handle(
    PAGE_SCHEME,
    createPageProtocolHandler({
      store,
      allowedOrigins: appOrigins(),
      contentSecurityPolicy: PAGE_CONTENT_SECURITY_POLICY,
      resizeForDisplay: (bytes, mimeType, maxEdge) =>
        resizePageForDisplay(nativeImage, bytes, mimeType, maxEdge),
    }),
  );
  registerPageStoreIpc({ ipcMain, store, isTrustedFrame });
  return store;
}

function buildCapabilities(secureStorage: boolean): PlatformCapabilities {
  return detectElectronCapabilities({ secureStorage });
}

function createWindow(url: string) {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    show: false,
    ...windowChromeOptions(process.platform),
  });
  mainWindow = window;
  ownedWindows.own(window);
  watchWindowChrome(window, process.platform);

  window.once('ready-to-show', () => {
    window.show();
  });

  void window.loadURL(url);

  if (process.env.VITE_DEV_SERVER_URL) {
    window.webContents.openDevTools();
  }

  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });

  window.webContents.setWindowOpenHandler(({ url: target }: { url: string }) => {
    if (isSafeExternalUrl(target)) {
      void shell.openExternal(target);
    }
    return { action: 'deny' };
  });
}

/** The global the Electron E2E calls to have main build an extra owned window. */
const E2E_OPEN_WINDOW_HOOK = '__mangaverseE2EOpenWindow';

// Test-only: the data host trusts only windows `createWindow` built, so a spec that needs a
// second window cannot construct one itself. An unpackaged build exposes `createWindow` on
// `globalThis` for that; a packaged app defines nothing, so there is no way to open an owned
// window from outside. It is no IPC channel and no popup allowance: popups stay denied.
if (!app.isPackaged) {
  Object.defineProperty(globalThis, E2E_OPEN_WINDOW_HOOK, { value: createWindow });
}

/**
 * Starts the data host's utility process; the database lives in the profile directory. A host
 * that dies is restarted and every window that had connected gets a port to the new one.
 */
function startDataHost(isTrustedFrame: ReturnType<typeof createTrustedFrameCheck>) {
  const databasePath = join(app.getPath('userData'), 'mangaverse.sqlite');
  const vault = createAuthVault(app.getPath('userData'), safeStorage);
  const supervisor = superviseDataHost({
    fork: () => {
      const child = utilityProcess.fork(
        fileURLToPath(new URL('./data-host-process.js', import.meta.url)),
        [],
        {
          serviceName: 'MangaVerse data host',
          env: {
            ...process.env,
            MANGAVERSE_DATA_HOST_DB: databasePath,
            // The bundle ships packages/db/migrations beside it (scripts/bundle-main.mjs).
            MANGAVERSE_MIGRATIONS_FOLDER: join(__dirname, 'migrations'),
          },
        },
      );
      child.on('message', (message: unknown) =>
        vault(message, (reply) => child.postMessage(reply)),
      );
      return {
        get pid() {
          return child.pid;
        },
        postMessage: (message, transfer) => child.postMessage(message, transfer),
        onExit: (listener) => child.once('exit', listener),
      };
    },
    schedule: (run, delayMs) => void setTimeout(run, delayMs),
    now: () => Date.now(),
    onRestarted: () => ipc.reconnectWindows(),
    onGaveUp: (exitCode) => {
      // oxlint-disable-next-line no-console -- ruling: desktop-console-bootstrap: the host keeps dying, so no window can be told over the host; every call still fails with its typed timeout, and the console is main's only record of why.
      // react-doctor-disable-next-line eslint/no-console -- ruling: desktop-console-bootstrap: the host keeps dying, so no window can be told over the host; every call still fails with its typed timeout, and the console is main's only record of why.
      console.error(`[data-host] stopped restarting after repeated exits (last code ${exitCode})`);
    },
  });
  app.once('before-quit', () => supervisor.stop());
  const ipc = registerDataHostIpc({
    ipcMain,
    createChannel: () => new MessageChannelMain(),
    hostProcess: supervisor,
    isTrustedFrame,
    ownedMainFrames,
  });
}

function bootstrap() {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    createWindow(devUrl);
    return;
  }
  registerAppProtocol();
  createWindow(PRODUCTION_RENDERER_URL);
}

void app.whenReady().then(async () => {
  try {
    if (hidesApplicationMenu(process.platform)) Menu.setApplicationMenu(null);
    try {
      app.setAsDefaultProtocolClient('mangaverse');
    } catch {
      // Protocol registration can fail in some dev setups; deep links remain best-effort.
    }

    ingestArgvForInstallUrls(process.argv, installProtocolStore);

    // Electron 45 deprecates the synchronous safeStorage check (removed in 46): probe the
    // async key store once, after ready, and serve every capability read from it. The probe
    // owns the real encrypt/decrypt roundtrip, so an advertised capability matches the model.
    const secureStorageProbe = createSecureStorageProbe(safeStorage);
    const secureStorageAvailable = await secureStorageProbe();

    const buildDiagnosticsSnapshot = () => {
      const caps = buildCapabilities(secureStorageAvailable);
      const { runtime: _r, ...capabilityFlags } = caps;
      return {
        appVersion: app.getVersion(),
        electronVersion: process.versions.electron,
        chromeVersion: process.versions.chrome,
        nodeVersion: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        userDataConfigured: true,
        localService: LOCAL_SERVICE_INFO,
        capabilityFlags,
      };
    };

    if (process.env.VITE_DEV_SERVER_URL) {
      registerDevContentSecurityPolicy();
    }

    // Deny-by-default browser permissions; only the reader's fullscreen and a sanitized
    // clipboard write are granted, and only to the app origin.
    registerPermissionPolicy(session.defaultSession, { appOrigins: appOrigins() });

    const secureModel = createSecureStorageModel({
      safeStorage,
      isAvailable: secureStorageProbe,
      storePath: join(app.getPath('userData'), 'secure-storage.json'),
      readFile: (p) => readFile(p, 'utf8'),
      writeFile: (p, data) => writeFile(p, data, 'utf8'),
    });

    const isTrustedFrame = createTrustedFrameCheck({
      ownedMainFrames,
      allowedOrigins: appOrigins(),
    });

    const dns = createDnsController({
      configure: (options) => app.configureHostResolver(options),
      resolveHost: (hostname, options) => net.resolveHost(hostname, options),
      onState: (state) => {
        for (const frame of ownedMainFrames()) {
          if (isTrustedFrame(frame)) frame.send(NETWORK_DNS_STATE_IPC, state);
        }
      },
    });
    const productionTransport = {
      // Resolve through Electron's configured resolver so the private-address
      // check and the pinned connection share one DNS path.
      resolveHostAddresses: dns.lookup,
      // Log the refusal without the path or query: a provider URL can carry a token.
      log: (event: { code: string; url?: string }) => {
        const host =
          event.url !== undefined && URL.canParse(event.url) ? new URL(event.url).hostname : '';
        // oxlint-disable-next-line no-console -- ruling: provider-network-refusal-log: a refused provider request has no renderer to report to (the caller gets only a typed error), so main's log is the sole record of which host and rule refused it.
        // react-doctor-disable-next-line eslint/no-console -- ruling: provider-network-refusal-log: a refused provider request has no renderer to report to (the caller gets only a typed error), so main's log is the sole record of which host and rule refused it.
        console.warn(`[provider-network] refused ${event.code}${host ? ` host=${host}` : ''}`);
      },
    };

    // Test-only: the unpackaged Electron E2E answers the recorded MangaDex hosts from a
    // local fixture server. A packaged production build must ignore the variable outright,
    // so the switch is compiled out for it rather than trusted to the environment. All
    // allowlist, address, redirect and limit checks still run.
    const fixtureOrigin = app.isPackaged ? undefined : process.env.MANGAVERSE_E2E_PROVIDER_FIXTURE;
    const networkTransport =
      fixtureOrigin === undefined
        ? productionTransport
        : createFixtureTransport(fixtureOrigin, productionTransport);

    registerPlatformIpc({
      ipcMain,
      getTargetWindow: () => mainWindow,
      dialog,
      clipboard,
      shell,
      readFileUtf8: (p) => readFile(p, 'utf8'),
      writeFileUtf8: (p, c) => writeFile(p, c, 'utf8'),
      getCapabilities: () => buildCapabilities(secureStorageAvailable),
      protocolTakePendingInstallUrl: () => installProtocolStore.take(),
      secureStorage: secureModel,
      getLocalServiceInfo: () => LOCAL_SERVICE_INFO,
      buildDiagnosticsSnapshot,
      networkTransport,
      isTrustedFrame,
    });

    registerWindowChromeIpc({
      ipcMain,
      platform: process.platform,
      isTrustedFrame,
      windowFor: (event) => BrowserWindow.fromWebContents(event.sender),
    });

    const pageStore = registerPageStore(isTrustedFrame);
    registerRendererImportIpc({
      ipcMain,
      store: createRendererImportStore(join(app.getPath('userData'), 'mangaverse.sqlite')),
      isTrustedFrame,
    });
    const allowlist = createProviderAllowlist();
    const providerSessions = createProviderSessionStore({
      directory: app.getPath('userData'),
      storage: safeStorage,
      platform: process.platform,
    });
    const providerPartitions = createElectronProviderPartitions((partition) =>
      session.fromPartition(partition),
    );
    const clearanceSettings = createProviderClearanceSettings({
      browserSolver: createElectronClearanceSolver({
        windows: createElectronClearanceWindowFactory(BrowserWindow),
        navigation: clearanceNavigation,
      }),
      store: secureModel,
      fetchImpl: globalThis.fetch.bind(globalThis),
    });
    await clearanceSettings.initialize();
    registerDnsIpc({ ipcMain, isTrustedFrame, dns, allowlist });
    registerClearanceHelperIpc({ ipcMain, isTrustedFrame, controller: clearanceSettings });
    registerProviderNetworkIpc({
      ipcMain,
      allowlist,
      isTrustedFrame,
      networkTransport,
      pageStore,
      isOnline: () => net.isOnline(),
      sessions: providerSessions,
      partitions: providerPartitions,
      userAgent: `MangaVerse/${app.getVersion()}`,
      clearanceSolver: clearanceSettings.solver(),
    });
    startDataHost(isTrustedFrame);
    bootstrap();

    // After the window and the data host exist: checks are delayed and quiet (#215).
    const scriptUpdater =
      app.getVersion().includes('-nightly.') && hasScriptInstall()
        ? createScriptUpdater({
            currentVersion: app.getVersion(),
            resourcesPath: process.resourcesPath,
            quit: () => app.quit(),
            log: quietLog,
          })
        : undefined;
    const updater = registerAutoUpdate({
      ...(scriptUpdater === undefined ? {} : { customUpdater: scriptUpdater }),
      getPromptWindow: () => mainWindow,
      isTrustedFrame,
    });
    app.once('before-quit', () => updater.stop());
  } catch (err) {
    // oxlint-disable-next-line no-console -- ruling: desktop-console-bootstrap: this catch quits the app on the next line, so no UI can surface the failure; the console is the only record and `.oxlintrc.json` already allows console under apps/desktop/src/main/**.
    // react-doctor-disable-next-line eslint/no-console -- ruling: desktop-console-bootstrap: this catch quits the app on the next line, so no UI can surface the failure; the console is the only record and `.oxlintrc.json` already allows console under apps/desktop/src/main/**.
    console.error(err);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow(process.env.VITE_DEV_SERVER_URL ?? PRODUCTION_RENDERER_URL);
  }
});
