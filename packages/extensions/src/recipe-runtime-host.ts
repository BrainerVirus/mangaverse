import type { AppError, AppResult } from '@app/shared';
import { err, ok } from '@app/shared';
import {
  createProviderRequestClient,
  fromRecipeRpcSafeError,
  isDeclaredRecipeHost,
  parseRecipeRpcMessage,
  recipeDocumentDigest,
  recipeError,
  recipeRuntimeKey,
  RECIPE_ENGINE_VERSION,
  RECIPE_ERROR_CODES,
  RECIPE_LIMITS,
  RECIPE_RPC_LIMITS,
  RECIPE_RPC_VERSION,
  toRecipeRpcSafeError,
  validateRecipeRequestIntent,
  type ProviderRequestClient,
  type Recipe,
  type RecipeErrorCode,
  type RecipeOperationName,
  type RecipeRuntimeResultMap,
  type RecipeRpcHostMessage,
  type RecipeRpcJobFields,
  type RecipeRpcMessage,
  type RequestGate,
} from '@app/extensions-sdk';

import type {
  RecipeRuntimeInstallation,
  RecipeRuntimePort,
  RecipeRuntimeRunContext,
} from './recipe-runtime.js';

/**
 * The host side of the recipe worker (S7, proposal §4 and §A.5 T3).
 *
 * The host owns every capability: the worker asks for a URL and this side
 * re-checks the installation identity, operation, declared domains, request
 * budget, rate gate and response size before and after I/O. A reply from an old
 * worker generation, a cancelled job or a document that was replaced is dropped.
 * A wedged worker is terminated and the next job starts a fresh one; a bad
 * recipe only fails its own jobs.
 *
 * The transport is injected so the same orchestration runs with a real module
 * Worker in the app and with a loopback worker in tests.
 */

export interface RecipeWorkerTransport {
  post(message: RecipeRpcHostMessage): void;
  subscribe(handler: (message: unknown) => void): () => void;
  terminate(): void;
}

export type RecipeWorkerFactory = () => RecipeWorkerTransport;

/** The injectable transport shape; avoids naming a network global in provider code. */
export type RecipeProviderFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface RecipeRuntimeHostOptions {
  readonly createWorker: RecipeWorkerFactory;
  /** Builds the transport for one provider; the callback sees redirect results. */
  readonly fetchFor: (providerId: string, onFinalUrl: (url: string) => void) => RecipeProviderFetch;
  readonly gateFor: (providerId: string) => RequestGate;
  /**
   * Whether this exact installation (provider, digest and renderer revision) is
   * still active. Checked before I/O, after redirects and before accepting a
   * result, so a replaced binding cannot write through an old worker.
   */
  readonly isAuthorized?: (providerId: string, recipeDigest: string, revision: number) => boolean;
  /** Soft cap: idle workers beyond this are terminated first. */
  readonly maxWorkers?: number;
  readonly jobTimeoutMs?: number;
  readonly loadTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  /**
   * A rolling per-provider accounting window across jobs. It is the host-side
   * shared budget: one page-heavy recipe cannot spend an unbounded burst even
   * when each individual job stays under its own cap. `requests` defaults to
   * 60 and `responseBytes` to 32 MiB per minute.
   */
  readonly providerBudget?: {
    readonly requests: number;
    readonly responseBytes: number;
    readonly windowMs: number;
  };
  readonly now?: () => number;
  readonly createJobId?: () => string;
}

export interface RecipeRuntimeHost {
  runtimeFor(installation: RecipeRuntimeInstallation): RecipeRuntimePort;
  /** Terminates workers whose installation is no longer installed. */
  retain(installations: Iterable<{ readonly providerId: string; readonly digest: string }>): void;
  /** Terminates one provider's worker, e.g. on disable or uninstall. */
  revoke(providerId: string): void;
  dispose(): void;
}

interface WorkerHandle {
  readonly transport: RecipeWorkerTransport;
  readonly generation: number;
  readonly unsubscribe: () => void;
}

interface Job {
  readonly id: string;
  readonly operation: RecipeOperationName;
  readonly params: Readonly<Record<string, unknown>>;
  readonly context: RecipeRuntimeRunContext;
  readonly revision: number;
  readonly requestIds: Set<string>;
  readonly finalUrls: string[];
  readonly resolve: (result: AppResult<unknown>) => void;
  readonly controller: AbortController;
  requestCount: number;
  responseBytes: number;
  cancelled: boolean;
  settled: boolean;
  watchdog: ReturnType<typeof setTimeout> | null;
}

interface ProviderSpend {
  windowStart: number;
  requests: number;
  responseBytes: number;
}

interface Entry {
  readonly key: string;
  readonly providerId: string;
  readonly digest: string;
  recipe: Recipe;
  revision: number;
  worker: WorkerHandle | null;
  generation: number;
  loaded: boolean;
  active: Job | null;
  readonly queue: Job[];
  lastUsed: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  loadTimer: ReturnType<typeof setTimeout> | null;
}

function staleError(): ReturnType<typeof recipeError> {
  return recipeError(
    RECIPE_ERROR_CODES.rpcStale,
    'This recipe is no longer the active installation.',
    { retryable: false },
  );
}

function cancelledError(): ReturnType<typeof recipeError> {
  return recipeError(RECIPE_ERROR_CODES.rpcCancelled, 'The recipe request was cancelled.', {
    retryable: false,
  });
}

function timeoutError(): ReturnType<typeof recipeError> {
  return recipeError(
    RECIPE_ERROR_CODES.rpcTimeout,
    'The recipe runtime did not finish in time and was restarted.',
    { retryable: true },
  );
}

function unavailableError(): ReturnType<typeof recipeError> {
  return recipeError(
    RECIPE_ERROR_CODES.rpcWorkerUnavailable,
    'The recipe runtime is not available in this app.',
    { retryable: false },
  );
}

function budgetError(
  message: string,
  details?: Readonly<Record<string, number>>,
): ReturnType<typeof recipeError> {
  return recipeError(RECIPE_ERROR_CODES.budgetLimit, message, details);
}

function protocolError(message: string): ReturnType<typeof recipeError> {
  return recipeError(RECIPE_ERROR_CODES.rpcProtocol, message);
}

function hostRefusal(code: RecipeErrorCode, message: string): ReturnType<typeof recipeError> {
  return recipeError(code, message);
}

function hostOf(url: string): string | undefined {
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') return undefined;
  if (parsed.username.length > 0 || parsed.password.length > 0) return undefined;
  return parsed.hostname;
}

export function createRecipeRuntimeHost(options: RecipeRuntimeHostOptions): RecipeRuntimeHost {
  const entries = new Map<string, Entry>();
  const now = options.now ?? Date.now;
  const maxWorkers = options.maxWorkers ?? 2;
  const jobTimeoutMs = options.jobTimeoutMs ?? 60_000;
  const loadTimeoutMs = options.loadTimeoutMs ?? 10_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 60_000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
  const providerBudget = options.providerBudget ?? {
    requests: 60,
    responseBytes: 32 * 1024 * 1024,
    windowMs: 60_000,
  };
  const providerSpend = new Map<string, ProviderSpend>();
  let jobCounter = 0;
  const nextJobId = (): string => options.createJobId?.() ?? `job-${++jobCounter}`;
  let disposed = false;

  /**
   * Accounts one request and/or response size against the provider's rolling
   * window. The caller refuses the work when this returns false; a blocked,
   * cancelled or stale job therefore cannot spend beyond the cap either.
   */
  const spendProvider = (providerId: string, requests: number, responseBytes: number): boolean => {
    const at = now();
    let spend = providerSpend.get(providerId);
    if (spend === undefined || at - spend.windowStart >= providerBudget.windowMs) {
      spend = { windowStart: at, requests: 0, responseBytes: 0 };
      providerSpend.set(providerId, spend);
    }
    spend.requests += requests;
    spend.responseBytes += responseBytes;
    return (
      spend.requests <= providerBudget.requests &&
      spend.responseBytes <= providerBudget.responseBytes
    );
  };

  const authorized = (entry: Entry, revision: number): boolean => {
    if (options.isAuthorized === undefined) return true;
    return options.isAuthorized(entry.providerId, entry.digest, revision);
  };

  const post = (handle: WorkerHandle, message: RecipeRpcHostMessage): void => {
    if (disposed) return;
    handle.transport.post(message);
  };

  const sendJob = (
    entry: Entry,
    fields: RecipeRpcJobFields,
    kind: 'load' | 'run' | 'cancel' | 'dispose',
    payload: unknown,
  ): void => {
    if (entry.worker === null) return;
    post(entry.worker, {
      rpcVersion: RECIPE_RPC_VERSION,
      ...fields,
      kind,
      payload,
    } as RecipeRpcHostMessage);
  };

  const fieldsFor = (entry: Entry, job: Job): RecipeRpcJobFields => ({
    jobId: job.id,
    instanceGeneration: entry.generation,
    providerId: entry.providerId,
    recipeDigest: entry.digest,
    operation: job.operation,
  });

  const clearJobTimers = (job: Job): void => {
    if (job.watchdog !== null) {
      clearTimeout(job.watchdog);
      job.watchdog = null;
    }
  };

  const clearEntryTimers = (entry: Entry): void => {
    if (entry.loadTimer !== null) {
      clearTimeout(entry.loadTimer);
      entry.loadTimer = null;
    }
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
  };

  const terminateWorker = (entry: Entry): void => {
    const worker = entry.worker;
    if (worker === null) return;
    worker.unsubscribe();
    worker.transport.terminate();
    entry.worker = null;
    entry.loaded = false;
  };

  const rejectQueue = (entry: Entry, error: unknown): void => {
    while (entry.queue.length > 0) {
      const job = entry.queue.shift();
      if (job === undefined) break;
      clearJobTimers(job);
      job.controller.abort(error);
      if (!job.settled) {
        job.settled = true;
        job.resolve(err(error as AppError));
      }
    }
  };

  const failEntry = (entry: Entry, error: unknown): void => {
    const active = entry.active;
    entry.active = null;
    clearEntryTimers(entry);
    terminateWorker(entry);
    if (active !== null && !active.settled) {
      active.settled = true;
      active.controller.abort(error);
      active.resolve(err(error as AppError));
    }
    rejectQueue(entry, error);
  };

  const settleJob = (entry: Entry, job: Job, result: AppResult<unknown>): void => {
    if (job.settled) return;
    job.settled = true;
    clearJobTimers(job);
    if (entry.active === job) entry.active = null;
    job.resolve(result);
    armIdle(entry);
    pump(entry);
  };

  const armIdle = (entry: Entry): void => {
    if (idleTimeoutMs <= 0) return;
    if (entry.idleTimer !== null) clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (entry.active !== null || entry.queue.length > 0) return;
      terminateWorker(entry);
    }, idleTimeoutMs);
  };

  const evictForCapacity = (except: Entry): void => {
    if (entries.size <= maxWorkers) return;
    for (const entry of entries.values()) {
      if (entries.size <= maxWorkers) return;
      if (entry === except) continue;
      if (entry.active === null && entry.queue.length === 0) {
        clearEntryTimers(entry);
        terminateWorker(entry);
        entries.delete(entry.key);
      }
    }
  };

  const sendLoad = (entry: Entry, job: Job): void => {
    const worker = entry.worker;
    if (worker === null) return;
    const fields = fieldsFor(entry, job);
    const generation = worker.generation;
    void recipeDocumentDigest(entry.recipe).then((digest) => {
      if (entry.worker?.generation !== generation || entry.active !== job) return;
      if (digest !== entry.digest) {
        failEntry(
          entry,
          recipeError(
            RECIPE_ERROR_CODES.rpcDigestMismatch,
            'The recipe document changed after review.',
          ),
        );
        return;
      }
      entry.loadTimer = setTimeout(() => {
        entry.loadTimer = null;
        failEntry(
          entry,
          recipeError(RECIPE_ERROR_CODES.rpcLoadFailed, 'The recipe runtime did not load in time.'),
        );
      }, loadTimeoutMs);
      sendJob(entry, fields, 'load', {
        recipe: entry.recipe,
        engineVersion: String(RECIPE_ENGINE_VERSION),
      });
    });
  };

  const startJob = (entry: Entry, job: Job): void => {
    if (entry.worker === null || !entry.loaded) return;
    const fields = fieldsFor(entry, job);
    job.requestCount = 0;
    job.responseBytes = 0;
    job.requestIds.clear();
    job.finalUrls.length = 0;
    job.watchdog = setTimeout(() => {
      job.watchdog = null;
      failEntry(entry, timeoutError());
    }, jobTimeoutMs);
    const v2 = entry.recipe.schemaVersion === 2;
    sendJob(entry, fields, 'run', {
      params: job.params,
      ...(v2 && job.context.contentSelection !== undefined
        ? { contentSelection: job.context.contentSelection }
        : {}),
      ...(v2 && job.context.continuation !== undefined
        ? { continuation: job.context.continuation }
        : {}),
    });
  };

  const ensureWorker = (entry: Entry, job: Job): void => {
    if (entry.worker !== null) {
      if (entry.loaded) startJob(entry, job);
      else sendLoad(entry, job);
      return;
    }
    evictForCapacity(entry);
    const generation = ++entry.generation;
    void Promise.resolve()
      .then(() => options.createWorker())
      .then(
        (transport) => {
          if (disposed || entry.active !== job || job.cancelled || job.settled) {
            transport.terminate();
            return;
          }
          const handle: WorkerHandle = {
            transport,
            generation,
            unsubscribe: () => undefined,
          };
          const unsubscribe = transport.subscribe((raw) => onWorkerMessage(entry, handle, raw));
          entry.worker = { ...handle, unsubscribe };
          entry.loaded = false;
          sendLoad(entry, job);
        },
        () => {
          failEntry(entry, unavailableError());
        },
      );
  };

  const pump = (entry: Entry): void => {
    if (disposed || entry.active !== null) return;
    const job = entry.queue.shift();
    if (job === undefined) return;
    if (job.settled || job.cancelled) {
      if (!job.settled) {
        job.settled = true;
        job.resolve(err(cancelledError()));
      }
      pump(entry);
      return;
    }
    if (!authorized(entry, job.revision)) {
      job.settled = true;
      job.resolve(err(staleError()));
      pump(entry);
      return;
    }
    entry.active = job;
    entry.lastUsed = now();
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    ensureWorker(entry, job);
  };

  const answerRequest = (
    entry: Entry,
    job: Job,
    message: Extract<RecipeRpcMessage, { kind: 'request' }>,
  ): void => {
    const fields = fieldsFor(entry, job);
    const requestId = message.payload.requestId;
    if (job.requestIds.has(requestId)) {
      respondError(
        entry,
        fields,
        requestId,
        RECIPE_ERROR_CODES.rpcProtocol,
        'Duplicate request id.',
      );
      return;
    }
    if (job.requestCount >= RECIPE_RPC_LIMITS.requestsPerJob) {
      respondError(
        entry,
        fields,
        requestId,
        RECIPE_ERROR_CODES.rpcRequestLimit,
        'The recipe made too many requests.',
      );
      return;
    }
    const intent = validateRecipeRequestIntent(entry.recipe, job.operation, {
      url: message.payload.url,
      method: message.payload.method,
      ...(message.payload.headers !== undefined ? { headers: message.payload.headers } : {}),
      timeoutMs: message.payload.timeoutMs,
    });
    if (!intent.ok) {
      respondError(
        entry,
        fields,
        requestId,
        intent.error.code as RecipeErrorCode,
        intent.error.message,
      );
      return;
    }
    const url = message.payload.url;
    const host = hostOf(url);
    if (host === undefined || !isDeclaredRecipeHost(entry.recipe.domains, host)) {
      respondError(
        entry,
        fields,
        requestId,
        RECIPE_ERROR_CODES.rpcRequestDenied,
        'The recipe requested an undeclared host.',
      );
      return;
    }
    if (!authorized(entry, job.revision)) {
      respondError(
        entry,
        fields,
        requestId,
        RECIPE_ERROR_CODES.rpcStale,
        'This recipe was replaced.',
      );
      return;
    }
    if (!spendProvider(entry.providerId, 1, 0)) {
      respondError(
        entry,
        fields,
        requestId,
        RECIPE_ERROR_CODES.budgetLimit,
        'The provider rolling request budget is exhausted.',
      );
      return;
    }
    job.requestIds.add(requestId);
    job.requestCount += 1;
    job.finalUrls.length = 0;

    const fetchImpl = options.fetchFor(entry.providerId, (finalUrl) => {
      job.finalUrls.push(finalUrl);
    });
    const client: ProviderRequestClient = createProviderRequestClient({
      fetchImpl,
      gate: options.gateFor(entry.providerId),
      defaultTimeoutMs: requestTimeoutMs,
    });
    const timeoutMs = Math.min(message.payload.timeoutMs, requestTimeoutMs);
    void client
      .request({
        url,
        method: 'GET',
        ...(message.payload.headers !== undefined ? { headers: message.payload.headers } : {}),
        timeoutMs,
        signal: job.controller.signal,
        ...(job.context.requestsPerMinute !== undefined
          ? { requestsPerMinute: job.context.requestsPerMinute }
          : {}),
        ...(job.context.maxGateWaitMs !== undefined
          ? { maxGateWaitMs: job.context.maxGateWaitMs }
          : {}),
      })
      .then(
        (result) => {
          if (entry.worker === null || entry.active !== job || job.settled) return;
          if (!result.ok) {
            respondSafe(entry, fields, requestId, {
              ok: false,
              error: toRecipeRpcSafeError(result.error),
            });
            return;
          }
          const redirected = job.finalUrls.some((finalUrl) => {
            const finalHost = hostOf(finalUrl);
            return (
              finalHost === undefined || !isDeclaredRecipeHost(entry.recipe.domains, finalHost)
            );
          });
          if (redirected) {
            respondSafe(entry, fields, requestId, {
              ok: false,
              error: toRecipeRpcSafeError(
                hostRefusal(
                  RECIPE_ERROR_CODES.rpcRequestDenied,
                  'A redirect left the declared domains.',
                ),
              ),
            });
            return;
          }
          if (utf8Length(result.value.bodyText) > RECIPE_LIMITS.responseBytes) {
            respondSafe(entry, fields, requestId, {
              ok: false,
              error: toRecipeRpcSafeError(
                recipeError(RECIPE_ERROR_CODES.responseLimit, 'The response body is too large.'),
              ),
            });
            return;
          }
          const bytes = utf8Length(result.value.bodyText);
          job.responseBytes += bytes;
          if (job.responseBytes > RECIPE_RPC_LIMITS.responseBytesPerJob) {
            respondSafe(entry, fields, requestId, {
              ok: false,
              error: toRecipeRpcSafeError(
                budgetError(
                  `The job exceeded ${RECIPE_RPC_LIMITS.responseBytesPerJob} response bytes.`,
                  { limit: RECIPE_RPC_LIMITS.responseBytesPerJob },
                ),
              ),
            });
            return;
          }
          if (!spendProvider(entry.providerId, 0, bytes)) {
            respondSafe(entry, fields, requestId, {
              ok: false,
              error: toRecipeRpcSafeError(
                budgetError('The provider rolling response-byte budget is exhausted.'),
              ),
            });
            return;
          }
          if (!authorized(entry, job.revision)) {
            respondError(
              entry,
              fields,
              requestId,
              RECIPE_ERROR_CODES.rpcStale,
              'This recipe was replaced.',
            );
            return;
          }
          respondSafe(entry, fields, requestId, {
            ok: true,
            status: result.value.status,
            bodyText: result.value.bodyText,
          });
        },
        (error: unknown) => {
          if (entry.worker === null || entry.active !== job || job.settled) return;
          respondSafe(entry, fields, requestId, {
            ok: false,
            error: toRecipeRpcSafeError(fromRecipeRpcSafeError(toRecipeRpcSafeError(error))),
          });
        },
      );
  };

  function utf8Length(value: string): number {
    return new TextEncoder().encode(value).byteLength;
  }

  const respondSafe = (
    entry: Entry,
    fields: RecipeRpcJobFields,
    requestId: string,
    outcome:
      | { readonly ok: true; readonly status: number; readonly bodyText: string }
      | { readonly ok: false; readonly error: ReturnType<typeof toRecipeRpcSafeError> },
  ): void => {
    if (entry.worker === null) return;
    entry.worker.transport.post({
      rpcVersion: RECIPE_RPC_VERSION,
      ...fields,
      kind: 'response',
      payload: { requestId, outcome },
    } as RecipeRpcHostMessage);
  };

  const respondError = (
    entry: Entry,
    fields: RecipeRpcJobFields,
    requestId: string,
    code: RecipeErrorCode,
    message: string,
  ): void => {
    respondSafe(entry, fields, requestId, {
      ok: false,
      error: toRecipeRpcSafeError(hostRefusal(code, message)),
    });
  };

  const onWorkerMessage = (entry: Entry, handle: WorkerHandle, raw: unknown): void => {
    if (disposed || entry.worker?.generation !== handle.generation) return;
    const parsed = parseRecipeRpcMessage(raw);
    if (!parsed.ok) {
      failEntry(entry, parsed.error);
      return;
    }
    const message = parsed.value;
    if (message.kind === 'hello') {
      if (message.engineVersion !== String(RECIPE_ENGINE_VERSION)) {
        failEntry(entry, protocolError('The recipe worker has a different engine version.'));
      }
      return;
    }
    const active = entry.active;
    if (active === null) return;
    const fields = fieldsFor(entry, active);
    if (
      message.jobId !== fields.jobId ||
      message.instanceGeneration !== fields.instanceGeneration ||
      message.providerId !== fields.providerId ||
      message.recipeDigest !== fields.recipeDigest ||
      message.operation !== fields.operation
    ) {
      failEntry(entry, protocolError('The recipe worker replied for a different job.'));
      return;
    }
    if (!authorized(entry, active.revision)) {
      failEntry(entry, staleError());
      return;
    }
    if (message.kind === 'loaded') {
      if (message.payload.engineVersion !== String(RECIPE_ENGINE_VERSION)) {
        failEntry(entry, protocolError('The recipe worker loaded a different engine version.'));
        return;
      }
      if (entry.loadTimer !== null) {
        clearTimeout(entry.loadTimer);
        entry.loadTimer = null;
      }
      entry.loaded = true;
      startJob(entry, active);
      return;
    }
    if (message.kind === 'request') {
      answerRequest(entry, active, message);
      return;
    }
    if (message.kind === 'result') {
      if (message.payload.outcome.ok) {
        settleJob(entry, active, ok(message.payload.outcome.value));
      } else {
        settleJob(entry, active, err(fromRecipeRpcSafeError(message.payload.outcome.error)));
      }
      return;
    }
    if (message.kind === 'error') {
      // A worker-side fatal error: the job cannot be trusted to continue.
      failEntry(entry, fromRecipeRpcSafeError(message.payload.error));
    }
  };

  const run = <K extends RecipeOperationName>(
    entry: Entry,
    operation: K,
    params: Readonly<Record<string, unknown>>,
    context: RecipeRuntimeRunContext,
    revision: number,
  ): Promise<AppResult<RecipeRuntimeResultMap[K]>> => {
    if (!authorized(entry, revision)) return Promise.resolve(err(staleError()));
    return new Promise<AppResult<RecipeRuntimeResultMap[K]>>((resolve) => {
      if (context.signal?.aborted === true) {
        resolve(err(cancelledError()));
        return;
      }
      const job: Job = {
        id: nextJobId(),
        operation,
        params,
        context,
        revision,
        requestIds: new Set(),
        finalUrls: [],
        resolve: resolve as (result: AppResult<unknown>) => void,
        controller: new AbortController(),
        requestCount: 0,
        responseBytes: 0,
        cancelled: false,
        settled: false,
        watchdog: null,
      };
      context.signal?.addEventListener(
        'abort',
        () => {
          if (job.settled) return;
          job.cancelled = true;
          job.controller.abort(cancelledError());
          if (entry.queue.includes(job)) {
            const index = entry.queue.indexOf(job);
            if (index >= 0) entry.queue.splice(index, 1);
            job.settled = true;
            job.resolve(err(cancelledError()));
            return;
          }
          if (entry.active === job) {
            if (entry.worker !== null)
              sendJob(entry, fieldsFor(entry, job), 'cancel', { reason: 'user' });
            failEntry(entry, cancelledError());
          }
        },
        { once: true },
      );
      entry.queue.push(job);
      pump(entry);
    });
  };

  return {
    runtimeFor(installation: RecipeRuntimeInstallation): RecipeRuntimePort {
      const key = recipeRuntimeKey(installation.providerId, installation.digest);
      const existing = entries.get(key);
      const target: Entry = existing ?? {
        key,
        providerId: installation.providerId,
        digest: installation.digest,
        recipe: installation.recipe,
        revision: installation.revision,
        worker: null,
        generation: 0,
        loaded: false,
        active: null,
        queue: [],
        lastUsed: now(),
        idleTimer: null,
        loadTimer: null,
      };
      if (existing === undefined) entries.set(key, target);
      else {
        target.recipe = installation.recipe;
        target.revision = installation.revision;
      }
      const revision = installation.revision;
      return {
        run: (operation, params, context = {}) =>
          run(target, operation, params, context, revision) as Promise<
            AppResult<RecipeRuntimeResultMap[typeof operation]>
          >,
      };
    },
    retain(
      installations: Iterable<{ readonly providerId: string; readonly digest: string }>,
    ): void {
      const keep = new Set(
        [...installations].map((item) => recipeRuntimeKey(item.providerId, item.digest)),
      );
      for (const [key, entry] of [...entries]) {
        if (!keep.has(key)) {
          failEntry(entry, staleError());
          entries.delete(key);
        }
      }
    },
    revoke(providerId: string): void {
      for (const [key, entry] of [...entries]) {
        if (entry.providerId !== providerId) continue;
        failEntry(entry, staleError());
        entries.delete(key);
      }
    },
    dispose(): void {
      disposed = true;
      for (const entry of entries.values()) {
        clearEntryTimers(entry);
        terminateWorker(entry);
        rejectQueue(entry, cancelledError());
        if (entry.active !== null && !entry.active.settled) {
          entry.active.settled = true;
          entry.active.controller.abort(cancelledError());
          entry.active.resolve(err(cancelledError()));
          entry.active = null;
        }
      }
      entries.clear();
    },
  };
}
