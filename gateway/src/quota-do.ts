/**
 * The one strongly coordinated quota object for the deployment (S14).
 *
 * Cloudflare runs several isolates; an in-isolate bucket is not a quota. This
 * Durable Object owns every counter (account minute/daily, host minute, endpoint
 * park, shared daily budget) and serializes its turns, so two isolates can never
 * both spend the last unit. The gateway refuses closed when the binding is
 * missing or a call fails; KV is never used for strict atomic budgets.
 */
import {
  createQuotaState,
  DEFAULT_LIMITS,
  normalizeQuotaState,
  quotaConsumeHost,
  quotaConsumeUser,
  quotaCountInvocation,
  quotaParkEndpoint,
  quotaStatus,
  readNonNegativeInt,
  readPositiveInt,
  type InvocationDecision,
  type LimitConfig,
  type QuotaRefusal,
  type QuotaState,
  type QuotaStatus,
} from './limits.ts';

export interface QuotaEnv {
  readonly USER_RPM?: string;
  readonly HOST_RPM?: string;
  readonly USER_DAILY_BUDGET?: string;
  readonly DAILY_BUDGET?: string;
  readonly DAILY_BUDGET_RESERVE?: string;
}

export interface DurableObjectStorageLike {
  get<T>(key: string): Promise<T | undefined> | T | undefined;
  put(key: string, value: unknown): Promise<void> | void;
}

export interface DurableObjectStateLike {
  readonly storage: DurableObjectStorageLike;
}

type QuotaAction =
  | { readonly action: 'count'; readonly now: number }
  | { readonly action: 'user'; readonly now: number; readonly userId: string }
  | {
      readonly action: 'host';
      readonly now: number;
      readonly host: string;
      readonly endpoint: string;
    }
  | {
      readonly action: 'park';
      readonly now: number;
      readonly endpoint: string;
      readonly retryAfterMs: number;
    }
  | { readonly action: 'status'; readonly now: number };

export type QuotaActionResult =
  | (InvocationDecision & { readonly action: 'count' })
  | (QuotaStatus & { readonly action: 'status'; readonly ok: true })
  | ({ readonly action: 'user' } & ({ readonly ok: true } | QuotaRefusal))
  | ({ readonly action: 'host' } & ({ readonly ok: true } | QuotaRefusal))
  | { readonly action: 'park'; readonly ok: true };

export function quotaConfigFromEnv(env: QuotaEnv): LimitConfig {
  const dailyBudget = readPositiveInt(env.DAILY_BUDGET, DEFAULT_LIMITS.dailyBudget);
  // The reserve is bounded relative to a small test/staging budget so a
  // `DAILY_BUDGET=1` smoke still lets exactly one fetch through.
  const defaultReserve = Math.min(DEFAULT_LIMITS.dailyReserve, Math.floor(dailyBudget * 0.05));
  return {
    userRpm: readPositiveInt(env.USER_RPM, DEFAULT_LIMITS.userRpm),
    hostRpm: readPositiveInt(env.HOST_RPM, DEFAULT_LIMITS.hostRpm),
    userDaily: readPositiveInt(env.USER_DAILY_BUDGET, DEFAULT_LIMITS.userDaily),
    dailyBudget,
    dailyReserve: readNonNegativeInt(env.DAILY_BUDGET_RESERVE, defaultReserve),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNow(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function parseAction(value: unknown): QuotaAction | undefined {
  if (!isRecord(value)) return undefined;
  const action = value['action'];
  const now = readNow(value['now']);
  if (now === undefined) return undefined;
  if (action === 'count' || action === 'status') return { action, now };
  if (action === 'user') {
    const userId = value['userId'];
    if (typeof userId !== 'string' || userId.length === 0 || userId.length > 128) return undefined;
    return { action, now, userId };
  }
  if (action === 'host') {
    const host = value['host'];
    const endpoint = value['endpoint'];
    if (typeof host !== 'string' || host.length === 0 || host.length > 253) return undefined;
    if (typeof endpoint !== 'string' || endpoint.length === 0 || endpoint.length > 512) {
      return undefined;
    }
    return { action, now, host, endpoint };
  }
  if (action === 'park') {
    const endpoint = value['endpoint'];
    const retryAfterMs = value['retryAfterMs'];
    if (typeof endpoint !== 'string' || endpoint.length === 0 || endpoint.length > 512) {
      return undefined;
    }
    if (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs) || retryAfterMs < 0) {
      return undefined;
    }
    return { action, now, endpoint, retryAfterMs };
  }
  return undefined;
}

function applyAction(
  state: QuotaState,
  config: LimitConfig,
  action: QuotaAction,
): QuotaActionResult {
  if (action.action === 'count') {
    return { action: 'count', ...quotaCountInvocation(state, config, action.now) };
  }
  if (action.action === 'status') {
    return { action: 'status', ok: true, ...quotaStatus(state, config, action.now) };
  }
  if (action.action === 'user') {
    return { action: 'user', ...quotaConsumeUser(state, config, action.userId, action.now) };
  }
  if (action.action === 'host') {
    return {
      action: 'host',
      ...quotaConsumeHost(state, config, action.host, action.endpoint, action.now),
    };
  }
  quotaParkEndpoint(state, action.endpoint, action.retryAfterMs, action.now);
  return { action: 'park', ok: true };
}

/**
 * The Durable Object class named by `wrangler.jsonc`. It is exported from
 * `worker.ts`; the class is plain TypeScript so the Node test harness can
 * instantiate it with a fake storage and share one instance across two gateway
 * instances to model two isolates hitting the same object.
 */
export class QuotaDurableObject {
  ctx;
  config;
  state = null;
  queue = Promise.resolve();

  constructor(ctx: DurableObjectStateLike, env: QuotaEnv) {
    this.ctx = ctx;
    this.config = quotaConfigFromEnv(env);
  }

  fetch(request: Request): Promise<Response> {
    const run = this.queue.then(() => this.handle(request));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async load(now: number): Promise<QuotaState> {
    if (this.state !== null) return this.state;
    const stored = await this.ctx.storage.get('quota');
    this.state = normalizeQuotaState(stored, now);
    return this.state;
  }

  async handle(request: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: 'bad_action' }, { status: 400 });
    }
    const action = parseAction(body);
    if (action === undefined) return Response.json({ error: 'bad_action' }, { status: 400 });
    const state = await this.load(action.now);
    const result = applyAction(state, this.config, action);
    await this.ctx.storage.put('quota', state);
    return Response.json(result, {
      headers: { 'cache-control': 'no-store' },
    });
  }
}
