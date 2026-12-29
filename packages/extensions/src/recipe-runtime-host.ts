import type { AppError, AppResult } from '@app/shared';
import { err, isPlainObject, ok } from '@app/shared';
import {
  createProviderRequestClient,
  fromRecipeRpcSafeError,
  isDeclaredRecipeHost,
  parseChapterContinuation,
  parseRecipeIntentUrl,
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
  type RecipeOperationV2,
  type RecipeRuntimeResultMap,
  type RecipeTransportSurface,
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

/** How much of an answer an observer gets to see. */
const RECIPE_BODY_PREVIEW_CHARS = 4 * 1024;
const RESULT_SAMPLE_SIZE = 5;

/** Copies a truncated slice so V8 does not retain the full response buffer. */
function detachPreview(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return new TextDecoder().decode(new TextEncoder().encode(text.slice(0, maxChars)));
}

interface RecipeRunEventBase {
  readonly providerId: string;
  readonly operation: RecipeOperationName;
  readonly at: number;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  /** The recipe field the error is about. */
  readonly errorField?: string;
}

/**
 * What a recipe did, for the developer's request view. Request headers are left out because
 * they can hold a login; the address and the body come as they are, so the receiver redacts them.
 */
export type RecipeRunEvent =
  | (RecipeRunEventBase & {
      readonly kind: 'request';
      readonly step: number;
      readonly method: string;
      readonly url: string;
      /** From the moment it left, without the wait for its turn. Absent when it never left. */
      readonly durationMs?: number;
      readonly status?: number;
      readonly bytes?: number;
      readonly bodyPreview?: string;
    })
  | (RecipeRunEventBase & {
      readonly kind: 'result';
      readonly count: number;
      /** The first results, as the app receives them. */
      readonly results: readonly unknown[];
    });

interface AskedRequest {
  readonly step: number;
  readonly method: string;
  readonly url: string;
  sentAt?: number;
  status?: number;
  bytes?: number;
  bodyPreview?: string;
}

function errorFacts({ code, message, details }: AppError) {
  const field = details?.['field'];
  return {
    errorCode: code,
    errorMessage: message,
    ...(typeof field === 'string' ? { errorField: field } : {}),
  };
}

function resultFacts(result: AppResult<unknown>) {
  if (!result.ok) return { count: 0, results: [], ...errorFacts(result.error) };
  const { value } = result;
  const items = isPlainObject(value) && Array.isArray(value['items']) ? value['items'] : value;
  const results: readonly unknown[] = Array.isArray(items) ? items : [items];
  return { count: results.length, results: results.slice(0, RESULT_SAMPLE_SIZE) };
}

export interface RecipeRuntimeHostOptions {
  /** Told about every request and result, for the developer's request view. */
  readonly onEvent?: (event: RecipeRunEvent) => void;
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
  /** Maximum concurrent jobs per provider worker (default 1). */
  readonly maxConcurrentJobs?: number;
  readonly jobTimeoutMs?: number;
  readonly loadTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  /**
   * A rolling per-provider accounting window across jobs. It is the host-side
   * shared budget: one page-heavy recipe cannot spend an unbounded burst even
   * when each individual job stays under its own cap. `requests` defaults to
   * 180 and `responseBytes` to 32 MiB per minute.
   */
  readonly providerBudget?: {
    readonly requests: number;
    readonly responseBytes: number;
    readonly windowMs: number;
  };
  readonly now?: () => number;
  readonly createJobId?: () => string;
  /**
   * Transport surface policy. Web and gateway paths permit reviewed GET and
   * reviewed form/JSON POST while refusing HEAD, GraphQL, context headers and
   * isolated state; only the desktop host passes `'desktop'`. Defaults to the
   * restrictive `'web'` surface.
   */
  readonly surface?: RecipeTransportSurface;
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
  /** Requests without an answer yet; kept only for an observer. */
  readonly asked: Map<string, AskedRequest>;
  readonly finalUrls: string[];
  readonly resolve: (result: AppResult<unknown>) => void;
  readonly controller: AbortController;
  requestCount: number;
  responseBytes: number;
  cancelled: boolean;
  settled: boolean;
  watchdog: ReturnType<typeof setTimeout> | null;
}

interface ProviderSpendEvent {
  readonly at: number;
  readonly requests: number;
  readonly bytes: number;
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
  readonly active: Map<string, Job>;
  readonly cancelledJobIds: Set<string>;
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
  const parsed = parseRecipeIntentUrl(url);
  return parsed.ok ? parsed.value.hostname : undefined;
}

interface CappedBody {
  readonly bytes: number;
  readonly text: string;
  readonly truncated: boolean;
}

/** Reads at most `cap` body bytes without buffering an unbounded response. */
async function readResponseCapped(response: Response, cap: number): Promise<CappedBody> {
  if (response.body === null) return { bytes: 0, text: '', truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
    const remaining = cap - bytes;
    if (chunk.byteLength > remaining) {
      if (remaining > 0) chunks.push(chunk.slice(0, remaining));
      bytes += Math.max(0, remaining);
      truncated = true;
      void reader.cancel();
      break;
    }
    chunks.push(chunk);
    bytes += chunk.byteLength;
    if (bytes >= cap) {
      truncated = true;
      void reader.cancel();
      break;
    }
  }
  const combined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, text: new TextDecoder().decode(combined), truncated };
}

export function createRecipeRuntimeHost(options: RecipeRuntimeHostOptions): RecipeRuntimeHost {
  const entries = new Map<string, Entry>();
  const now = options.now ?? Date.now;
  const maxWorkers = options.maxWorkers ?? 5;
  const maxConcurrentJobs = Math.max(1, Math.floor(options.maxConcurrentJobs ?? 1));
  const jobTimeoutMs = options.jobTimeoutMs ?? 60_000;
  const loadTimeoutMs = options.loadTimeoutMs ?? 10_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 60_000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
  const surface: RecipeTransportSurface = options.surface ?? 'web';
  const providerBudget = options.providerBudget ?? {
    requests: 180,
    responseBytes: 32 * 1024 * 1024,
    windowMs: 60_000,
  };
  const providerSpend = new Map<string, ProviderSpendEvent[]>();
  let jobCounter = 0;
  const nextJobId = (): string => options.createJobId?.() ?? `job-${++jobCounter}`;
  let disposed = false;

  const providerEvents = (providerId: string): ProviderSpendEvent[] => {
    const existing = providerSpend.get(providerId);
    if (existing === undefined) return [];
    const cutoff = now() - providerBudget.windowMs;
    let first = 0;
    while (first < existing.length && (existing[first]?.at ?? 0) <= cutoff) first += 1;
    if (first === 0) return existing;
    const kept = existing.slice(first);
    if (kept.length === 0) providerSpend.delete(providerId);
    else providerSpend.set(providerId, kept);
    return kept;
  };

  const providerTotals = (
    providerId: string,
  ): { readonly requests: number; readonly bytes: number } => {
    let requests = 0;
    let bytes = 0;
    for (const event of providerEvents(providerId)) {
      requests += event.requests;
      bytes += event.bytes;
    }
    return { requests, bytes };
  };

  /** True sliding window: every request/byte event decays independently as it ages out. */
  const admitProviderRequest = (providerId: string): boolean => {
    const totals = providerTotals(providerId);
    if (totals.requests + 1 > providerBudget.requests) return false;
    const events = providerSpend.get(providerId) ?? [];
    events.push({ at: now(), requests: 1, bytes: 0 });
    providerSpend.set(providerId, events);
    return true;
  };

  const providerRemainingBytes = (providerId: string): number =>
    Math.max(0, providerBudget.responseBytes - providerTotals(providerId).bytes);

  const recordProviderBytes = (providerId: string, bytes: number): void => {
    if (bytes <= 0) return;
    const events = providerSpend.get(providerId) ?? [];
    events.push({ at: now(), requests: 0, bytes });
    providerSpend.set(providerId, events);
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
    entry.cancelledJobIds.clear();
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
    const activeJobs = [...entry.active.values()];
    entry.active.clear();
    clearEntryTimers(entry);
    terminateWorker(entry);
    for (const active of activeJobs) {
      clearJobTimers(active);
      if (!active.settled) {
        active.settled = true;
        active.controller.abort(error);
        active.resolve(err(error as AppError));
      }
    }
    rejectQueue(entry, error);
  };

  const settleJob = (entry: Entry, job: Job, result: AppResult<unknown>): void => {
    if (job.settled) return;
    job.settled = true;
    clearJobTimers(job);
    entry.active.delete(job.id);
    job.resolve(result);
    if (entry.active.size === 0) armIdle(entry);
    pump(entry);
  };

  /**
   * Cancels one active job without destroying unrelated queued or sibling jobs.
   * When no other jobs remain active on the worker, the worker is terminated so
   * a wedged worker cannot linger and queued work starts cleanly on a fresh one.
   */
  const cancelActiveJob = (entry: Entry, job: Job): void => {
    if (entry.active.get(job.id) !== job) return;
    if (entry.worker !== null) {
      sendJob(entry, fieldsFor(entry, job), 'cancel', { reason: 'user' });
    }
    entry.active.delete(job.id);
    clearJobTimers(job);
    if (!job.settled) {
      job.settled = true;
      job.resolve(err(cancelledError()));
    }
    if (entry.active.size === 0) {
      clearEntryTimers(entry);
      terminateWorker(entry);
    } else {
      if (entry.cancelledJobIds.size >= 64) {
        const oldest = entry.cancelledJobIds.values().next().value;
        if (oldest !== undefined) entry.cancelledJobIds.delete(oldest);
      }
      entry.cancelledJobIds.add(job.id);
    }
    pump(entry);
  };

  const armIdle = (entry: Entry): void => {
    if (idleTimeoutMs <= 0) return;
    if (entry.idleTimer !== null) clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (entry.active.size > 0 || entry.queue.length > 0) return;
      terminateWorker(entry);
    }, idleTimeoutMs);
  };

  const evictForCapacity = (except: Entry): void => {
    if (entries.size <= maxWorkers) return;
    for (const entry of entries.values()) {
      if (entries.size <= maxWorkers) return;
      if (entry === except) continue;
      if (entry.active.size === 0 && entry.queue.length === 0) {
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
      if (entry.worker?.generation !== generation || entry.active.get(job.id) !== job) return;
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
          if (disposed || entry.active.get(job.id) !== job || job.cancelled || job.settled) {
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
          if (disposed || entry.generation !== generation || entry.active.get(job.id) !== job) {
            return;
          }
          failEntry(entry, unavailableError());
        },
      );
  };

  const pump = (entry: Entry): void => {
    if (disposed) return;
    while (entry.active.size < maxConcurrentJobs && entry.queue.length > 0) {
      // Wait for the initial worker load handshake before launching concurrent siblings.
      if (!entry.loaded && entry.active.size > 0) return;
      const job = entry.queue.shift();
      if (job === undefined) return;
      if (job.settled || job.cancelled) {
        if (!job.settled) {
          job.settled = true;
          job.resolve(err(cancelledError()));
        }
        continue;
      }
      if (!authorized(entry, job.revision)) {
        job.settled = true;
        job.resolve(err(staleError()));
        continue;
      }
      entry.active.set(job.id, job);
      entry.lastUsed = now();
      if (entry.idleTimer !== null) {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = null;
      }
      ensureWorker(entry, job);
    }
  };

  /** Isolates observer throws on a microtask so they never stall a run or reject unhandled. */
  const emitEvent = (event: RecipeRunEvent): void => {
    const onEvent = options.onEvent;
    if (onEvent === undefined) return;
    void Promise.resolve()
      .then(() => onEvent(event))
      .catch(() => undefined);
  };

  const reportRequest = (
    entry: Entry,
    job: Job,
    { sentAt, ...asked }: AskedRequest,
    error: AppError | undefined,
    at: number,
  ): void =>
    emitEvent({
      kind: 'request',
      providerId: entry.providerId,
      operation: job.operation,
      at,
      ...asked,
      ...(sentAt === undefined ? {} : { durationMs: Math.max(0, Math.round(at - sentAt)) }),
      ...(error === undefined ? {} : errorFacts(error)),
    });

  const answerRequest = (
    entry: Entry,
    job: Job,
    message: Extract<RecipeRpcMessage, { kind: 'request' }>,
  ): void => {
    const fields = fieldsFor(entry, job);
    const requestId = message.payload.requestId;
    const asked: AskedRequest = {
      step: message.payload.stepIndex ?? 0,
      method: message.payload.method,
      url: message.payload.url,
    };
    const refuse = (code: RecipeErrorCode, refusalMessage: string): void => {
      const error = hostRefusal(code, refusalMessage);
      reportRequest(entry, job, asked, error, now());
      postResponse(entry, fields, requestId, {
        ok: false,
        error: toRecipeRpcSafeError(error),
      });
    };
    if (job.requestIds.has(requestId)) {
      refuse(RECIPE_ERROR_CODES.rpcProtocol, 'Duplicate request id.');
      return;
    }
    if (job.requestCount >= RECIPE_RPC_LIMITS.requestsPerJob) {
      refuse(RECIPE_ERROR_CODES.rpcRequestLimit, 'The recipe made too many requests.');
      return;
    }
    const intent = validateRecipeRequestIntent(
      entry.recipe,
      job.operation,
      {
        url: message.payload.url,
        method: message.payload.method,
        ...(message.payload.headers !== undefined ? { headers: message.payload.headers } : {}),
        ...(message.payload.body !== undefined ? { body: message.payload.body } : {}),
        timeoutMs: message.payload.timeoutMs,
      },
      {
        surface,
        ...(message.payload.stepIndex !== undefined
          ? { stepIndex: message.payload.stepIndex }
          : {}),
      },
    );
    if (!intent.ok) {
      refuse(intent.error.code as RecipeErrorCode, intent.error.message);
      return;
    }
    const url = message.payload.url;
    const host = hostOf(url);
    if (host === undefined || !isDeclaredRecipeHost(entry.recipe.domains, host)) {
      refuse(RECIPE_ERROR_CODES.rpcRequestDenied, 'The recipe requested an undeclared host.');
      return;
    }
    if (!authorized(entry, job.revision)) {
      refuse(RECIPE_ERROR_CODES.rpcStale, 'This recipe was replaced.');
      return;
    }
    const requestBytes =
      intent.value.body === undefined ? 0 : new TextEncoder().encode(intent.value.body).byteLength;
    const jobRemaining = Math.max(0, RECIPE_RPC_LIMITS.responseBytesPerJob - job.responseBytes);
    const providerRemaining = providerRemainingBytes(entry.providerId);
    const budgetRemaining = Math.min(jobRemaining, providerRemaining);
    if (budgetRemaining <= 0) {
      refuse(RECIPE_ERROR_CODES.budgetLimit, 'The recipe byte budget is exhausted.');
      return;
    }
    if (requestBytes > budgetRemaining) {
      refuse(RECIPE_ERROR_CODES.budgetLimit, 'The recipe byte budget is exhausted.');
      return;
    }
    if (!admitProviderRequest(entry.providerId)) {
      refuse(RECIPE_ERROR_CODES.budgetLimit, 'The provider rolling request budget is exhausted.');
      return;
    }
    if (requestBytes > 0) {
      job.responseBytes += requestBytes;
      recordProviderBytes(entry.providerId, requestBytes);
    }
    job.requestIds.add(requestId);
    if (options.onEvent !== undefined) job.asked.set(requestId, asked);
    job.requestCount += 1;
    job.finalUrls.length = 0;

    const rawFetch = options.fetchFor(entry.providerId, (finalUrl) => {
      job.finalUrls.push(finalUrl);
    });
    const requestHeaders: Record<string, string> = {
      ...(message.payload.headers !== undefined ? message.payload.headers : {}),
      ...(intent.value.contentType !== undefined
        ? { 'content-type': intent.value.contentType }
        : {}),
    };
    const method = message.payload.method;
    const fetchImpl: RecipeProviderFetch = async (input, init) => {
      asked.sentAt = now();
      const response = await rawFetch(input, init);
      asked.status = response.status;
      const currentJobRemaining = Math.max(
        0,
        RECIPE_RPC_LIMITS.responseBytesPerJob - job.responseBytes,
      );
      const currentBudgetRemaining = Math.min(
        currentJobRemaining,
        providerRemainingBytes(entry.providerId),
      );
      if (method === 'HEAD') {
        // A HEAD response has no body; account its headers instead of bytes that
        // never arrive so a source cannot bypass the byte budget with a header.
        let headerBytes = 0;
        response.headers.forEach((value, name) => {
          headerBytes +=
            new TextEncoder().encode(name).byteLength +
            new TextEncoder().encode(value).byteLength +
            4;
        });
        job.responseBytes += headerBytes;
        recordProviderBytes(entry.providerId, headerBytes);
        if (headerBytes > currentBudgetRemaining) {
          throw budgetError('The recipe byte budget is exhausted.', {
            limit: currentBudgetRemaining,
          });
        }
        return new Response(null, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }
      const readCap = Math.min(
        RECIPE_LIMITS.responseBytes + 1,
        Math.max(1, currentBudgetRemaining + 1),
      );
      const body = await readResponseCapped(response, readCap);
      job.responseBytes += body.bytes;
      recordProviderBytes(entry.providerId, body.bytes);
      asked.bytes = body.bytes;
      if (options.onEvent !== undefined) {
        asked.bodyPreview = detachPreview(body.text, RECIPE_BODY_PREVIEW_CHARS);
      }
      if (body.bytes > currentBudgetRemaining) {
        throw budgetError('The recipe response-byte budget is exhausted.', {
          limit: currentBudgetRemaining,
        });
      }
      if (body.truncated && body.bytes > RECIPE_LIMITS.responseBytes) {
        throw recipeError(RECIPE_ERROR_CODES.responseLimit, 'The response body is too large.');
      }
      const noBody = response.status === 204 || response.status === 205 || response.status === 304;
      return new Response(noBody ? null : body.text, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    };
    const client: ProviderRequestClient = createProviderRequestClient({
      fetchImpl,
      gate: options.gateFor(entry.providerId),
      defaultTimeoutMs: requestTimeoutMs,
    });
    const timeoutMs = Math.min(
      message.payload.timeoutMs,
      job.context.timeoutMs ?? requestTimeoutMs,
      requestTimeoutMs,
    );
    void client
      .request({
        url,
        method,
        operation: job.operation,
        ...(message.payload.stepIndex !== undefined
          ? { stepIndex: message.payload.stepIndex }
          : {}),
        ...(Object.keys(requestHeaders).length > 0 ? { headers: requestHeaders } : {}),
        ...(intent.value.body !== undefined ? { body: intent.value.body } : {}),
        timeoutMs,
        signal: job.controller.signal,
        ...(job.context.requestsPerMinute !== undefined
          ? { requestsPerMinute: job.context.requestsPerMinute }
          : {}),
        ...(job.context.maxGateWaitMs !== undefined
          ? { maxGateWaitMs: job.context.maxGateWaitMs }
          : {}),
        ...(job.context.onAnswerAge !== undefined ? { onAnswerAge: job.context.onAnswerAge } : {}),
      })
      .then(
        (result) => {
          if (entry.worker === null || entry.active.get(job.id) !== job || job.settled) return;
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
          if (entry.worker === null || entry.active.get(job.id) !== job || job.settled) return;
          respondSafe(entry, fields, requestId, {
            ok: false,
            error: toRecipeRpcSafeError(fromRecipeRpcSafeError(toRecipeRpcSafeError(error))),
          });
        },
      );
  };

  const postResponse = (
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

  const respondSafe = (
    entry: Entry,
    fields: RecipeRpcJobFields,
    requestId: string,
    outcome:
      | { readonly ok: true; readonly status: number; readonly bodyText: string }
      | { readonly ok: false; readonly error: ReturnType<typeof toRecipeRpcSafeError> },
  ): void => {
    const job = entry.active.get(fields.jobId) ?? null;
    const asked = job?.asked.get(requestId);
    if (job !== null && asked !== undefined) {
      job.asked.delete(requestId);
      const error = outcome.ok ? undefined : fromRecipeRpcSafeError(outcome.error);
      reportRequest(entry, job, asked, error, now());
    }
    postResponse(entry, fields, requestId, outcome);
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
      const urlRejection =
        parsed.error.code === RECIPE_ERROR_CODES.rpcPayloadInvalid &&
        parsed.error.details?.['field'] === 'url';
      failEntry(
        entry,
        urlRejection
          ? recipeError(RECIPE_ERROR_CODES.grantDenied, parsed.error.message, {
              grant: 'path',
              field: 'url',
            })
          : parsed.error,
      );
      return;
    }
    const message = parsed.value;
    if (message.kind === 'hello') {
      if (message.engineVersion !== String(RECIPE_ENGINE_VERSION)) {
        failEntry(entry, protocolError('The recipe worker has a different engine version.'));
      }
      return;
    }
    if (entry.active.size === 0) return;
    const active = entry.active.get(message.jobId);
    if (active === undefined) {
      if (entry.cancelledJobIds.has(message.jobId)) {
        if (message.kind === 'result' || message.kind === 'error') {
          entry.cancelledJobIds.delete(message.jobId);
        }
        return;
      }
      failEntry(entry, protocolError('The recipe worker replied for a different job.'));
      return;
    }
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
      pump(entry);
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

  const run = async <K extends RecipeOperationName>(
    entry: Entry,
    operation: K,
    params: Readonly<Record<string, unknown>>,
    context: RecipeRuntimeRunContext,
    revision: number,
  ): Promise<AppResult<RecipeRuntimeResultMap[K]>> => {
    if (!authorized(entry, revision)) return err(staleError());
    if (
      entry.recipe.schemaVersion === 2 &&
      operation === 'chapters' &&
      context.continuation !== undefined
    ) {
      const op = entry.recipe.operations.chapters;
      if (op === undefined) {
        return err(
          recipeError(
            RECIPE_ERROR_CODES.operationUnsupported,
            'Recipe does not declare the chapters operation.',
            { operation },
          ),
        );
      }
      const parsed = await parseChapterContinuation(
        context.continuation,
        op as RecipeOperationV2,
        { providerId: entry.providerId, recipeDigest: entry.digest },
        operation,
      );
      if (!parsed.ok) return parsed;
    }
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
        asked: new Map(),
        finalUrls: [],
        resolve: (result) => {
          const at = now();
          for (const asked of job.asked.values()) reportRequest(entry, job, asked, undefined, at);
          job.asked.clear();
          emitEvent({
            kind: 'result',
            providerId: entry.providerId,
            operation,
            at,
            ...resultFacts(result),
          });
          (resolve as (result: AppResult<unknown>) => void)(result);
        },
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
          if (entry.active.get(job.id) === job) {
            cancelActiveJob(entry, job);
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
        active: new Map(),
        cancelledJobIds: new Set(),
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
        for (const active of entry.active.values()) {
          clearJobTimers(active);
          if (!active.settled) {
            active.settled = true;
            active.controller.abort(cancelledError());
            active.resolve(err(cancelledError()));
          }
        }
        entry.active.clear();
      }
      entries.clear();
    },
  };
}
