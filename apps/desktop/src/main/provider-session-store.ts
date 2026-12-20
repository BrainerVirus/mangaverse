import { createHash } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isProviderDomainPattern, parseBoundedJson, providerDomainsAllowHost } from '@app/shared';
import { createSecureStorageProbe, type ElectronSafeStorageLike } from './secure-storage.js';

/**
 * Host-only isolated provider state (S14b, proposal §4 / §A.5 T4): one cookie
 * jar and named token slots per installation partition and trusted origin. The
 * renderer and recipe worker never read these values; main injects only the
 * declared Cookie/Authorization header on the matching request and scopes it to
 * the partition for that install. Persistence is opt-in through S4 safeStorage:
 * when the OS key store is unavailable or weakly backed on Linux the store stays
 * memory-only and never writes plaintext.
 */

interface StoredCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly path: string;
  readonly secure: boolean;
  readonly expiresAt: number | undefined;
  /** Clearance cookies captured from the main-owned browser window may cover subdomains. */
  readonly clearance: boolean;
}

/**
 * A cookie captured by the desktop clearance window. Domain is normalized in the
 * store (no leading dot); `hostOnly: false` is the parent-domain browser form.
 */
export interface ClearanceCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly path: string;
  readonly secure: boolean;
  readonly expiresAt?: number;
}

export interface ProviderSessionStoreOptions {
  readonly directory: string;
  readonly storage: ElectronSafeStorageLike & { getSelectedStorageBackend?: () => string };
  readonly platform?: NodeJS.Platform;
  readonly now?: () => number;
  /** Test seams; production uses the node fs promises. */
  readonly readFile?: (path: string) => Promise<string | Buffer>;
  readonly writeFile?: (path: string, data: string | Buffer) => Promise<void>;
  readonly rename?: (from: string, to: string) => Promise<void>;
  readonly rm?: (path: string) => Promise<void>;
}

export interface ProviderSessionStore {
  cookiesFor(partition: string, url: URL): Promise<string | undefined>;
  storeSetCookie(
    partition: string,
    requestUrl: URL,
    setCookie: string | readonly string[] | undefined,
  ): Promise<void>;
  /** Stores clearance cookies only when each domain is covered by the main allowlist. */
  storeClearanceCookies(
    partition: string,
    cookies: readonly ClearanceCookie[],
    allowedDomains: readonly string[],
  ): Promise<void>;
  setClearanceUserAgent(partition: string, userAgent: string): Promise<void>;
  clearanceUserAgent(partition: string): Promise<string | undefined>;
  getToken(partition: string, slot: string): Promise<string | undefined>;
  setToken(partition: string, slot: string, value: string): Promise<void>;
  deleteToken(partition: string, slot: string): Promise<void>;
  clearPartition(partition: string): Promise<void>;
  clearAll(): Promise<void>;
}

interface PartitionState {
  readonly cookies: StoredCookie[];
  readonly tokens: Record<string, string>;
  userAgent: string | undefined;
}

const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const MAX_SET_COOKIE_HEADER_LENGTH = 8192;
const MAX_COOKIE_NAME_LENGTH = 128;
const MAX_COOKIE_VALUE_LENGTH = 4096;
const MAX_COOKIES_PER_PARTITION = 64;
const MAX_CLEARANCE_COOKIE_LIFETIME_MS = 400 * 24 * 60 * 60 * 1000;
const MAX_USER_AGENT_LENGTH = 512;
const WEAK_LINUX_BACKENDS = new Set(['basic_text', 'unknown', '']);

function hashKey(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function headerHasControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function defaultCookiePath(pathname: string): string {
  if (!pathname.startsWith('/')) return '/';
  const last = pathname.lastIndexOf('/');
  if (last <= 0) return '/';
  return pathname.slice(0, last);
}

function pathMatches(cookiePath: string, requestPath: string): boolean {
  if (cookiePath === requestPath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  if (cookiePath.endsWith('/')) return true;
  return requestPath[cookiePath.length] === '/';
}

function validCookieName(name: string): boolean {
  return name.length > 0 && name.length <= MAX_COOKIE_NAME_LENGTH && COOKIE_NAME.test(name);
}

function validCookieValue(value: string): boolean {
  if (value.length > MAX_COOKIE_VALUE_LENGTH) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f || code === 0x3b /* ; */) return false;
  }
  return true;
}

/**
 * Whether a Set-Cookie header exceeds the cookie slot's per-cookie size bounds.
 * The store itself ignores malformed/oversized headers it is handed directly,
 * while a redirect chain treats an over-limit header as a typed refusal so a
 * hostile hop cannot keep feeding cookies past the declared capture budget.
 */
export function setCookieHeaderOverLimit(header: string): boolean {
  if (header.length > MAX_SET_COOKIE_HEADER_LENGTH) return true;
  const first = header.split(';', 1)[0] ?? '';
  const equals = first.indexOf('=');
  if (equals <= 0) return false;
  const name = first.slice(0, equals).trim();
  const value = first.slice(equals + 1).trim();
  return name.length > MAX_COOKIE_NAME_LENGTH || value.length > MAX_COOKIE_VALUE_LENGTH;
}

interface ParsedCookie {
  readonly name: string;
  readonly value: string;
  readonly path: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly secure: boolean;
  readonly expiresAt: number | undefined;
  readonly remove: boolean;
}

function parseSetCookie(header: string, requestUrl: URL, now: number): ParsedCookie | undefined {
  if (header.length > MAX_SET_COOKIE_HEADER_LENGTH || headerHasControl(header)) return undefined;
  const parts = header.split(';');
  const first = parts[0] ?? '';
  const equals = first.indexOf('=');
  if (equals <= 0) return undefined;
  const name = first.slice(0, equals).trim();
  const value = first.slice(equals + 1).trim();
  if (!validCookieName(name) || !validCookieValue(value)) return undefined;
  const requestHost = requestUrl.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  let domain = requestHost;
  let hostOnly = true;
  let path = defaultCookiePath(requestUrl.pathname);
  let secure = false;
  // RFC 6265: Max-Age takes precedence over Expires by attribute type, not by
  // the order attributes appear in the Set-Cookie header. Collect both first;
  // invalid Max-Age / Expires values are ignored.
  let hasValidMaxAge = false;
  let maxAgeSeconds: number | undefined;
  let parsedExpires: number | undefined;
  for (const rawAttribute of parts.slice(1)) {
    const attribute = rawAttribute.trim();
    if (attribute.length === 0) continue;
    const attributeEquals = attribute.indexOf('=');
    const attributeName = (attributeEquals >= 0 ? attribute.slice(0, attributeEquals) : attribute)
      .trim()
      .toLowerCase();
    const attributeValue = attributeEquals >= 0 ? attribute.slice(attributeEquals + 1).trim() : '';
    if (attributeName === 'secure') {
      secure = true;
      continue;
    }
    if (attributeName === 'path') {
      if (attributeValue.startsWith('/') && !headerHasControl(attributeValue)) {
        path = attributeValue;
      }
      continue;
    }
    if (attributeName === 'domain') {
      const normalized = attributeValue.replace(/^\./, '').toLowerCase();
      // Conservative cookie-domain rule: the Domain attribute must be exactly the
      // request host (no parent-domain/public-suffix sharing across providers).
      if (normalized.length === 0 || normalized !== requestHost) return undefined;
      domain = normalized;
      hostOnly = false;
      continue;
    }
    if (attributeName === 'max-age') {
      if (!/^-?\d+$/.test(attributeValue)) continue;
      const seconds = Number(attributeValue);
      if (!Number.isSafeInteger(seconds)) continue;
      hasValidMaxAge = true;
      maxAgeSeconds = seconds;
      continue;
    }
    if (attributeName === 'expires') {
      const parsed = Date.parse(attributeValue);
      if (Number.isFinite(parsed)) parsedExpires = parsed;
    }
  }
  let expiresAt: number | undefined;
  let remove = false;
  if (hasValidMaxAge && maxAgeSeconds !== undefined) {
    if (maxAgeSeconds <= 0) {
      remove = true;
      expiresAt = now;
    } else {
      expiresAt = now + maxAgeSeconds * 1000;
    }
  } else if (parsedExpires !== undefined) {
    expiresAt = parsedExpires;
    if (parsedExpires <= now) remove = true;
  }
  if (secure && requestUrl.protocol !== 'https:') return undefined;
  return { name, value, path, domain, hostOnly, secure, expiresAt, remove };
}

function validCookieDomain(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 253 &&
    !value.startsWith('.') &&
    !value.startsWith('*.') &&
    isProviderDomainPattern(value)
  );
}

function validCookiePath(value: string): boolean {
  return value.startsWith('/') && value.length <= 1024 && !headerHasControl(value);
}

export function isValidClearanceUserAgent(value: string): boolean {
  return (
    value.trim().length > 0 && value.length <= MAX_USER_AGENT_LENGTH && !headerHasControl(value)
  );
}

/**
 * Whether a browser-observed clearance cookie domain is within the provider's
 * main allowlist. Exact/wildcard matches pass, and a wildcard `*.suffix` also
 * accepts the parent cookie domain `suffix` (browsers commonly set `.suffix`).
 */
export function clearanceCookieDomainAllowed(
  allowedDomains: readonly string[],
  domain: string,
): boolean {
  const normalized = domain.trim().toLowerCase().replace(/^\./, '');
  if (!validCookieDomain(normalized)) return false;
  if (providerDomainsAllowHost(allowedDomains, normalized)) return true;
  return allowedDomains.some(
    (pattern) => pattern.startsWith('*.') && pattern.slice(2) === normalized,
  );
}

function normalizeClearanceCookie(
  input: ClearanceCookie,
  allowedDomains: readonly string[],
  now: number,
): StoredCookie | undefined {
  const domain = input.domain.trim().toLowerCase().replace(/^\./, '');
  if (!clearanceCookieDomainAllowed(allowedDomains, domain)) return undefined;
  if (
    typeof input.name !== 'string' ||
    typeof input.value !== 'string' ||
    !validCookieName(input.name) ||
    !validCookieValue(input.value)
  ) {
    return undefined;
  }
  const path = input.path.length === 0 ? '/' : input.path;
  if (!validCookiePath(path)) return undefined;
  if (typeof input.hostOnly !== 'boolean' || typeof input.secure !== 'boolean') return undefined;
  let expiresAt: number | undefined;
  if (input.expiresAt !== undefined) {
    if (typeof input.expiresAt !== 'number' || !Number.isFinite(input.expiresAt)) return undefined;
    if (input.expiresAt <= now) return undefined;
    const maxExpiry = now + MAX_CLEARANCE_COOKIE_LIFETIME_MS;
    expiresAt = Math.min(input.expiresAt, maxExpiry);
  }
  return {
    name: input.name,
    value: input.value,
    domain,
    hostOnly: input.hostOnly,
    path,
    secure: input.secure,
    expiresAt,
    clearance: true,
  };
}

function sealedKey(partition: string, directory: string): string {
  return hashKey(JSON.stringify(['mangaverse-provider-session', partition, directory]));
}

function emptyState(): PartitionState {
  return { cookies: [], tokens: {}, userAgent: undefined };
}

export function createProviderSessionStore(
  options: ProviderSessionStoreOptions,
): ProviderSessionStore {
  const now = options.now ?? Date.now;
  const platform = options.platform ?? process.platform;
  const readFileImpl = options.readFile ?? ((path: string) => readFile(path));
  const writeFileImpl =
    options.writeFile ??
    ((path: string, data: string | Buffer) => writeFile(path, data, { mode: 0o600, flush: true }));
  const renameImpl = options.rename ?? rename;
  const rmImpl = options.rm ?? ((path: string) => rm(path, { force: true }));
  const available = createSecureStorageProbe(options.storage);
  const states = new Map<string, PartitionState>();
  const loaded = new Set<string>();
  let tail: Promise<void> = Promise.resolve();

  const filePathFor = (partition: string): string =>
    join(options.directory, `provider-session-${hashKey(partition)}.sealed`);

  async function canPersist(): Promise<boolean> {
    if (!(await available())) return false;
    if (platform === 'linux') {
      const getBackend = options.storage.getSelectedStorageBackend;
      if (typeof getBackend !== 'function') return false;
      const backend = getBackend.call(options.storage);
      if (WEAK_LINUX_BACKENDS.has(backend.trim().toLowerCase())) return false;
    }
    return true;
  }

  function normalizeLoaded(value: unknown, partition: string): PartitionState {
    if (typeof value !== 'object' || value === null) return emptyState();
    const record = value as {
      readonly partition?: unknown;
      readonly cookies?: unknown;
      readonly tokens?: unknown;
      readonly userAgent?: unknown;
    };
    if (record.partition !== partition) return emptyState();
    const cookies: StoredCookie[] = [];
    if (Array.isArray(record.cookies)) {
      for (const entry of record.cookies) {
        if (typeof entry !== 'object' || entry === null) continue;
        const cookie = entry as Record<string, unknown>;
        if (
          typeof cookie['name'] !== 'string' ||
          typeof cookie['value'] !== 'string' ||
          typeof cookie['domain'] !== 'string' ||
          typeof cookie['hostOnly'] !== 'boolean' ||
          typeof cookie['path'] !== 'string' ||
          typeof cookie['secure'] !== 'boolean'
        ) {
          continue;
        }
        if (
          !validCookieName(cookie['name']) ||
          !validCookieValue(cookie['value']) ||
          !validCookieDomain(cookie['domain']) ||
          !validCookiePath(cookie['path'])
        ) {
          continue;
        }
        if (cookies.length >= MAX_COOKIES_PER_PARTITION) break;
        const expires = cookie['expiresAt'];
        const clearance = cookie['clearance'];
        cookies.push({
          name: cookie['name'],
          value: cookie['value'],
          domain: cookie['domain'],
          hostOnly: cookie['hostOnly'],
          path: cookie['path'],
          secure: cookie['secure'],
          expiresAt: typeof expires === 'number' && Number.isFinite(expires) ? expires : undefined,
          clearance: typeof clearance === 'boolean' ? clearance : false,
        });
      }
    }
    const tokens: Record<string, string> = {};
    if (typeof record.tokens === 'object' && record.tokens !== null) {
      for (const [slot, token] of Object.entries(record.tokens as Record<string, unknown>)) {
        if (typeof token === 'string' && token.length <= 8192) tokens[slot] = token;
      }
    }
    const userAgent =
      typeof record.userAgent === 'string' && isValidClearanceUserAgent(record.userAgent)
        ? record.userAgent
        : undefined;
    return { cookies, tokens, userAgent };
  }

  async function loadPartition(partition: string): Promise<PartitionState> {
    if (loaded.has(partition)) return states.get(partition) ?? emptyState();
    loaded.add(partition);
    let state = emptyState();
    if (await canPersist()) {
      const raw = await readFileImpl(filePathFor(partition)).catch(() => undefined);
      if (raw !== undefined) {
        const key = sealedKey(partition, options.directory);
        const decrypted = await options.storage
          .decryptStringAsync(Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'base64'))
          .catch(() => undefined);
        const result = decrypted?.result;
        if (result !== undefined && result.startsWith(`${key}:`)) {
          const parsed = parseBoundedJson(result.slice(key.length + 1), 8 * 1024 * 1024);
          if (parsed.ok) state = normalizeLoaded(parsed.value, partition);
        }
      }
    }
    states.set(partition, state);
    return state;
  }

  async function persist(partition: string, state: PartitionState): Promise<void> {
    if (!(await canPersist())) return;
    const key = sealedKey(partition, options.directory);
    const encrypted = await options.storage
      .encryptStringAsync(
        `${key}:${JSON.stringify({
          partition,
          cookies: state.cookies,
          tokens: state.tokens,
          ...(state.userAgent !== undefined ? { userAgent: state.userAgent } : {}),
        })}`,
      )
      .catch(() => undefined);
    if (encrypted === undefined) return;
    const path = filePathFor(partition);
    await writeFileImpl(`${path}.next`, encrypted).catch(() => undefined);
    await renameImpl(`${path}.next`, path).catch(() => undefined);
  }

  function withLock<T>(work: () => Promise<T>): Promise<T> {
    const run = tail.then(work, work);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function pruneExpired(state: PartitionState, currentTime: number): boolean {
    const before = state.cookies.length;
    const kept = state.cookies.filter(
      (cookie) => cookie.expiresAt === undefined || cookie.expiresAt > currentTime,
    );
    if (kept.length === before) return false;
    state.cookies.splice(0, state.cookies.length, ...kept);
    return true;
  }

  return {
    cookiesFor(partition, url) {
      return withLock(async () => {
        const state = await loadPartition(partition);
        const currentTime = now();
        if (pruneExpired(state, currentTime)) await persist(partition, state);
        const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
        const matches: string[] = [];
        for (const cookie of state.cookies) {
          if (cookie.hostOnly || !cookie.clearance) {
            if (cookie.domain !== host) continue;
          } else if (cookie.domain !== host && !host.endsWith(`.${cookie.domain}`)) {
            continue;
          }
          if (cookie.secure && url.protocol !== 'https:') continue;
          if (!pathMatches(cookie.path, url.pathname)) continue;
          if (cookie.expiresAt !== undefined && cookie.expiresAt <= currentTime) continue;
          matches.push(`${cookie.name}=${cookie.value}`);
        }
        return matches.length > 0 ? matches.join('; ') : undefined;
      });
    },

    storeSetCookie(partition, requestUrl, setCookie) {
      return withLock(async () => {
        if (setCookie === undefined) return;
        const headers = typeof setCookie === 'string' ? [setCookie] : [...setCookie];
        if (headers.length === 0) return;
        const state = await loadPartition(partition);
        const currentTime = now();
        let changed = false;
        for (const header of headers) {
          const parsed = parseSetCookie(header, requestUrl, currentTime);
          if (parsed === undefined) continue;
          const index = state.cookies.findIndex(
            (cookie) =>
              cookie.name === parsed.name &&
              cookie.domain === parsed.domain &&
              cookie.path === parsed.path,
          );
          if (parsed.remove) {
            if (index >= 0) {
              state.cookies.splice(index, 1);
              changed = true;
            }
            continue;
          }
          const cookie: StoredCookie = {
            name: parsed.name,
            value: parsed.value,
            domain: parsed.domain,
            hostOnly: parsed.hostOnly,
            path: parsed.path,
            secure: parsed.secure,
            expiresAt: parsed.expiresAt,
            clearance: false,
          };
          if (index >= 0) {
            state.cookies[index] = cookie;
          } else {
            if (state.cookies.length >= MAX_COOKIES_PER_PARTITION) state.cookies.shift();
            state.cookies.push(cookie);
          }
          changed = true;
        }
        if (changed) await persist(partition, state);
      });
    },

    storeClearanceCookies(partition, cookies, allowedDomains) {
      return withLock(async () => {
        if (cookies.length === 0 || allowedDomains.length === 0) return;
        const state = await loadPartition(partition);
        const currentTime = now();
        let changed = false;
        for (const input of cookies) {
          const parsed = normalizeClearanceCookie(input, allowedDomains, currentTime);
          if (parsed === undefined) continue;
          const index = state.cookies.findIndex(
            (cookie) =>
              cookie.name === parsed.name &&
              cookie.domain === parsed.domain &&
              cookie.path === parsed.path,
          );
          if (index >= 0) {
            state.cookies[index] = parsed;
          } else {
            if (state.cookies.length >= MAX_COOKIES_PER_PARTITION) state.cookies.shift();
            state.cookies.push(parsed);
          }
          changed = true;
        }
        if (changed) await persist(partition, state);
      });
    },

    setClearanceUserAgent(partition, userAgent) {
      return withLock(async () => {
        if (!isValidClearanceUserAgent(userAgent)) return;
        const state = await loadPartition(partition);
        state.userAgent = userAgent;
        await persist(partition, state);
      });
    },

    clearanceUserAgent(partition) {
      return withLock(async () => {
        const state = await loadPartition(partition);
        return state.userAgent;
      });
    },

    getToken(partition, slot) {
      return withLock(async () => {
        const state = await loadPartition(partition);
        return state.tokens[slot];
      });
    },

    setToken(partition, slot, value) {
      return withLock(async () => {
        if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(slot) || value.length > 8192) return;
        const state = await loadPartition(partition);
        state.tokens[slot] = value;
        await persist(partition, state);
      });
    },

    deleteToken(partition, slot) {
      return withLock(async () => {
        const state = await loadPartition(partition);
        if (!(slot in state.tokens)) return;
        delete state.tokens[slot];
        await persist(partition, state);
      });
    },

    clearPartition(partition) {
      return withLock(async () => {
        states.delete(partition);
        loaded.delete(partition);
        if (options.directory.length === 0) return;
        await rmImpl(filePathFor(partition)).catch(() => undefined);
      });
    },

    clearAll() {
      return withLock(async () => {
        if (options.directory.length === 0) {
          states.clear();
          loaded.clear();
          return;
        }
        const partitions = [...loaded];
        states.clear();
        loaded.clear();
        await Promise.all(
          partitions.map((partition) => rmImpl(filePathFor(partition)).catch(() => undefined)),
        );
      });
    },
  };
}

/** A memory-only store for tests and callers with no persistence directory. */
export function createMemoryProviderSessionStore(
  now: () => number = Date.now,
): ProviderSessionStore {
  return createProviderSessionStore({
    directory: '',
    storage: {
      isAsyncEncryptionAvailable: async () => false,
      encryptStringAsync: async () => {
        throw new Error('memory-only');
      },
      decryptStringAsync: async () => {
        throw new Error('memory-only');
      },
    },
    now,
    writeFile: async () => {
      throw new Error('memory-only');
    },
    readFile: async () => {
      throw new Error('memory-only');
    },
    rename: async () => undefined,
    rm: async () => undefined,
  });
}
