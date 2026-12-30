/**
 * The one strongly coordinated quota object for the deployment (S14).
 *
 * Cloudflare runs several isolates; an in-isolate bucket is not a quota. This
 * Durable Object owns every counter (account minute/daily, host minute, host
 * per-account share, in-flight host leases, endpoint/provider parks, refusal and
 * upstream 429 counters, shared daily budget) and serializes its turns, so two
 * isolates can never both spend the last unit. The gateway refuses closed when
 * the binding is missing or a call fails; KV is never used for strict atomic
 * budgets.
 *
 * It also keeps the last accepted policy bundle (policy-source.ts), for the same reason:
 * every isolate has to see one answer.
 */
import {
  createQuotaState,
  DEFAULT_LIMITS,
  normalizeQuotaState,
  quotaAccountTag,
  quotaAdmit,
  quotaCheckPark,
  quotaConsumeHost,
  quotaCountInvocation,
  quotaParkEndpoint,
  quotaParkProvider,
  quotaRecordRefusal,
  quotaReleaseHost,
  quotaStatus,
  readNonNegativeInt,
  readPositiveInt,
  type Admission,
  type HostConsumeInput,
  type HostConsumeResult,
  type InvocationDecision,
  type LimitConfig,
  type QuotaRefusal,
  type QuotaState,
  type QuotaStatus,
} from './limits.ts';
import { MAX_POLICY_BUNDLE_LENGTH } from './policy-bundle.ts';
import type { SavedBundle } from './policy-source.ts';

export interface QuotaEnv {
  readonly USER_RPM?: string;
  readonly USER_BURST?: string;
  readonly HOST_RPM?: string;
  readonly HOST_BURST?: string;
  readonly IMAGE_RPM?: string;
  readonly IMAGE_BURST?: string;
  readonly HOST_USER_SHARE_PERCENT?: string;
  readonly HOST_CONCURRENCY?: string;
  readonly HOST_CONCURRENCY_LEASE_MS?: string;
  readonly USER_DAILY_BUDGET?: string;
  readonly DAILY_KEPT_FOR_OTHERS?: string;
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
  | {
      readonly action: 'admit';
      readonly now: number;
      readonly userId: string;
      readonly holdMs?: number;
      readonly host?: Omit<HostConsumeInput, 'userId' | 'now' | 'holdMs'>;
    }
  | {
      readonly action: 'host';
      readonly now: number;
      readonly host: string;
      readonly endpoint: string;
      readonly userId: string;
      readonly providerId?: string;
      readonly holdMs?: number;
      readonly image?: boolean;
    }
  | {
      readonly action: 'release';
      readonly now: number;
      readonly host: string;
      readonly leaseId: string;
    }
  | {
      readonly action: 'park_check';
      readonly now: number;
      readonly providerId?: string;
      readonly host: string;
      readonly endpoint: string;
    }
  | {
      readonly action: 'park';
      readonly now: number;
      readonly providerId?: string;
      readonly domains?: readonly string[];
      readonly host?: string;
      readonly endpoint: string;
      readonly retryAfterMs: number;
    }
  | {
      readonly action: 'record_refusal';
      readonly now: number;
      readonly source: string;
      readonly scope: string;
    }
  | { readonly action: 'status'; readonly now: number };

export type QuotaActionResult =
  | (InvocationDecision & { readonly action: 'count' })
  | (QuotaStatus & { readonly action: 'status'; readonly ok: true })
  | ({ readonly action: 'admit'; readonly ok: true } & Admission)
  | ({ readonly action: 'host' } & HostConsumeResult)
  | ({ readonly action: 'release' } & { readonly ok: true })
  | ({ readonly action: 'park_check' } & ({ readonly ok: true } | QuotaRefusal))
  | { readonly action: 'park'; readonly ok: true }
  | { readonly action: 'record_refusal'; readonly ok: true };

export function quotaConfigFromEnv(env: QuotaEnv): LimitConfig {
  const dailyBudget = readPositiveInt(env.DAILY_BUDGET, DEFAULT_LIMITS.dailyBudget);
  // The reserve is bounded relative to a small test/staging budget so a
  // `DAILY_BUDGET=1` smoke still lets exactly one fetch through.
  const defaultReserve = Math.min(DEFAULT_LIMITS.dailyReserve, Math.floor(dailyBudget * 0.05));
  const rawSharePercent = readPositiveInt(
    env.HOST_USER_SHARE_PERCENT,
    DEFAULT_LIMITS.hostUserSharePercent,
  );
  return {
    userRpm: readPositiveInt(env.USER_RPM, DEFAULT_LIMITS.userRpm),
    userBurst: readPositiveInt(env.USER_BURST, DEFAULT_LIMITS.userBurst),
    hostRpm: readPositiveInt(env.HOST_RPM, DEFAULT_LIMITS.hostRpm),
    hostBurst: readPositiveInt(env.HOST_BURST, DEFAULT_LIMITS.hostBurst),
    imageRpm: readPositiveInt(env.IMAGE_RPM, DEFAULT_LIMITS.imageRpm),
    imageBurst: readPositiveInt(env.IMAGE_BURST, DEFAULT_LIMITS.imageBurst),
    hostUserSharePercent: Math.min(100, Math.max(1, rawSharePercent)),
    hostConcurrency: readPositiveInt(env.HOST_CONCURRENCY, DEFAULT_LIMITS.hostConcurrency),
    hostConcurrencyLeaseMs: readPositiveInt(
      env.HOST_CONCURRENCY_LEASE_MS,
      DEFAULT_LIMITS.hostConcurrencyLeaseMs,
    ),
    userDaily: readPositiveInt(env.USER_DAILY_BUDGET, DEFAULT_LIMITS.userDaily),
    dailyKeptForOthers: readNonNegativeInt(
      env.DAILY_KEPT_FOR_OTHERS,
      DEFAULT_LIMITS.dailyKeptForOthers,
    ),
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

function readString(value: unknown, maxLength: number): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
    ? value
    : undefined;
}

/** An absent or malformed hold counts every refusal, as before holds existed. */
function readHoldMs(value: unknown): { readonly holdMs?: number } {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? { holdMs: value } : {};
}

function parseHost(
  value: unknown,
): Omit<HostConsumeInput, 'userId' | 'now' | 'holdMs'> | undefined {
  if (!isRecord(value)) return undefined;
  const host = readString(value['host'], 253);
  const endpoint = readString(value['endpoint'], 512);
  const providerId =
    value['providerId'] === undefined ? undefined : readString(value['providerId'], 128);
  if (host === undefined || endpoint === undefined) return undefined;
  if (value['providerId'] !== undefined && providerId === undefined) return undefined;
  return {
    host,
    endpoint,
    ...(providerId !== undefined ? { providerId } : {}),
    ...(value['image'] === true ? { image: true } : {}),
  };
}

function parseAction(value: unknown): QuotaAction | undefined {
  if (!isRecord(value)) return undefined;
  const action = value['action'];
  const now = readNow(value['now']);
  if (now === undefined) return undefined;
  if (action === 'count' || action === 'status') return { action, now };
  if (action === 'admit') {
    const userId = readString(value['userId'], 128);
    if (userId === undefined) return undefined;
    const base = { action, now, userId, ...readHoldMs(value['holdMs']) } as const;
    if (value['host'] === undefined) return base;
    const host = parseHost(value['host']);
    return host === undefined ? undefined : { ...base, host };
  }
  if (action === 'host') {
    const host = parseHost(value);
    const userId = readString(value['userId'], 128);
    if (host === undefined || userId === undefined) return undefined;
    return { action, now, userId, ...host, ...readHoldMs(value['holdMs']) };
  }
  if (action === 'release') {
    const host = readString(value['host'], 253);
    const leaseId = readString(value['leaseId'], 128);
    if (host === undefined || leaseId === undefined) return undefined;
    return { action, now, host, leaseId };
  }
  if (action === 'park_check') {
    const host = readString(value['host'], 253);
    const endpoint = readString(value['endpoint'], 512);
    const providerId =
      value['providerId'] === undefined ? undefined : readString(value['providerId'], 128);
    if (host === undefined || endpoint === undefined) return undefined;
    if (value['providerId'] !== undefined && providerId === undefined) return undefined;
    return {
      action,
      now,
      host,
      endpoint,
      ...(providerId !== undefined ? { providerId } : {}),
    };
  }
  if (action === 'park') {
    const endpoint = readString(value['endpoint'], 512);
    const retryAfterMs = value['retryAfterMs'];
    if (endpoint === undefined) return undefined;
    if (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs) || retryAfterMs < 0) {
      return undefined;
    }
    const providerId =
      value['providerId'] === undefined ? undefined : readString(value['providerId'], 128);
    const host = value['host'] === undefined ? undefined : readString(value['host'], 253);
    if (value['providerId'] !== undefined && providerId === undefined) return undefined;
    if (value['host'] !== undefined && host === undefined) return undefined;
    let domains: string[] | undefined;
    if (value['domains'] !== undefined) {
      if (!Array.isArray(value['domains']) || value['domains'].length > 64) return undefined;
      domains = [];
      for (const domain of value['domains'] as unknown[]) {
        const clean = readString(domain, 253);
        if (clean === undefined) return undefined;
        domains.push(clean);
      }
    }
    return {
      action,
      now,
      endpoint,
      retryAfterMs,
      ...(providerId !== undefined ? { providerId } : {}),
      ...(host !== undefined ? { host } : {}),
      ...(domains !== undefined ? { domains } : {}),
    };
  }
  if (action === 'record_refusal') {
    const source = readString(value['source'], 64);
    const scope = readString(value['scope'], 64);
    if (source === undefined || scope === undefined) return undefined;
    if (!/^[a-z_]+$/.test(source) || !/^[a-z_]+$/.test(scope)) return undefined;
    return { action, now, source, scope };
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
  if (action.action === 'admit') {
    return { action: 'admit', ok: true, ...quotaAdmit(state, config, action, action.host) };
  }
  if (action.action === 'host') {
    const input: HostConsumeInput = {
      host: action.host,
      endpoint: action.endpoint,
      userId: action.userId,
      ...(action.providerId !== undefined ? { providerId: action.providerId } : {}),
      now: action.now,
      ...(action.holdMs !== undefined ? { holdMs: action.holdMs } : {}),
      ...(action.image === true ? { image: true } : {}),
    };
    return { action: 'host', ...quotaConsumeHost(state, config, input) };
  }
  if (action.action === 'release') {
    quotaReleaseHost(state, action.host, action.leaseId, action.now);
    return { action: 'release', ok: true };
  }
  if (action.action === 'park_check') {
    return {
      action: 'park_check',
      ...quotaCheckPark(state, action.providerId, action.host, action.endpoint, action.now),
    };
  }
  if (action.action === 'park') {
    if (action.providerId !== undefined && action.host !== undefined) {
      quotaParkProvider(state, config, {
        providerId: action.providerId,
        domains: action.domains ?? [],
        host: action.host,
        endpoint: action.endpoint,
        retryAfterMs: action.retryAfterMs,
        now: action.now,
      });
    } else {
      quotaParkEndpoint(state, action.endpoint, action.retryAfterMs, action.now);
      state.counters.upstream429 += 1;
      state.counters.parks += 1;
      if (action.host !== undefined) {
        state.counters.upstream429ByHost[action.host] =
          (state.counters.upstream429ByHost[action.host] ?? 0) + 1;
      }
    }
    return { action: 'park', ok: true };
  }
  quotaRecordRefusal(state, action.source, action.scope, action.now);
  return { action: 'record_refusal', ok: true };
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

  /** Stores text only; the gateway verifies a bundle before saving it and after reading it. */
  async handlePolicy(body: unknown): Promise<Response | undefined> {
    if (!isRecord(body)) return undefined;
    const { action, bundle, expectedVersion } = body;
    if (action !== 'policy_read' && action !== 'policy_save') return undefined;
    const saved = (await this.ctx.storage.get<SavedBundle>('policy')) ?? {
      bundle: null,
      version: 0,
    };
    if (action === 'policy_read') return Response.json({ ok: true, ...saved });
    if (readString(bundle, MAX_POLICY_BUNDLE_LENGTH) === undefined) {
      return Response.json({ error: 'bad_action' }, { status: 400 });
    }
    if (expectedVersion !== saved.version) return Response.json({ ok: true, saved: false });
    await this.ctx.storage.put('policy', { bundle, version: saved.version + 1 });
    return Response.json({ ok: true, saved: true });
  }

  async handle(request: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: 'bad_action' }, { status: 400 });
    }
    const policy = await this.handlePolicy(body);
    if (policy !== undefined) return policy;
    const action = parseAction(body);
    if (action === undefined) return Response.json({ error: 'bad_action' }, { status: 400 });
    const state = await this.load(action.now);
    const result = applyAction(
      state,
      this.config,
      'userId' in action
        ? { ...action, userId: await quotaAccountTag(state, action.userId, action.now) }
        : action,
    );
    // The free plan counts requests to this object like Worker requests, so a follow-up spends too.
    if (!['count', 'admit', 'status'].includes(action.action)) state.used += 1;
    await this.ctx.storage.put('quota', state);
    return Response.json(result, {
      headers: { 'cache-control': 'no-store' },
    });
  }
}
