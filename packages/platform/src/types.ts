import type {
  AppResult,
  ClearanceHelperSettings,
  ConnectionProbeResult,
  DnsResolver,
  DnsSettings,
  ProviderClearanceRequirement,
} from '@app/shared';
import type { RendererImportReport } from './ipc-schemas.js';
import type { ProviderTransportPolicy } from './provider-transport.js';

export type PlatformRuntime = 'web' | 'pwa' | 'electron' | 'unknown';

export interface PlatformStorageEstimate {
  readonly quota?: number;
  readonly usage?: number;
  readonly persisted?: boolean;
}

export interface PlatformBlobRecord {
  readonly data: ArrayBuffer;
  readonly mimeType: string;
}

export interface PlatformNetworkFetchResult {
  readonly data: ArrayBuffer;
  readonly mimeType: string;
}

export interface PlatformNetworkFetchOptions {
  /**
   * The provider whose declared domains must also cover the URL a redirect lands
   * on. Web checks the final URL before storing bytes; desktop ignores it because
   * main enforces the allowlist on every hop.
   */
  readonly providerId?: string;
  /**
   * Host-derived Referer for an image-byte fetch (`<origin>/`). Web sends it as
   * `fetch`'s `referrer` init; desktop carries it on the main-process store call.
   */
  readonly referer?: string;
}

export interface PlatformDnsState {
  readonly resolver: DnsResolver;
  readonly usingSystemFallback: boolean;
}

export interface PlatformDnsTarget {
  readonly providerId: string;
  readonly hostname: string;
}

export interface PlatformDns {
  setResolver(settings: DnsSettings): Promise<AppResult<PlatformDnsState>>;
  /** An uncached lookup under Cloudflare, with the previous resolver restored after the test. */
  tryCloudflare(target: PlatformDnsTarget): Promise<AppResult<boolean>>;
  getState(): Promise<AppResult<PlatformDnsState>>;
  onState(listener: (state: PlatformDnsState) => void): () => void;
}

/** Desktop-only optional clearance helper URL configuration for main's solver selection. */
export interface PlatformClearanceHelper {
  setConfig(settings: ClearanceHelperSettings): Promise<AppResult<void>>;
}

/**
 * A connection check asks about a target, never a URL. `'neutral'` is the fixed
 * control host; any other value is a provider id whose registered domains main
 * (or the page) already holds, so the renderer cannot widen what is probed.
 */
export interface PlatformNetworkProbeInput {
  readonly target: 'neutral' | string;
}

export type PlatformNetworkProbeResult = ConnectionProbeResult;

export interface PlatformNetworkProbe {
  probe(input: PlatformNetworkProbeInput): Promise<AppResult<PlatformNetworkProbeResult>>;
}

/** What a refused browser request carried: provider API JSON or image bytes. */
export type ProviderNetworkRequestKind = 'api' | 'image';

export type ProviderNetworkRefusalReason = 'undeclared-host' | 'redirected-host';

/** A provider request the web adapter refused before its bytes could be used. */
export interface ProviderNetworkRefusal {
  readonly kind: ProviderNetworkRequestKind;
  readonly providerId: string;
  readonly host: string;
  readonly reason: ProviderNetworkRefusalReason;
}

export type PlatformProviderRequestMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

/**
 * One provider HTTP request the renderer asks main to make. The provider id selects
 * main's allowlist; the URL is checked against it before every hop. Bodies are text
 * because every current provider speaks JSON.
 */
export interface PlatformProviderRequest {
  readonly providerId: string;
  readonly url: string;
  readonly method?: PlatformProviderRequestMethod;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /**
   * Typed reviewed operation from the shared `PROVIDER_OPERATION_NAMES` allowlist
   * (search/detail/chapters/pages/browseLatest/browsePopular) when the caller knows it.
   */
  readonly operation?: string;
  /** Reviewed request-step index for an explicit multi-step recipe operation. */
  readonly stepIndex?: number;
  /** Bounded by main to 60 s; the caller's own abort only stops waiting. */
  readonly timeoutMs?: number;
}

/** Ask main to fetch an image under the provider's allowlist and store it itself. */
export interface PlatformProviderStoreRequest {
  readonly providerId: string;
  readonly url: string;
  /** A page-store key; main writes the bytes and returns a `page://` URL. */
  readonly key: string;
  /**
   * Host-derived Referer for this page's image fetch (`<origin>/`). Main
   * accepts it only when its origin is a declared manifest domain.
   */
  readonly referer?: string;
}

/**
 * Ask main to fetch a user-supplied image (a custom cover) and store it itself.
 * No provider or allowlist is involved, but the same SSRF, redirect, size and
 * time checks run: only public images can be stored.
 */
export interface PlatformProviderUserStoreRequest {
  readonly url: string;
  /** A page-store key; main writes the bytes and returns a `page://` URL. */
  readonly key: string;
}

/** One provider's declared domains in the full snapshot the renderer sends main. */
export interface ProviderNetworkRegistration {
  readonly providerId: string;
  readonly domains: readonly string[];
  /**
   * Legacy web-approval flag, kept only so older payloads and stored manifests
   * still parse. No routing reads it: gateway eligibility is the server-owned
   * reviewed plan plus the explicit gateway metadata below, and desktop ignores it.
   */
  readonly approvedForWeb?: boolean;
  /**
   * Optional gateway routing identity for this provider. Presence means the
   * provider's requests are routed through the configured gateway (never a
   * direct CORS fallback); the gateway still independently verifies the plan by
   * `(providerId, version, digest, operation)` and refuses unknown values.
   */
  readonly gateway?: {
    readonly version?: string;
    readonly digest?: string;
  };
  /** Installation digest; rotates the desktop session partition on change. */
  readonly digest?: string;
  /**
   * Desktop-only anti-bot clearance declaration mirrored from the manifest. Main
   * validates it again before storing; web ignores it and never fakes clearance.
   */
  readonly clearance?: ProviderClearanceRequirement;
  /**
   * Desktop-only per-operation transport grants mirrored from the reviewed
   * recipe (method, URL template, query, headers, body, state). Web and the
   * gateway ignore it and stay GET-only.
   */
  readonly transport?: ProviderTransportPolicy;
}

/**
 * The web gateway (spec W4): a shared, authenticated fetch proxy used only for
 * the bundled MangaDex provider when the browser's direct request cannot work.
 */
export interface WebGatewayConfig {
  /** Gateway base URL, e.g. `https://gateway.example`. */
  readonly url: string;
  /**
   * The current Supabase access token, or undefined when signed out. It may be async: the
   * session holder can refresh first. Asked only when a gateway request is about to be made.
   */
  readonly getAccessToken: () => string | undefined | Promise<string | undefined>;
  /**
   * Skip the direct attempt and use the gateway first for every provider transport,
   * including image bytes. Defaults to false: local data, then direct where CORS
   * allows, then the gateway.
   */
  readonly preferGateway?: boolean;
  /**
   * Skip the direct attempt for provider JSON API requests only (`providerNetwork.request`).
   * Image byte fetches (`network.fetchBytes`: covers and pages) stay direct-first with the
   * gateway as fallback, because routing a cold Discover's 80-112 covers through the shared
   * gateway would consume its per-account/host rate limits faster. MangaDex does not allow
   * CORS API calls from other websites, so the web build sets this true: the direct API
   * attempt could never succeed and doubled MangaDex upstream hits. A gateway refusal or
   * signed-out session is still terminal and never retried direct.
   */
  readonly preferGatewayApi?: boolean;
}

export interface PlatformProviderStoreResult {
  readonly url: string;
  readonly mimeType: string;
  readonly byteSize: number;
}

export interface PlatformProviderResponse {
  readonly status: number;
  /** Filtered to the headers a provider client may see; never cookies or auth echoes. */
  readonly headers: Readonly<Record<string, string>>;
  readonly bodyText: string;
  readonly finalUrl: string;
}

export interface PlatformBlobStorageEnvironment {
  readonly indexedDB?: IDBFactory;
  readonly createObjectUrl?: (blob: Blob) => string;
  readonly revokeObjectUrl?: (url: string) => void;
}

export interface PlatformCapabilities {
  readonly runtime: PlatformRuntime;
  readonly clipboardRead: boolean;
  readonly clipboardWrite: boolean;
  readonly nativeFileOpen: boolean;
  readonly nativeFileSave: boolean;
  readonly nativeFullscreen: boolean;
  readonly externalLinks: boolean;
  readonly protocolInstallHandoff: boolean;
  readonly installPrompt: boolean;
  readonly secureStorage: boolean;
  readonly persistentStorage: boolean;
  readonly storageEstimate: boolean;
  readonly diagnostics: boolean;
  readonly localService: boolean;
  readonly sqliteRuntime: boolean;
}

export interface PlatformFileOpenOptions {
  readonly suggestedName?: string;
  readonly acceptDescription?: string;
}

export interface PlatformFileSaveOptions {
  readonly suggestedName?: string;
  readonly defaultPath?: string;
  readonly content: string;
}

export interface PlatformFileResult {
  readonly path?: string;
  readonly content: string;
  readonly cancelled?: boolean;
}

export interface LocalServiceInfo {
  readonly running: boolean;
  readonly host: string | null;
  readonly port: number | null;
}

export interface PlatformDiagnosticsSnapshot {
  readonly appVersion?: string;
  readonly electronVersion?: string;
  readonly chromeVersion?: string;
  readonly nodeVersion?: string;
  readonly platform?: string;
  readonly arch?: string;
  readonly userDataConfigured?: boolean;
  readonly localService?: LocalServiceInfo;
  readonly capabilityFlags?: Readonly<Record<keyof Omit<PlatformCapabilities, 'runtime'>, boolean>>;
}

/**
 * A release electron-updater has already downloaded and verified in the background. The
 * renderer only ever sees this once the bytes are on disk, so offering "Restart and install"
 * is honest; nothing installs until the user asks for it, and main defers that install while
 * any window is mid-chapter.
 */
export interface PlatformUpdateInfo {
  readonly version: string;
}

/**
 * Where an update is, as main knows it. A release downloads on its own once found, so "available"
 * is just `downloading` from 0%; `ready` means the verified bytes are on disk and "Restart and
 * install" is actionable. `error` carries a short, safe message (never a path or a raw error).
 */
export type PlatformUpdatePhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | {
      readonly kind: 'downloading';
      readonly version: string;
      /** 0-100, whole numbers. */
      readonly percent: number;
      readonly transferred: number;
      /** 0 when the size is not known yet. */
      readonly total: number;
    }
  | { readonly kind: 'ready'; readonly version: string }
  | {
      readonly kind: 'installing';
      readonly version: string;
      /** True while the restart waits for a window that is mid-chapter to finish reading. */
      readonly queued: boolean;
    }
  | { readonly kind: 'error'; readonly message: string };

/** One value for everything the update UI shows: the button, its progress window, and settings. */
export interface PlatformUpdateState {
  /** False in a build that cannot update itself (development, an unpackaged run, no feed). */
  readonly enabled: boolean;
  readonly currentVersion: string;
  /** ISO time of the last finished check, or null before the first one. */
  readonly lastCheckedAt: string | null;
  readonly phase: PlatformUpdatePhase;
}

/** The desktops the window chrome is drawn for; any other Unix is treated as Linux. */
export type WindowChromePlatform = 'darwin' | 'win32' | 'linux';

/** What the renderer needs to draw the title bar: where the native controls sit, and whether to. */
export interface PlatformWindowChrome {
  readonly platform: WindowChromePlatform;
  /** True while the window is fullscreen: the native controls are gone, so the strip hides. */
  readonly fullScreen: boolean;
  /** The strip's height in CSS pixels (`titleBarHeight(platform)`). */
  readonly height: number;
}

export type PlatformInstallPromptState =
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'available' }
  | { readonly kind: 'installed' }
  | { readonly kind: 'dismissed' };

export interface PlatformAdapter {
  capabilities(): Promise<AppResult<PlatformCapabilities>>;
  readonly clipboard: {
    readText(): Promise<AppResult<string>>;
    writeText(text: string): Promise<AppResult<void>>;
  };
  readonly files: {
    openTextFile(options: PlatformFileOpenOptions): Promise<AppResult<PlatformFileResult>>;
    saveTextFile(options: PlatformFileSaveOptions): Promise<AppResult<PlatformFileResult>>;
  };
  readonly fullscreen: {
    enter(): Promise<AppResult<void>>;
    exit(): Promise<AppResult<void>>;
    isActive(): Promise<AppResult<boolean>>;
  };
  readonly protocol: {
    getPendingInstallUrl(): Promise<AppResult<string | null>>;
    canHandleInstallLinks(): Promise<AppResult<boolean>>;
  };
  readonly externalLinks: {
    open(url: string): Promise<AppResult<void>>;
  };
  readonly installPrompt: {
    getState(): Promise<AppResult<PlatformInstallPromptState>>;
    prompt(): Promise<AppResult<void>>;
  };
  readonly secureStorage: {
    get(key: string): Promise<AppResult<string | undefined>>;
    set(key: string, value: string): Promise<AppResult<void>>;
    delete(key: string): Promise<AppResult<void>>;
  };
  readonly diagnostics: {
    getSnapshot(): Promise<AppResult<PlatformDiagnosticsSnapshot>>;
  };
  readonly localService: {
    getInfo(): Promise<AppResult<LocalServiceInfo>>;
  };
  readonly storage: {
    getItem(key: string): Promise<AppResult<string | undefined>>;
    setItem(key: string, value: string): Promise<AppResult<void>>;
    deleteItem(key: string): Promise<AppResult<void>>;
    estimate(): Promise<AppResult<PlatformStorageEstimate>>;
    persist(): Promise<AppResult<boolean>>;
  };
  readonly blobStorage: {
    put(key: string, data: ArrayBuffer, mimeType: string): Promise<AppResult<void>>;
    get(key: string): Promise<AppResult<PlatformBlobRecord | undefined>>;
    delete(key: string): Promise<AppResult<void>>;
    /** Enumerates stored keys so cache maintenance can reclaim blobs whose row is gone. */
    listKeys(): Promise<AppResult<readonly string[]>>;
    createObjectUrl(data: ArrayBuffer, mimeType: string): Promise<AppResult<string>>;
    revokeObjectUrl(url: string): Promise<AppResult<void>>;
    /**
     * A URL that serves a stored blob without its bytes reaching this process, where the
     * store has one: `ok(url)` when stored, `ok(undefined)` when not. An error, or no
     * method at all, means this key is read with `get` and shown with `createObjectUrl`.
     */
    resolveUrl?(key: string): Promise<AppResult<string | undefined>>;
    /**
     * Desktop only: the digest and size the main store actually wrote, so an import can
     * compare the stored file to the bytes it read. `ok(undefined)` means not stored.
     */
    verify?(
      key: string,
    ): Promise<AppResult<{ readonly sha256: string; readonly byteSize: number } | undefined>>;
  };
  readonly network: {
    /**
     * Fetch image bytes. Web passes the provider id so the URL a redirect lands on
     * is checked against the same allowlist before any bytes are returned; desktop
     * leaves that enforcement to main.
     */
    fetchBytes(
      url: string,
      options?: PlatformNetworkFetchOptions,
    ): Promise<AppResult<PlatformNetworkFetchResult | undefined>>;
  };
  /** The browser controls its own DNS; only Electron exposes this capability. */
  readonly dns?: PlatformDns;
  /** Optional desktop-only clearance helper configuration; absent on web and old preloads. */
  readonly clearanceHelper?: PlatformClearanceHelper;
  /**
   * A short, side-effect-free reachability check for the provider failure states.
   * Desktop probes through the main-process transport and its allowlist; web is a
   * hedged `no-cors` best effort because a cross-origin status cannot be read.
   */
  readonly networkProbe?: PlatformNetworkProbe;
  /**
   * The provider transport and its declared-host allowlist. On desktop this talks
   * to main, which owns the table and checks every hop; on web the page keeps the
   * same table and enforces it itself. `replaceProviders` replaces the whole set,
   * so an id missing from the snapshot loses access; `revision` orders overlapping
   * syncs.
   */
  readonly providerNetwork: {
    replaceProviders(
      providers: readonly ProviderNetworkRegistration[],
      revision: number,
    ): Promise<AppResult<void>>;
    /**
     * Drop one provider from main's table immediately. Disable and uninstall await
     * this before they commit, so a failure leaves the provider enabled and visible
     * rather than enabled in main only. Ordered with `replaceProviders` by `revision`.
     */
    revokeProvider(providerId: string, revision: number): Promise<AppResult<void>>;
    /**
     * Main's monotonic revision for the next snapshot or revoke. Main assigns it so
     * a renderer reload (or a backward clock) cannot reuse a fenced revision.
     */
    nextRevision(): Promise<AppResult<number>>;
    request(input: PlatformProviderRequest): Promise<AppResult<PlatformProviderResponse>>;
    /**
     * Whether `providerId` may reach the host in `url` under its declared domains.
     * Web implements it from the same in-memory table `request` enforces, so cache
     * fetches can refuse before bytes leave the page. Desktop enforces this in main
     * and leaves it absent.
     */
    isAllowedHost?(providerId: string, url: string): boolean;
    /**
     * Desktop only: fetch and store in one main-process call, returning metadata and a
     * `page://` URL but never the bytes. Absent where the page store has no URL form.
     */
    fetchAndStore?: (
      input: PlatformProviderStoreRequest,
    ) => Promise<AppResult<PlatformProviderStoreResult | undefined>>;
    /** Desktop only: the same fetch-and-store without a provider allowlist, for user URLs. */
    fetchAndStoreUserInitiated?: (
      input: PlatformProviderUserStoreRequest,
    ) => Promise<AppResult<PlatformProviderStoreResult | undefined>>;
  };
  /**
   * Desktop only (spec 04 X7/X8): the packaged app's update offer. `setReaderActive` is the
   * renderer's signal that a chapter is open, so main holds both the prompt and an accepted
   * install until reading ends.
   */
  readonly updates?: {
    setReaderActive(active: boolean): Promise<AppResult<void>>;
    /**
     * Restart into the already-downloaded release. If a chapter is open the request is kept
     * and the install runs as soon as the last one closes.
     */
    install(): Promise<AppResult<void>>;
    /** "Later": main will not offer this version again this session. */
    dismiss(): Promise<AppResult<void>>;
    /** Subscribes to main's ready-to-install events; returns the unsubscribe function. */
    onAvailable(listener: (info: PlatformUpdateInfo) => void): () => void;
    /** The current update state, for a window that opens after the last change. */
    getState(): Promise<AppResult<PlatformUpdateState>>;
    /** Starts a check now and returns the state it began in; progress arrives through `onState`. */
    checkNow(): Promise<AppResult<PlatformUpdateState>>;
    /** Subscribes to every state change; returns the unsubscribe function. */
    onState(listener: (state: PlatformUpdateState) => void): () => void;
  };
  /** Desktop only: the app-drawn title bar's platform, fullscreen state and native colours. */
  readonly windowChrome?: {
    get(): Promise<AppResult<PlatformWindowChrome>>;
    /** Paints the Windows/Linux overlay controls; `#rrggbb` only, a no-op on macOS. */
    setColors(color: string, symbolColor: string): Promise<AppResult<void>>;
    /** Subscribes to fullscreen changes; returns the unsubscribe function. */
    onChange(listener: (chrome: PlatformWindowChrome) => void): () => void;
  };
}

// Property-style function types, not methods: callers read these off the bridge
// (mocks, `expect(bridge.x)`), and method signatures would carry a `this` binding.
export interface DesktopPlatformBridge {
  getCapabilities: () => Promise<AppResult<PlatformCapabilities>>;
  clipboardReadText: () => Promise<AppResult<string>>;
  clipboardWriteText: (text: string) => Promise<AppResult<void>>;
  fileOpenText: (options: PlatformFileOpenOptions) => Promise<AppResult<PlatformFileResult>>;
  fileSaveText: (options: PlatformFileSaveOptions) => Promise<AppResult<PlatformFileResult>>;
  fullscreenEnter: () => Promise<AppResult<void>>;
  fullscreenExit: () => Promise<AppResult<void>>;
  fullscreenIsActive: () => Promise<AppResult<boolean>>;
  protocolGetPendingInstallUrl: () => Promise<AppResult<string | null>>;
  externalLinkOpen: (url: string) => Promise<AppResult<void>>;
  secureStorageGet: (key: string) => Promise<AppResult<string | undefined>>;
  secureStorageSet: (key: string, value: string) => Promise<AppResult<void>>;
  secureStorageDelete: (key: string) => Promise<AppResult<void>>;
  diagnosticsGetSnapshot: () => Promise<AppResult<PlatformDiagnosticsSnapshot>>;
  localServiceGetInfo: () => Promise<AppResult<LocalServiceInfo>>;
  networkFetchBytes: (url: string) => Promise<AppResult<PlatformNetworkFetchResult | undefined>>;
  /** Optional so a preload from before this bridge landed simply hides the button. */
  networkProbe?: (
    input: PlatformNetworkProbeInput,
  ) => Promise<AppResult<PlatformNetworkProbeResult>>;
  readonly networkDns?: PlatformDns;
  /** Optional desktop-only clearance helper configuration; absent on old preloads. */
  clearanceHelperSetConfig?: (settings: ClearanceHelperSettings) => Promise<AppResult<void>>;
  providerNetworkReplace: (
    providers: readonly ProviderNetworkRegistration[],
    revision: number,
  ) => Promise<AppResult<void>>;
  providerNetworkRevoke: (providerId: string, revision: number) => Promise<AppResult<void>>;
  providerNetworkNextRevision: () => Promise<AppResult<number>>;
  providerNetworkRequest: (
    input: PlatformProviderRequest,
  ) => Promise<AppResult<PlatformProviderResponse>>;
  providerNetworkStore: (
    input: PlatformProviderStoreRequest,
  ) => Promise<AppResult<PlatformProviderStoreResult | undefined>>;
  providerNetworkStoreUserInitiated: (
    input: PlatformProviderUserStoreRequest,
  ) => Promise<AppResult<PlatformProviderStoreResult | undefined>>;
  /** Main's page store (spec 04 X13): bytes become a file, served back as `page://` URLs. */
  pageStorePut: (key: string, data: ArrayBuffer, mimeType: string) => Promise<AppResult<string>>;
  pageStoreUrl: (key: string) => Promise<AppResult<string | undefined>>;
  pageStoreVerify: (
    key: string,
  ) => Promise<AppResult<{ readonly sha256: string; readonly byteSize: number } | undefined>>;
  pageStoreDelete: (key: string) => Promise<AppResult<void>>;
  pageStoreListKeys: () => Promise<AppResult<readonly string[]>>;
  /** Whether the one-way renderer-data import (#213) already finished, and its DB report. */
  rendererImportState: () => Promise<
    AppResult<{
      readonly completed: boolean;
      readonly completedAt?: string;
      readonly database: {
        readonly tables: Readonly<Record<string, number>>;
        readonly totalRows: number;
        readonly checksum: string;
      } | null;
      /** Digests the completed import verified, by page-store key. */
      readonly blobChecksums: Readonly<Record<string, string>>;
    }>
  >;
  /** Records the verified renderer-data import beside the native database. */
  rendererImportComplete: (report: RendererImportReport) => Promise<AppResult<void>>;
  /** Desktop only: a chapter is open, so main holds the update prompt until it closes. */
  updateSetReaderActive: (active: boolean) => Promise<AppResult<void>>;
  updateInstall: () => Promise<AppResult<void>>;
  updateDismiss: () => Promise<AppResult<void>>;
  /** Main→renderer: a release downloaded and is ready to install. */
  onUpdateAvailable: (listener: (info: PlatformUpdateInfo) => void) => () => void;
  updateGetState: () => Promise<AppResult<PlatformUpdateState>>;
  updateCheckNow: () => Promise<AppResult<PlatformUpdateState>>;
  /** Main→renderer: the update state changed (checking, progress, ready, error). */
  onUpdateState: (listener: (state: PlatformUpdateState) => void) => () => void;
  windowChromeGet: () => Promise<AppResult<PlatformWindowChrome>>;
  windowSetTitleBarColors: (color: string, symbolColor: string) => Promise<AppResult<void>>;
  /** Main→renderer: the window entered or left fullscreen. */
  onWindowChrome: (listener: (chrome: PlatformWindowChrome) => void) => () => void;
}

export interface WebCapabilityEnvironment {
  readonly hasClipboardRead?: boolean;
  readonly hasClipboardWrite?: boolean;
  readonly fullscreenEnabled?: boolean;
  readonly hasRegisterProtocolHandler?: boolean;
  readonly installPromptObservable?: boolean;
  readonly isSecureContext?: boolean;
  readonly hasLocalStorage?: boolean;
  readonly hasStorageEstimate?: boolean;
  readonly hasStoragePersist?: boolean;
  readonly hasDownload?: boolean;
}

export interface WebPlatformEnvironment {
  readonly capabilityProbe?: WebCapabilityEnvironment;
  readonly navigatorClipboard?: {
    readText: () => Promise<string>;
    writeText: (text: string) => Promise<void>;
  };
  /**
   * The shared gateway for the bundled MangaDex provider. Absent means web stays
   * direct-only (the pre-gateway behavior).
   */
  readonly gateway?: WebGatewayConfig;
  readonly getDocumentElement?: () => Element | null;
  readonly requestFullscreen?: (element: Element) => Promise<void>;
  readonly exitFullscreen?: () => Promise<void>;
  readonly getFullscreenElement?: () => Element | null;
  readonly windowOpen?: (url: string, target?: string) => void;
  readonly locationAssign?: (url: string) => void;
  readonly createObjectUrl?: (blob: Blob) => string;
  readonly revokeObjectUrl?: (url: string) => void;
  readonly createDownload?: (filename: string, href: string) => void;
  readonly getRegisterProtocolHandler?: () =>
    | ((scheme: string, url: string, title: string) => void)
    | undefined;
  readonly subscribeBeforeInstallPrompt?: (
    listener: (event: { prompt: () => Promise<void> }) => void,
  ) => () => void;
  readonly getInstallPromptAvailable?: () => boolean;
  readonly localStorage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  readonly storageManager?: {
    estimate?: () => Promise<{ quota?: number; usage?: number }>;
    persist?: () => Promise<boolean>;
    persisted?: () => Promise<boolean>;
  };
  readonly indexedDB?: IDBFactory;
  /** Injected for tests; defaults to the page's own `fetch`. */
  readonly fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** Injected for tests; defaults to `navigator.onLine`. */
  readonly isOnline?: () => boolean;
  /**
   * Reports a provider API or image request the browser refused (an undeclared
   * host, or a redirect that landed on one). The app wires this to its event log;
   * without a sink the refusal still refuses, it is only not recorded.
   */
  readonly onProviderRequestRefused?: (refusal: ProviderNetworkRefusal) => void;
}

export interface ElectronCapabilityInput extends Partial<PlatformCapabilities> {
  readonly runtime?: PlatformRuntime;
}
