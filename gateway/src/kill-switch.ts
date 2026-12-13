/**
 * The KV kill switch (spec: "Takedown request — recipe disabled at once by a KV
 * kill switch"). Two keys, read on every request:
 *
 *   disabled-hosts  a JSON array (or newline list) of hosts / wildcard patterns
 *   disabled-users  a JSON array (or newline list) of Supabase user ids (`sub`)
 *
 * The binding is optional: local `wrangler dev` runs without a KV namespace and
 * the switch then disables nothing. In production, create the namespace, bind it
 * as `GATEWAY_KV`, and write the keys (see gateway/README.md).
 *
 * A KV read failure keeps the last good values instead of failing every request
 * open or closed: a takedown stays applied from the previous read, and a cold
 * isolate with no successful read yet disables nothing. That trade-off is
 * documented in the README.
 *
 * A successful read is reused for `KILL_SWITCH_CACHE_MS`. Free KV allows 100,000
 * reads a day, and reading both keys on every request would spend that at 50,000
 * requests, half the Workers allowance (#500). KV itself propagates a write within
 * about 60 s, so the isolate cache adds at most 30 s to a takedown.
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
}

export interface KillSwitch {
  /** Reads both lists and caches the last good snapshot for a failed read. */
  read(): Promise<KillSwitchState>;
  /** Whether `host` is disabled by pattern. */
  isHostDisabled(state: KillSwitchState, host: string): boolean;
  /** Whether `userId` is disabled exactly. */
  isUserDisabled(state: KillSwitchState, userId: string): boolean;
  /** Whether the `(userId, sessionId)` pair is disabled exactly. */
  isSessionDisabled(state: KillSwitchState, userId: string, sessionId: string | undefined): boolean;
}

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

/** How long one successful KV read is reused by this isolate. */
export const KILL_SWITCH_CACHE_MS = 30_000;

export function createKillSwitch(
  env: KillSwitchEnv,
  now: () => number = () => Date.now(),
): KillSwitch {
  let lastGood: KillSwitchState = { disabledHosts: [], disabledUsers: [], disabledSessions: [] };
  /** When `lastGood` was last read successfully; a failed read never refreshes it. */
  let readAt: number | null = null;
  let readInflight: Promise<KillSwitchState> | null = null;

  async function load(): Promise<KillSwitchState> {
    const kv = env.GATEWAY_KV;
    if (kv === undefined) return lastGood;
    const startedAt = now();
    try {
      const [hosts, users, sessions] = await Promise.all([
        kv.get('disabled-hosts'),
        kv.get('disabled-users'),
        kv.get('disabled-sessions'),
      ]);
      lastGood = {
        disabledHosts: parseList(hosts),
        disabledUsers: parseList(users),
        disabledSessions: parseList(sessions),
      };
      readAt = startedAt;
    } catch {
      // Keep the previous snapshot; never invalidate an applied takedown. The next
      // request retries, because `readAt` is unchanged.
    }
    return lastGood;
  }

  return {
    read() {
      if (readAt !== null && now() - readAt < KILL_SWITCH_CACHE_MS) {
        return Promise.resolve(lastGood);
      }
      if (readInflight !== null) return readInflight;
      readInflight = load().finally(() => {
        readInflight = null;
      });
      return readInflight;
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
  };
}
