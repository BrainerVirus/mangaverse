import type { AppError, AppResult } from '@app/shared';
import { err, ok } from '@app/shared';

import type { ProviderRequest } from '../contract-types.js';
import type { ProviderRequestResponse } from '../request-client.js';
import {
  RECIPE_DEFAULT_TIMEOUT_MS,
  RECIPE_ENGINE_VERSION,
  RECIPE_MAX_TIMEOUT_MS,
  RECIPE_REQUEST_METHODS,
  RECIPE_RPC_VERSION,
  type RecipeOperationName,
  type RecipeRequestMethod,
} from './constants.js';
import { recipeDocumentDigest } from './canonical.js';
import { createRecipeCatalogCache } from './client-filter.js';
import { runRecipeOperation, runRecipeOperationPage } from './engine.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import {
  createRecipeRpcJobMessage,
  fromRecipeRpcSafeError,
  parseRecipeRpcMessage,
  recipeRuntimeKey,
  toRecipeRpcSafeError,
  type RecipeRpcJobFields,
  type RecipeRpcJobMessage,
  type RecipeRpcWorkerMessage,
} from './rpc.js';
import { validateRecipeDocument, type Recipe } from './schema.js';

/**
 * The worker side of the recipe RPC: a pure interpreter with no ambient I/O.
 *
 * It runs the same `runRecipeOperation` the app used inline. The only capability
 * it has is posting a bounded `request` intent to its host and waiting for the
 * paired `response`; it never receives a `fetch`, credentials, a database handle
 * or raw headers. This module is environment-agnostic so Node, a browser Worker
 * and the packaged Electron renderer can run the exact same code.
 */

export const RECIPE_WORKER_BUILD = 'recipe-worker/1';

/** The minimum a worker needs from its message channel. */
export interface RecipeWorkerPort {
  post(message: RecipeRpcWorkerMessage): void;
  subscribe(handler: (message: unknown) => void): () => void;
  close?(): void;
}

export interface RecipeWorkerRuntimeOptions {
  readonly port: RecipeWorkerPort;
  readonly engineVersion?: string;
  readonly now?: () => number;
  readonly createRequestId?: () => string;
  /** Most validated documents kept in this worker. The host keys by digest. */
  readonly maxLoaded?: number;
}

export interface RecipeWorkerRuntime {
  dispose(): void;
}

interface LoadedRecipe {
  readonly recipe: Recipe;
  readonly digest: string;
  readonly providerId: string;
  readonly generation: number;
}

interface PendingRequest {
  readonly resolve: (result: AppResult<ProviderRequestResponse>) => void;
  readonly reject: (error: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface ActiveJob {
  readonly fields: RecipeRpcJobFields;
  readonly pending: Map<string, PendingRequest>;
  cancelled: boolean;
}

/**
 * Host policy refusals are structural, not transient transport failures. Throwing
 * them past the engine keeps the host's typed code instead of letting the engine
 * collapse every transport problem into `transport.failed`.
 */
const STRUCTURAL_HOST_CODES: ReadonlySet<string> = new Set([
  RECIPE_ERROR_CODES.rpcProtocol,
  RECIPE_ERROR_CODES.rpcPayloadInvalid,
  RECIPE_ERROR_CODES.rpcDigestMismatch,
  RECIPE_ERROR_CODES.rpcRequestDenied,
  RECIPE_ERROR_CODES.rpcRequestLimit,
  RECIPE_ERROR_CODES.rpcMessageTooLarge,
  RECIPE_ERROR_CODES.rpcStale,
  RECIPE_ERROR_CODES.rpcVersionMismatch,
  RECIPE_ERROR_CODES.responseLimit,
  RECIPE_ERROR_CODES.itemLimit,
  RECIPE_ERROR_CODES.grantDenied,
  RECIPE_ERROR_CODES.languageUnsupported,
  RECIPE_ERROR_CODES.continuationInvalid,
  RECIPE_ERROR_CODES.budgetLimit,
]);

function cancelledError(): AppError {
  return recipeError(RECIPE_ERROR_CODES.rpcCancelled, 'The recipe request was cancelled.', {
    retryable: false,
  });
}

function requestTimeoutError(): AppError {
  return recipeError(
    RECIPE_ERROR_CODES.rpcTimeout,
    'The recipe runtime waited too long for a transport reply.',
    { retryable: true },
  );
}

export function createRecipeWorkerRuntime(
  options: RecipeWorkerRuntimeOptions,
): RecipeWorkerRuntime {
  const { port } = options;
  const engineVersion = options.engineVersion ?? String(RECIPE_ENGINE_VERSION);
  const now = options.now ?? Date.now;
  const maxLoaded = options.maxLoaded ?? 4;
  let requestCounter = 0;
  const nextRequestId = (): string => options.createRequestId?.() ?? `req-${++requestCounter}`;

  const loaded = new Map<string, LoadedRecipe>();
  const catalogCache = createRecipeCatalogCache();
  const jobs = new Map<string, ActiveJob>();
  let disposed = false;

  const send = (message: RecipeRpcWorkerMessage): void => {
    if (disposed) return;
    port.post(message);
  };

  const sendJob = (
    kind: 'loaded' | 'request' | 'result' | 'error',
    fields: RecipeRpcJobFields,
    payload: unknown,
  ): void => {
    send(createRecipeRpcJobMessage(kind, fields, payload) as RecipeRpcWorkerMessage);
  };

  const sendSafeError = (fields: RecipeRpcJobFields, error: unknown): void => {
    sendJob('error', fields, { error: toRecipeRpcSafeError(error) });
  };

  const clearPending = (job: ActiveJob): void => {
    for (const pending of job.pending.values()) clearTimeout(pending.timer);
    job.pending.clear();
  };

  const cancelJob = (job: ActiveJob): void => {
    job.cancelled = true;
    for (const pending of job.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(cancelledError());
    }
    job.pending.clear();
  };

  const failJob = (fields: RecipeRpcJobFields, error: unknown): void => {
    const job = jobs.get(fields.jobId);
    if (job !== undefined) {
      clearPending(job);
      jobs.delete(fields.jobId);
    }
    sendSafeError(fields, error);
  };

  const validateTuple = (
    fields: RecipeRpcJobFields,
    record: LoadedRecipe,
  ): AppResult<LoadedRecipe> => {
    if (
      record.providerId !== fields.providerId ||
      record.digest !== fields.recipeDigest ||
      record.generation !== fields.instanceGeneration
    ) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.rpcProtocol,
          'The message does not match the loaded installation.',
        ),
      );
    }
    return ok(record);
  };

  const handleLoad = async (
    message: Extract<RecipeRpcJobMessage, { kind: 'load' }>,
  ): Promise<void> => {
    const fields: RecipeRpcJobFields = message;
    if (message.payload.engineVersion !== engineVersion) {
      sendSafeError(
        fields,
        recipeError(
          RECIPE_ERROR_CODES.rpcVersionMismatch,
          'The host and recipe worker run different engine versions.',
          { expected: engineVersion, received: message.payload.engineVersion },
        ),
      );
      return;
    }
    const parsed = validateRecipeDocument(message.payload.recipe);
    if (!parsed.ok) {
      sendSafeError(fields, parsed.error);
      return;
    }
    const recipe = parsed.value;
    if (recipe.id !== fields.providerId) {
      sendSafeError(
        fields,
        recipeError(
          RECIPE_ERROR_CODES.rpcProtocol,
          'The recipe id does not match the installation it was loaded for.',
        ),
      );
      return;
    }
    const digest = await recipeDocumentDigest(recipe);
    if (digest !== fields.recipeDigest) {
      sendSafeError(
        fields,
        recipeError(
          RECIPE_ERROR_CODES.rpcDigestMismatch,
          'The recipe document changed after review.',
          { expected: fields.recipeDigest, actual: digest },
        ),
      );
      return;
    }
    const key = recipeRuntimeKey(fields.providerId, digest);
    for (const [loadedKey, existing] of loaded) {
      if (
        existing.providerId === fields.providerId &&
        (existing.digest !== digest || existing.generation !== fields.instanceGeneration)
      ) {
        catalogCache.evictProvider(fields.providerId);
        if (loadedKey !== key) loaded.delete(loadedKey);
      }
    }
    while (loaded.size >= maxLoaded && !loaded.has(key)) {
      const oldest = loaded.keys().next();
      if (oldest.done === true) break;
      const removed = loaded.get(oldest.value);
      loaded.delete(oldest.value);
      if (removed !== undefined) catalogCache.evictProvider(removed.providerId);
    }
    loaded.set(key, {
      recipe,
      digest,
      providerId: fields.providerId,
      generation: fields.instanceGeneration,
    });
    sendJob('loaded', fields, { engineVersion });
  };

  const handleRun = async (
    message: Extract<RecipeRpcJobMessage, { kind: 'run' }>,
  ): Promise<void> => {
    const fields: RecipeRpcJobFields = message;
    const record = loaded.get(recipeRuntimeKey(fields.providerId, fields.recipeDigest));
    if (record === undefined) {
      failJob(
        fields,
        recipeError(RECIPE_ERROR_CODES.rpcProtocol, 'No recipe is loaded for this job.'),
      );
      return;
    }
    const tuple = validateTuple(fields, record);
    if (!tuple.ok) {
      failJob(fields, tuple.error);
      return;
    }
    if (jobs.has(fields.jobId)) {
      failJob(
        fields,
        recipeError(RECIPE_ERROR_CODES.rpcProtocol, 'That job id is already running.'),
      );
      return;
    }

    const job: ActiveJob = { fields, pending: new Map(), cancelled: false };
    jobs.set(fields.jobId, job);
    const operation: RecipeOperationName = fields.operation;

    const request = (input: ProviderRequest): Promise<AppResult<ProviderRequestResponse>> =>
      new Promise((resolve, reject) => {
        if (job.cancelled) {
          resolve(err(cancelledError()));
          return;
        }
        const method = (input.method ?? 'GET').toUpperCase();
        if (!(RECIPE_REQUEST_METHODS as readonly string[]).includes(method)) {
          resolve(
            err(
              recipeError(
                RECIPE_ERROR_CODES.rpcRequestDenied,
                'The recipe request method is not supported.',
              ),
            ),
          );
          return;
        }
        if (input.body !== undefined && (method !== 'POST' || typeof input.body !== 'string')) {
          resolve(
            err(
              recipeError(
                RECIPE_ERROR_CODES.rpcRequestDenied,
                'Only a POST request may carry a string body.',
              ),
            ),
          );
          return;
        }
        const requestId = nextRequestId();
        const timeoutMs = Math.min(
          input.timeoutMs ?? RECIPE_DEFAULT_TIMEOUT_MS,
          RECIPE_MAX_TIMEOUT_MS,
        );
        const timer = setTimeout(() => {
          if (!job.pending.delete(requestId)) return;
          reject(requestTimeoutError());
        }, timeoutMs + 5_000);
        job.pending.set(requestId, { resolve, reject, timer });
        sendJob('request', fields, {
          requestId,
          url: input.url,
          method: method as RecipeRequestMethod,
          ...(input.stepIndex !== undefined ? { stepIndex: input.stepIndex } : {}),
          ...(input.headers !== undefined ? { headers: input.headers } : {}),
          ...(typeof input.body === 'string' ? { body: input.body } : {}),
          timeoutMs,
        });
      });

    const params =
      message.payload.continuation === undefined
        ? message.payload.params
        : { ...message.payload.params, continuation: message.payload.continuation };
    const deps = {
      request,
      now,
      catalogCache,
      continuationBinding: {
        providerId: record.providerId,
        recipeDigest: record.digest,
      },
      ...(message.payload.contentSelection !== undefined
        ? { contentSelection: message.payload.contentSelection }
        : {}),
    };
    const paged = record.recipe.schemaVersion === 2 && operation === 'chapters';
    const result = await (
      paged
        ? runRecipeOperationPage(record.recipe, operation, params, deps)
        : runRecipeOperation(record.recipe, operation, params, deps)
    ).then(
      (value) => value,
      (error: unknown): AppResult<never> => {
        // Structural host refusals are typed recipe errors thrown past the
        // engine; keep their code/message. Any raw interpreter/programming
        // throw is collapsed to a generic typed protocol error so raw message
        // text (a TypeError, internal path, etc.) can never reach the RPC.
        const code =
          error !== null && typeof error === 'object' && 'code' in error
            ? (error as { readonly code?: unknown }).code
            : undefined;
        if (typeof code === 'string' && code.startsWith('extensions.recipe.')) {
          return err(fromRecipeRpcSafeError(toRecipeRpcSafeError(error)));
        }
        return err(
          recipeError(
            RECIPE_ERROR_CODES.rpcProtocol,
            'The recipe runtime failed to complete the operation.',
          ),
        );
      },
    );

    if (job.cancelled || jobs.get(fields.jobId) !== job) {
      jobs.delete(fields.jobId);
      return;
    }
    clearPending(job);
    jobs.delete(fields.jobId);
    if (result.ok) {
      sendJob('result', fields, { outcome: { ok: true, value: result.value } });
    } else {
      sendJob('result', fields, {
        outcome: { ok: false, error: toRecipeRpcSafeError(result.error) },
      });
    }
  };

  const handleResponse = (message: Extract<RecipeRpcJobMessage, { kind: 'response' }>): void => {
    const job = jobs.get(message.jobId);
    if (job === undefined) return;
    if (
      message.providerId !== job.fields.providerId ||
      message.recipeDigest !== job.fields.recipeDigest ||
      message.instanceGeneration !== job.fields.instanceGeneration ||
      message.operation !== job.fields.operation
    ) {
      return;
    }
    const pending = job.pending.get(message.payload.requestId);
    if (pending === undefined) return;
    job.pending.delete(message.payload.requestId);
    clearTimeout(pending.timer);
    const outcome = message.payload.outcome;
    if (outcome.ok) {
      pending.resolve(ok({ status: outcome.status, headers: {}, bodyText: outcome.bodyText }));
      return;
    }
    const error = fromRecipeRpcSafeError(outcome.error);
    if (STRUCTURAL_HOST_CODES.has(error.code)) {
      pending.reject(error);
      return;
    }
    pending.resolve(err(error));
  };

  const handleCancel = (message: Extract<RecipeRpcJobMessage, { kind: 'cancel' }>): void => {
    const job = jobs.get(message.jobId);
    if (job === undefined) return;
    cancelJob(job);
  };

  const onMessage = (raw: unknown): void => {
    const parsed = parseRecipeRpcMessage(raw);
    if (!parsed.ok) return;
    const message = parsed.value;
    if (message.kind === 'hello') return;
    if (message.kind === 'load') {
      void handleLoad(message);
      return;
    }
    if (message.kind === 'run') {
      void handleRun(message);
      return;
    }
    if (message.kind === 'response') {
      handleResponse(message);
      return;
    }
    if (message.kind === 'cancel') {
      handleCancel(message);
      return;
    }
    if (message.kind === 'dispose') {
      dispose();
      return;
    }
    // `loaded`, `request`, `result` and `error` are worker-to-host only.
  };

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const job of jobs.values()) {
      job.cancelled = true;
      for (const pending of job.pending.values()) {
        clearTimeout(pending.timer);
        pending.resolve(err(cancelledError()));
      }
    }
    jobs.clear();
    loaded.clear();
    catalogCache.clear();
    unsubscribe();
    port.close?.();
  }

  const unsubscribe = port.subscribe(onMessage);
  send({
    rpcVersion: RECIPE_RPC_VERSION,
    kind: 'hello',
    engineVersion,
    workerBuild: RECIPE_WORKER_BUILD,
  });

  return { dispose };
}
