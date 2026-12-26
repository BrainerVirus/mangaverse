/**
 * The KV kill switch (proposal §4 Gateway v2 item 7, S14).
 *
 * KV is emergency deny/configuration with known propagation, never a strict
 * counter:
 *
 *   disabled-gateway    truthy value disables the whole proxy
 *   disabled-hosts      hosts/wildcards (existing takedown)
 *   disabled-providers  providerId, providerId@version or providerId#digest
 *   disabled-routes     the same tokens with `:operation`
 *   disabled-users      legacy list of Supabase user ids (`sub`)
 *   disabled-user:<sub> atomic per-user key (truthy disables that account)
 *   disabled-sessions   `sub:session_id` pairs
 *
 * A successful read is reused for `KILL_SWITCH_CACHE_MS` (30 s) to stay inside
 * the free KV read allowance. A failed refresh keeps the last good snapshot so
 * an applied takedown is never invalidated by a KV blip. A cold isolate with no
 * successful read refuses closed (`available:false`); a missing binding also
 * refuses closed instead of silently disabling every control.
 */
import { hostMatches } from './policy.ts';

export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
}

export interface KillSwitchEnv {
  readonly GATEWAY_KV?: KvNamespaceLike;
}

export interface KillSwitchState {
  readonly disabledHosts: readonly string[];
  readonly disabledUsers: readonly string[];
  /** `sub:sid` pairs (lowercased): the emergency per-session kill (S5). */
  readonly disabledSessions: readonly string[];
  /** Provider/version/digest tokens (lowercased). */
  readonly disabledProviders: readonly string[];
  /** Provider/version/digest plus `:operation` tokens (lowercased). */
  readonly disabledRoutes: readonly string[];
  /** Whole-proxy emergency stop. */
  readonly gatewayDisabled: boolean;
  /** False only before any successful read; the gateway then fails closed. */
  readonly available: boolean;
}

export interface UserKillDecision {
  /** False only before any successful read for this user; the gateway then fails closed. */
  readonly available: boolean;
  readonly disabled: boolean;
}

export interface KillSwitch {
  /** Reads every list once per cache window and keeps the last good snapshot. */
  read(): Promise<KillSwitchState>;
  /** Reads the atomic per-user key (`disabled-user:<userId>`) once per cache window. */
  readUserDisabled(userId: string): Promise<UserKillDecision>;
  isHostDisabled(state: KillSwitchState, host: string): boolean;
  isUserDisabled(state: KillSwitchState, userId: string): boolean;
  isSessionDisabled(state: KillSwitchState, userId: string, sessionId: string | undefined): boolean;
  isProviderDisabled(
    state: KillSwitchState,
    providerId: string,
    version: string | undefined,
    digest: string | undefined,
  ): boolean;
  isRouteDisabled(
    state: KillSwitchState,
    providerId: string,
    version: string | undefined,
    digest: string | undefined,
    operation: string | undefined,
  ): boolean;
  isGatewayDisabled(state: KillSwitchState): boolean;
}

const EMPTY_STATE: KillSwitchState = {
  disabledHosts: [],
  disabledUsers: [],
  disabledSessions: [],
  disabledProviders: [],
  disabledRoutes: [],
  gatewayDisabled: false,
  available: false,
};

const KILL_KEYS = [
  'disabled-gateway',
  'disabled-hosts',
  'disabled-providers',
  'disabled-routes',
  'disabled-users',
  'disabled-sessions',
] as const;

function parseList(raw: string | null): readonly string[] {
  if (raw === null) return [];
  const trimmed = raw.trim();
  if (trimmed.length === 0) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((entry): entry is string => typeof entry === 'string')
          .map((entry) => entry.trim().toLowerCase())
          .filter((entry) => entry.length > 0);
      }
    } catch {
      return [];
    }
  }
  return trimmed
    .split(/[\n,]/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}

function parseGatewayDisabled(raw: string | null): boolean {
  if (raw === null) return false;
  const value = raw.trim().toLowerCase();
  if (value.length === 0) return false;
  return !(value === '0' || value === 'false' || value === 'off' || value === 'no');
}

/** How long one successful KV read is reused by this isolate. */
export const KILL_SWITCH_CACHE_MS = 30_000;
/** Prefix for atomic per-user revocation keys (`disabled-user:<sub_lowercase>`). */
export const DISABLED_USER_KEY_PREFIX = 'disabled-user:';
const MAX_USER_CACHE_ENTRIES = 1_000;

function providerKeys(
  providerId: string,
  version: string | undefined,
  digest: string | undefined,
): readonly string[] {
  const base = providerId.trim().toLowerCase();
  const keys = [base];
  const normalizedVersion = version?.trim().toLowerCase();
  const normalizedDigest = digest?.trim().toLowerCase();
  if (normalizedVersion !== undefined && normalizedVersion.length > 0) {
    keys.push(`${base}@${normalizedVersion}`);
  }
  if (normalizedDigest !== undefined && normalizedDigest.length > 0) {
    keys.push(`${base}#${normalizedDigest}`);
  }
  if (
    normalizedVersion !== undefined &&
    normalizedVersion.length > 0 &&
    normalizedDigest !== undefined &&
    normalizedDigest.length > 0
  ) {
    keys.push(`${base}@${normalizedVersion}#${normalizedDigest}`);
  }
  return keys;
}

function routeKeys(
  providerId: string,
  version: string | undefined,
  digest: string | undefined,
  operation: string | undefined,
): readonly string[] {
  const keys = providerKeys(providerId, version, digest);
  if (operation === undefined || operation.length === 0) return keys;
  const normalized = operation.trim().toLowerCase();
  return keys.map((key) => `${key}:${normalized}`);
}

export function createKillSwitch(
  env: KillSwitchEnv,
  now: () => number = () => Date.now(),
): KillSwitch {
  let lastGood: KillSwitchState | null = null;
  /** When `lastGood` was last read successfully; a failed read never refreshes it. */
  let readAt: number | null = null;
  let readInflight: Promise<KillSwitchState> | null = null;
  const userCache = new Map<string, { readonly disabled: boolean; readonly readAt: number }>();
  const userInflight = new Map<string, Promise<UserKillDecision>>();

  function pruneUserCache(currentTime: number): void {
    if (userCache.size < MAX_USER_CACHE_ENTRIES) return;
    for (const [key, entry] of userCache) {
      if (currentTime - entry.readAt >= KILL_SWITCH_CACHE_MS) userCache.delete(key);
    }
    while (userCache.size >= MAX_USER_CACHE_ENTRIES) {
      const oldest = userCache.keys().next().value;
      if (oldest === undefined) break;
      userCache.delete(oldest);
    }
  }

  async function loadUserDisabled(normalizedUserId: string): Promise<UserKillDecision> {
    const kv = env.GATEWAY_KV;
    const previous = userCache.get(normalizedUserId);
    if (kv === undefined) {
      return previous !== undefined
        ? { available: true, disabled: previous.disabled }
        : { available: false, disabled: false };
    }
    const startedAt = now();
    try {
      const raw = await kv.get(`${DISABLED_USER_KEY_PREFIX}${normalizedUserId}`);
      const disabled = parseGatewayDisabled(raw);
      pruneUserCache(startedAt);
      userCache.delete(normalizedUserId);
      userCache.set(normalizedUserId, { disabled, readAt: startedAt });
      return { available: true, disabled };
    } catch {
      // Keep the last known decision on a KV blip; fail closed on a cold miss.
      return previous !== undefined
        ? { available: true, disabled: previous.disabled }
        : { available: false, disabled: false };
    }
  }

  async function load(): Promise<KillSwitchState> {
    const kv = env.GATEWAY_KV;
    if (kv === undefined) {
      return lastGood ?? EMPTY_STATE;
    }
    const startedAt = now();
    try {
      const values = await Promise.all(KILL_KEYS.map((key) => kv.get(key)));
      lastGood = {
        disabledGateway: parseGatewayDisabled(values[0] ?? null),
        disabledHosts: parseList(values[1] ?? null),
        disabledProviders: parseList(values[2] ?? null),
        disabledRoutes: parseList(values[3] ?? null),
        disabledUsers: parseList(values[4] ?? null),
        disabledSessions: parseList(values[5] ?? null),
        available: true,
      };
      readAt = startedAt;
      return lastGood;
    } catch {
      // A failed refresh keeps the previous snapshot, never invalidates an applied
      // takedown. A cold isolate has nothing to keep and the caller must fail closed.
      return lastGood ?? EMPTY_STATE;
    }
  }

  return {
    read() {
      if (readAt !== null && now() - readAt < KILL_SWITCH_CACHE_MS) {
        return Promise.resolve(lastGood ?? EMPTY_STATE);
      }
      if (readInflight !== null) return readInflight;
      readInflight = load().finally(() => {
        readInflight = null;
      });
      return readInflight;
    },
    readUserDisabled(userId) {
      const normalized = userId.trim().toLowerCase();
      const cached = userCache.get(normalized);
      if (cached !== undefined && now() - cached.readAt < KILL_SWITCH_CACHE_MS) {
        return Promise.resolve({ available: true, disabled: cached.disabled });
      }
      const inflight = userInflight.get(normalized);
      if (inflight !== undefined) return inflight;
      const promise = loadUserDisabled(normalized).finally(() => {
        userInflight.delete(normalized);
      });
      userInflight.set(normalized, promise);
      return promise;
    },
    isHostDisabled(state, host) {
      return hostMatches(state.disabledHosts, host);
    },
    isUserDisabled(state, userId) {
      return state.disabledUsers.includes(userId.trim().toLowerCase());
    },
    isSessionDisabled(state, userId, sessionId) {
      if (sessionId === undefined || sessionId.length === 0) return false;
      return state.disabledSessions.includes(
        `${userId.trim().toLowerCase()}:${sessionId.trim().toLowerCase()}`,
      );
    },
    isProviderDisabled(state, providerId, version, digest) {
      const keys = providerKeys(providerId, version, digest);
      return keys.some((key) => state.disabledProviders.includes(key));
    },
    isRouteDisabled(state, providerId, version, digest, operation) {
      const keys = routeKeys(providerId, version, digest, operation);
      return keys.some((key) => state.disabledRoutes.includes(key));
    },
    isGatewayDisabled(state) {
      return state.disabledGateway;
    },
  };
}
