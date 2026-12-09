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
}

export interface KillSwitch {
  /** Reads both lists and caches the last good snapshot for a failed read. */
  read(): Promise<KillSwitchState>;
  /** Whether `host` is disabled by pattern. */
  isHostDisabled(state: KillSwitchState, host: string): boolean;
  /** Whether `userId` is disabled exactly. */
  isUserDisabled(state: KillSwitchState, userId: string): boolean;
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

export function createKillSwitch(env: KillSwitchEnv): KillSwitch {
  let lastGood: KillSwitchState = { disabledHosts: [], disabledUsers: [] };
  let readInflight: Promise<KillSwitchState> | null = null;

  async function load(): Promise<KillSwitchState> {
    const kv = env.GATEWAY_KV;
    if (kv === undefined) return lastGood;
    try {
      const [hosts, users] = await Promise.all([
        kv.get('disabled-hosts'),
        kv.get('disabled-users'),
      ]);
      lastGood = { disabledHosts: parseList(hosts), disabledUsers: parseList(users) };
    } catch {
      // Keep the previous snapshot; never invalidate an applied takedown.
    }
    return lastGood;
  }

  return {
    read() {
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
  };
}
