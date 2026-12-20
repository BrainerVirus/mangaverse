import { randomUUID } from 'node:crypto';

import type {
  BrowserWindowConstructorOptions,
  BrowserWindow as ElectronBrowserWindow,
} from 'electron';
import type { ProviderClearanceRequirement } from '@app/shared';

import { clearanceCookieDomainAllowed, type ClearanceCookie } from './provider-session-store.js';
import {
  createProviderNavigationPolicy,
  type ClearanceNavigationRegistry,
  type GuardableContents,
  type NavigationEventLike,
} from './window-security.js';

interface ProviderClearanceSolveRequest {
  readonly providerId: string;
  readonly url: string;
  readonly domains: readonly string[];
  readonly clearance: ProviderClearanceRequirement;
}

export type ProviderClearanceSolveResult =
  | {
      readonly ok: true;
      readonly cookies: readonly ClearanceCookie[];
      readonly userAgent: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'unavailable' | 'cancelled' | 'timeout' | 'failed';
    };

/** Main-owned solver seam: browser-window clearance may be replaced in tests. */
export interface ProviderClearanceSolver {
  solve(request: ProviderClearanceSolveRequest): Promise<ProviderClearanceSolveResult>;
}

export interface ClearanceBrowserCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly hostOnly?: boolean;
  readonly path?: string;
  readonly secure?: boolean;
  readonly expirationDate?: number;
}

interface ClearanceWindowSession {
  readonly cookies: {
    get(filter?: Record<string, unknown>): Promise<readonly ClearanceBrowserCookie[]>;
  };
  clearStorageData(): Promise<void>;
  setPermissionRequestHandler(
    handler: (
      webContents: unknown,
      permission: string,
      callback: (granted: boolean) => void,
      details: unknown,
    ) => void,
  ): void;
  setPermissionCheckHandler(handler: ((...args: unknown[]) => boolean) | null): void;
  setDevicePermissionHandler(handler: ((...args: unknown[]) => boolean) | null): void;
}

/** The slice of Electron `WebContents` the clearance window drives (testable). */
export interface ClearanceWebContents {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  session: ClearanceWindowSession;
  getURL(): string;
  getUserAgent(): string;
  loadURL(url: string): Promise<void>;
  executeJavaScript(code: string): Promise<unknown>;
  setWindowOpenHandler(
    handler: (details: { readonly url: string }) => { readonly action: 'deny' },
  ): void;
}

export interface ClearanceWindowLike {
  readonly webContents: ClearanceWebContents;
  on(event: 'closed', listener: () => void): unknown;
  destroy(): void;
  isDestroyed(): boolean;
  show?(): void;
}

interface ClearanceWindowCreateOptions {
  readonly title: string;
  readonly partition: string;
  readonly providerId: string;
}

export interface ClearanceBrowserWindowFactory {
  create(options: ClearanceWindowCreateOptions): ClearanceWindowLike;
}

export type ClearanceBrowserWindowCtor = new (
  options: BrowserWindowConstructorOptions,
) => ElectronBrowserWindow;

/**
 * Concrete Electron browser-window factory: sandboxed, context-isolated, no
 * preload and an in-memory partition (no `persist:` prefix), so no app cookies
 * or credentials are visible and the temporary session is cleared on close.
 */
export function createElectronClearanceWindowFactory(
  BrowserWindowCtor: ClearanceBrowserWindowCtor,
): ClearanceBrowserWindowFactory {
  return {
    create({ title, partition }) {
      const window = new BrowserWindowCtor({
        width: 560,
        height: 680,
        title,
        show: true,
        autoHideMenuBar: true,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          partition,
          devTools: false,
          spellcheck: false,
        },
      });
      window.setMenuBarVisibility(false);
      return window as unknown as ClearanceWindowLike;
    },
  };
}

export interface ElectronClearanceSolverOptions {
  readonly windows: ClearanceBrowserWindowFactory;
  readonly navigation: ClearanceNavigationRegistry;
  /** Bounded wait for a user solve; defaults to 180 s. */
  readonly timeoutMs?: number;
  /** Poll interval and post-cookie settle grace for completion detection. */
  readonly pollIntervalMs?: number;
  readonly settleGraceMs?: number;
  readonly now?: () => number;
  readonly sleep?: (delayMs: number) => Promise<void>;
  readonly createPartition?: () => string;
}

function defaultSleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function normalizeBrowserCookie(
  raw: ClearanceBrowserCookie,
  allowedDomains: readonly string[],
): ClearanceCookie | undefined {
  if (typeof raw.name !== 'string' || typeof raw.value !== 'string') return undefined;
  if (typeof raw.domain !== 'string') return undefined;
  const rawDomain = raw.domain.trim().toLowerCase();
  const leadingDot = rawDomain.startsWith('.');
  const domain = rawDomain.replace(/^\./, '');
  if (!clearanceCookieDomainAllowed(allowedDomains, domain)) return undefined;
  const expiresAt =
    typeof raw.expirationDate === 'number' && Number.isFinite(raw.expirationDate)
      ? raw.expirationDate * 1000
      : undefined;
  return {
    name: raw.name,
    value: raw.value,
    domain,
    hostOnly: typeof raw.hostOnly === 'boolean' ? raw.hostOnly : !leadingDot,
    path: typeof raw.path === 'string' && raw.path.length > 0 ? raw.path : '/',
    secure: raw.secure === true,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  };
}

function looksLikeChallenge(
  clearance: ProviderClearanceRequirement,
  url: string,
  bodyText: string,
): boolean {
  const haystack = `${url}\n${bodyText}`.toLowerCase();
  const phrases = clearance.challenge.bodyIncludesAny ?? [];
  if (phrases.some((phrase) => phrase.length > 0 && haystack.includes(phrase.toLowerCase()))) {
    return true;
  }
  return /\/edge\/challenge(?:[/?#]|$)/i.test(url);
}

/**
 * Opens the challenge URL in a temporary sandboxed browser window, waits for the
 * user to complete verification (bounded by timeoutMs), captures only cookies
 * whose domains the provider declares plus the browser's own user agent, then
 * closes the window and clears the temporary session. A close/cancel, timeout
 * or failure settles typed; it never retries or stores anything itself.
 */
export function createElectronClearanceSolver(
  options: ElectronClearanceSolverOptions,
): ProviderClearanceSolver {
  const timeoutMs = options.timeoutMs ?? 180_000;
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const settleGraceMs = options.settleGraceMs ?? 750;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const createPartition = options.createPartition ?? (() => `mv-clearance-${randomUUID()}`);

  return {
    async solve(request) {
      const window = options.windows.create({
        title: `Verify ${request.providerId}`,
        partition: createPartition(),
        providerId: request.providerId,
      });
      const contents = window.webContents;
      const policy = createProviderNavigationPolicy(request.domains);
      options.navigation.allow(contents as unknown as GuardableContents, policy);
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-navigate', (event: unknown) => {
        const navigation = event as NavigationEventLike;
        if (!policy(navigation.url ?? '')) navigation.preventDefault();
      });
      contents.on('will-redirect', (event: unknown) => {
        const navigation = event as NavigationEventLike;
        if (!policy(navigation.url ?? '')) navigation.preventDefault();
      });

      const session = contents.session;
      session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      session.setPermissionCheckHandler(() => false);
      session.setDevicePermissionHandler(() => false);

      let settled = false;
      let resolveResult: (result: ProviderClearanceSolveResult) => void = () => undefined;
      const resultPromise = new Promise<ProviderClearanceSolveResult>((resolve) => {
        resolveResult = resolve;
      });

      const finish = async (result: ProviderClearanceSolveResult): Promise<void> => {
        if (settled) return;
        settled = true;
        options.navigation.remove(contents as unknown as GuardableContents);
        if (!window.isDestroyed()) window.destroy();
        await session.clearStorageData().catch(() => undefined);
        resolveResult(result);
      };

      window.on('closed', () => {
        void finish({ ok: false, reason: 'cancelled' });
      });
      contents.on('render-process-gone', () => {
        void finish({ ok: false, reason: 'failed' });
      });

      const loaded = contents.loadURL(request.url);
      Promise.resolve(loaded).catch(() => {
        void finish({ ok: false, reason: 'failed' });
      });

      const started = now();
      let cookiesPresentSince: number | undefined;
      while (!settled) {
        await sleep(pollIntervalMs);
        if (settled) break;
        if (now() - started >= timeoutMs) {
          await finish({ ok: false, reason: 'timeout' });
          break;
        }
        const rawCookies = await session.cookies.get({}).catch(() => []);
        const cookies = rawCookies
          .map((raw) => normalizeBrowserCookie(raw, request.domains))
          .filter((cookie): cookie is ClearanceCookie => cookie !== undefined);
        if (cookies.length === 0) {
          cookiesPresentSince = undefined;
          continue;
        }
        const url = contents.getURL();
        const bodyText = await contents
          .executeJavaScript('document.body ? document.body.innerText : ""')
          .then(
            (value) => (typeof value === 'string' ? value : ''),
            () => '',
          );
        if (looksLikeChallenge(request.clearance, url, bodyText)) {
          cookiesPresentSince = undefined;
          continue;
        }
        if (cookiesPresentSince === undefined) {
          cookiesPresentSince = now();
          continue;
        }
        if (now() - cookiesPresentSince < settleGraceMs) continue;
        const userAgent = contents.getUserAgent();
        if (typeof userAgent !== 'string' || userAgent.trim().length === 0) {
          await finish({ ok: false, reason: 'failed' });
          break;
        }
        await finish({ ok: true, cookies, userAgent });
        break;
      }
      return resultPromise;
    },
  };
}
