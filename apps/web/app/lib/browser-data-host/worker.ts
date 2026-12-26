// The browser data host: sql.js in a dedicated Worker, backed by OPFS (W8, ADR 0003).
// Only the owning tab starts this Worker; other tabs relay through the owner over a
// BroadcastChannel, so there is still exactly one writer.
import {
  classifyAppError,
  createAppError,
  err,
  ok,
  sanitizeLogMessage,
  type AppResult,
} from '@app/shared';
import {
  DATA_HOST_ERROR,
  configureSyncService,
  openPersistentDatabase,
  type PersistentDatabase,
} from '@app/db/browser';
import {
  BACKGROUND_PROCEDURES,
  PROCEDURES,
  createSerialQueue,
  stayInQueue,
  type OffQueue,
} from '@app/db/browser/worker';
import { loadBundledMigrations, loadSqlJs } from '../local-db-bootstrap.js';
import { createReplyDeduper } from './dedup.js';
import { browserAuthStore } from './auth-store.js';
import { readSyncConfig } from '../../features/sync/config.js';
import { createOpfsPersistedBytesStore, type OpfsBytesStore } from './opfs-bytes-store.js';
import type {
  BrowserHostEvent,
  BrowserHostReply,
  BrowserHostRequest,
  BrowserHostStatus,
} from './protocol.js';

interface WorkerPort {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  start?: () => void;
  close?: () => void;
}

interface WorkerScope {
  onmessage: ((event: { data: unknown; ports: readonly WorkerPort[] }) => void) | null;
}

const scope = self as unknown as WorkerScope;

const ports = new Set<WorkerPort>();
let session: PersistentDatabase | null = null;
let store: OpfsBytesStore | null = null;
let opening: Promise<PersistentDatabase> | null = null;
let dirty = false;
const queue = createSerialQueue();

function failure(code: string, error: unknown, fallback: string): AppResult<never> {
  const cause = error as { message?: unknown; code?: unknown } | null;
  return err(
    createAppError({
      code,
      message: typeof cause?.message === 'string' ? cause.message : fallback,
      ...(typeof cause?.code === 'string' ? { details: { cause: cause.code } } : {}),
    }),
  );
}

function quotaFailure(error: unknown): AppResult<never> | undefined {
  // Only the snapshot flush can exhaust the origin quota. Reuse the shared
  // classifier (the same one downloads use) and preserve exactly one verdict:
  // storage-full. Every other flush, procedure or open failure keeps today's
  // message-only `procedureFailed` shape, so no typed failure is widened here.
  const classified = classifyAppError(error);
  if (classified.code !== 'storage-full') return undefined;
  const source = error as { name?: unknown; message?: unknown } | null;
  const name = typeof source?.name === 'string' ? source.name : 'StorageError';
  const detail = typeof source?.message === 'string' ? `${name}: ${source.message}` : String(error);
  return err(
    createAppError({
      code: classified.code,
      message: classified.message,
      // A plain object survives the reply's structured clone; the sanitized
      // detail stays available to diagnostics without the raw error.
      cause: { name, message: sanitizeLogMessage(detail) },
    }),
  );
}

function notOpen(): AppResult<never> {
  return err(
    createAppError({ code: DATA_HOST_ERROR.notOpen, message: 'The database is not open.' }),
  );
}

async function openDatabase(snapshot: Uint8Array | null): Promise<PersistentDatabase> {
  if (session !== null) return session;
  if (opening !== null) return opening;
  opening = (async () => {
    const [SQL, migrations] = await Promise.all([loadSqlJs(), loadBundledMigrations()]);
    configureSyncService(readSyncConfig());
    const openedStore = store ?? (await createOpfsPersistedBytesStore());
    if (openedStore === null) {
      throw new Error('OPFS is not available.');
    }
    store = openedStore;
    // First run after the IndexedDB era: adopt the renderer snapshot once, then
    // every later start reads OPFS directly.
    if (snapshot !== null && !openedStore.hasSnapshot()) {
      const seeded = await openedStore.write(snapshot, 0);
      if (seeded === null) throw new Error('The initial snapshot could not be written.');
    }
    const database = await openPersistentDatabase({
      authStore: browserAuthStore(),
      sqlModule: SQL,
      store: openedStore,
      migrations,
      onMutation: () => {
        dirty = true;
      },
    });
    session = database;
    return database;
  })().finally(() => {
    opening = null;
  });
  return opening;
}

async function run(request: BrowserHostRequest, offQueue: OffQueue): Promise<AppResult<unknown>> {
  switch (request.kind) {
    case 'status': {
      if (store === null) store = await createOpfsPersistedBytesStore();
      const status: BrowserHostStatus = {
        open: session !== null,
        nativeExists: store?.hasSnapshot() ?? false,
      };
      return ok(status);
    }
    case 'open': {
      return openDatabase(request.snapshot).then(
        (database) => {
          session = database;
          return ok({ imported: null });
        },
        (error: unknown) =>
          failure(
            request.snapshot === null
              ? DATA_HOST_ERROR.procedureFailed
              : DATA_HOST_ERROR.importFailed,
            error,
            'The local database could not be opened.',
          ),
      );
    }
    case 'flush': {
      if (session !== null && dirty) {
        await session.flush();
        dirty = false;
      }
      return ok(null);
    }
    case 'call': {
      if (session === null) return notOpen();
      const procedure = PROCEDURES.get(request.method);
      if (procedure === undefined) {
        return err(
          createAppError({
            code: DATA_HOST_ERROR.unknownProcedure,
            message: `No procedure named ${request.method}.`,
          }),
        );
      }
      const input = procedure.input.safeParse(request.args);
      if (!input.success) {
        return err(
          createAppError({
            code: DATA_HOST_ERROR.invalidInput,
            message: `Rejected arguments for ${request.method}.`,
          }),
        );
      }
      const call = procedure.inTurns?.(offQueue) ?? procedure.run;
      return Promise.resolve(call(session.db, ...request.args)).then(
        (value) => ok(value),
        (error: unknown) =>
          failure(DATA_HOST_ERROR.procedureFailed, error, `${request.method} failed.`),
      );
    }
  }
}

function broadcast(event: BrowserHostEvent): void {
  for (const port of ports) port.postMessage(event);
}

async function execute(
  request: BrowserHostRequest,
  offQueue: OffQueue,
): Promise<AppResult<unknown>> {
  return run(request, offQueue).catch(
    (error: unknown): AppResult<unknown> =>
      (request.kind === 'flush' ? quotaFailure(error) : undefined) ??
      failure(DATA_HOST_ERROR.procedureFailed, error, 'The request failed.'),
  );
}

/** Makes what the request wrote durable, then builds its reply. Runs one at a time. */
async function settle(
  request: BrowserHostRequest,
  answer: AppResult<unknown>,
): Promise<BrowserHostReply> {
  // An explicit flush already tried to write. Don't repeat a known quota failure.
  if (request.kind === 'flush' && !answer.ok && answer.error.code === 'storage-full') {
    return { id: request.id, result: answer, flushed: false };
  }

  // A write is durable before its reply, so a tab may reload as soon as it returns.
  let flushedNow = false;
  if (dirty && session !== null) {
    const flushError = await session.flush().then(
      () => null,
      (error: unknown) => error,
    );
    if (flushError !== null) {
      return {
        id: request.id,
        result:
          quotaFailure(flushError) ??
          failure(DATA_HOST_ERROR.procedureFailed, flushError, 'The local save did not finish.'),
        flushed: false,
      };
    }
    dirty = false;
    flushedNow = true;
  }

  // A read changes nothing; only a write needs the other tabs to refetch.
  if (request.kind === 'call' && flushedNow) broadcast({ kind: 'resync' });
  return { id: request.id, result: answer, flushed: flushedNow };
}

async function executeRequest(
  request: BrowserHostRequest,
  offQueue: OffQueue,
): Promise<BrowserHostReply> {
  return settle(request, await execute(request, offQueue));
}

/** Waits for the network outside the queue; only the start and the flush take a turn. */
function executeInBackground(request: BrowserHostRequest): Promise<BrowserHostReply> {
  return execute(request, stayInQueue).then((answer) => queue.run(() => settle(request, answer)));
}

/**
 * How a call that waits for the network runs, or `undefined` for any other. The turn that
 * received the message must not wait for its reply, which itself needs a turn.
 */
function networkCall(request: BrowserHostRequest): (() => Promise<BrowserHostReply>) | undefined {
  if (request.kind !== 'call') return undefined;
  if (BACKGROUND_PROCEDURES.has(request.method)) return () => executeInBackground(request);
  if (PROCEDURES.get(request.method)?.inTurns === undefined) return undefined;
  return () => queue.run((offQueue) => executeRequest(request, offQueue));
}

function attach(port: WorkerPort): void {
  ports.add(port);
  const deduper = createReplyDeduper<BrowserHostReply>();
  port.onmessage = (event) => {
    void queue.run(async (offQueue) => {
      const request = event.data as BrowserHostRequest | null;
      if (request === null || typeof request !== 'object' || typeof request.id !== 'number') {
        port.postMessage({
          id: -1,
          result: err(
            createAppError({
              code: DATA_HOST_ERROR.malformedMessage,
              message: 'The data host refused a malformed message.',
            }),
          ),
          flushed: false,
        } satisfies BrowserHostReply);
        return;
      }
      const waitsForNetwork = networkCall(request);
      if (waitsForNetwork !== undefined) {
        void deduper.run(request.id, waitsForNetwork).then((answer) => port.postMessage(answer));
        return;
      }
      // A relay re-posts until it hears back; execute each id once and reuse the reply.
      const reply =
        request.kind === 'call' && request.method === 'readSyncGatewayAccess'
          ? await executeRequest(request, offQueue)
          : await deduper.run(request.id, () => executeRequest(request, offQueue));
      port.postMessage(reply);
    });
  };
  port.start?.();
}

scope.onmessage = (event) => {
  const [port] = event.ports;
  if (port !== undefined) {
    attach(port);
    return;
  }
  // A transferable port is the only attach shape this host accepts.
  const fallback = event.data as { kind?: unknown } | null;
  if (fallback === null || fallback.kind !== 'attach') return;
};
