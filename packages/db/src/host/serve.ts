import { existsSync } from 'node:fs';
import { createAppError, err, ok, type AppError, type AppResult } from '@app/shared';
import { z } from 'zod';
import {
  DATA_HOST_ERROR,
  type CacheBlobKeyRewrite,
  type DataHostMessage,
  type DataHostOpenResult,
  type DataHostRequest,
  type DataHostStatus,
} from '../data-host-protocol.js';
import { recountStoredUnreadOnce } from '../library-unread.js';
import { backfillSingleLanguageChapters } from '../single-language-chapters.js';
import { installChangeCapture, type ChangeCapture } from './change-capture.js';
import { importSnapshot } from './import-snapshot.js';
import { openNativeDatabase, type NativeDatabase } from './open-native.js';
import { BACKGROUND_PROCEDURES, PROCEDURES } from './procedures.js';
import { createSerialQueue, stayInQueue, type OffQueue } from './serial-queue.js';
import { initializeAuth, type AuthSessionStore } from '../sync/account.js';
import { configureSyncService, type SyncServiceConfig } from '../sync/operations.js';

/** One window's end of its MessagePort, whatever the runtime calls it. */
export interface DataHostPort {
  postMessage(message: DataHostMessage): void;
  onMessage(listener: (data: unknown) => void): void;
  /** Called once the window's end is gone; the host stops broadcasting to it. */
  onClose?(listener: () => void): void;
}

export interface DataHost {
  /** Serves a port main handed over. Main gives one only to a frame it created (X6). */
  attach(port: DataHostPort): void;
  /** Ports currently attached, so committed changes reach every window. */
  ports(): number;
  /** Resolves once every request received so far has been answered. */
  idle(): Promise<void>;
  close(): void;
}

const requestId = z.number().int().nonnegative();
const requestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('call'),
    id: requestId,
    method: z.string().min(1),
    args: z.array(z.unknown()),
  }),
  z.object({ kind: z.literal('status'), id: requestId }),
  z.object({
    kind: z.literal('open'),
    id: requestId,
    snapshot: z.instanceof(Uint8Array).nullable(),
    rewrites: z
      .array(z.object({ id: z.string(), blobKey: z.string() }))
      .max(200_000)
      .optional(),
  }),
]) satisfies z.ZodType<DataHostRequest>;

function idOf(data: unknown): number | null {
  const parsed = requestId.safeParse((data as { id?: unknown } | null)?.id);
  return parsed.success ? parsed.data : null;
}

function isBackgroundCall(data: unknown): boolean {
  const method = (data as { method?: unknown } | null)?.method;
  return typeof method === 'string' && BACKGROUND_PROCEDURES.has(method);
}

function failure(code: string, error: unknown, fallback: string): AppError {
  const cause = error as { message?: unknown; code?: unknown } | null;
  return createAppError({
    code,
    message: typeof cause?.message === 'string' ? cause.message : fallback,
    ...(typeof cause?.code === 'string' ? { details: { cause: cause.code } } : {}),
  });
}

/**
 * The data host: owns the native database and answers requests from every attached port,
 * strictly one at a time in arrival order, so an async repository never interleaves with
 * another call at its `await` points (ADR 0001, decision 5). `BACKGROUND_PROCEDURES` are the
 * exception, and a sync pass leaves the queue while it waits for the network.
 */
export function createDataHost(options: {
  readonly databasePath: string;
  readonly authStore?: AuthSessionStore;
  /**
   * Supabase service config for the sync engine (#459). Production main resolves it from
   * the build-time values; tests inject a stub `fetch`. A renderer call may still pass its
   * own public config, which is how web keeps working.
   */
  readonly syncService?: SyncServiceConfig | null;
  /**
   * Whether `readSyncGatewayAccess` may answer with the web gateway token (#504). Off by
   * default: the Electron data host keeps its token to itself (#474) and the desktop has
   * no gateway. Only a test standing in for the web Worker host turns it on.
   */
  readonly gatewayTokens?: boolean;
}): DataHost {
  const { databasePath } = options;
  configureSyncService(options.syncService ?? null);
  let database: NativeDatabase | null = null;
  let capture: ChangeCapture | null = null;
  const queue = createSerialQueue();
  let background: Promise<unknown> = Promise.resolve();
  let changeSeq = 0;
  const attached = new Set<DataHostPort>();

  /**
   * Sends what the last request committed to every window, after the caller's reply. A failed
   * call broadcasts too: a repository without a transaction may have committed part of its work.
   */
  const broadcast = () => {
    const changes = capture?.drain() ?? [];
    if (changes.length === 0) return;
    changeSeq += 1;
    const message: DataHostMessage = { kind: 'changes', seq: changeSeq, changes };
    for (const port of attached) port.postMessage(message);
  };

  const open = async (
    snapshot: Uint8Array | null,
    rewrites: readonly CacheBlobKeyRewrite[] = [],
  ): Promise<AppResult<DataHostOpenResult>> => {
    if (database !== null) return ok({ imported: null });
    const imported =
      snapshot !== null && !existsSync(databasePath)
        ? await importSnapshot(snapshot, databasePath, rewrites)
        : null;
    const opened = openNativeDatabase(databasePath);
    if (options.authStore)
      await initializeAuth(opened.db, options.authStore).catch((error: unknown) => {
        opened.close();
        throw error;
      });
    backfillSingleLanguageChapters(opened.db);
    recountStoredUnreadOnce(opened.db);
    capture = installChangeCapture(opened.client);
    database = opened;
    return ok({ imported });
  };

  const run = (
    request: DataHostRequest,
    offQueue: OffQueue,
  ): Promise<AppResult<unknown>> | AppResult<unknown> => {
    switch (request.kind) {
      case 'status':
        return ok<DataHostStatus>({
          open: database !== null,
          nativeExists: existsSync(databasePath),
        });
      case 'open':
        return Promise.resolve()
          .then(() => open(request.snapshot, request.rewrites ?? []))
          .then(undefined, (error: unknown) =>
            err(
              failure(
                request.snapshot === null
                  ? DATA_HOST_ERROR.procedureFailed
                  : DATA_HOST_ERROR.importFailed,
                error,
                'The local database could not be opened.',
              ),
            ),
          );
      case 'call': {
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
              message: `Rejected arguments for ${request.method}: ${z.prettifyError(input.error)}`,
            }),
          );
        }
        const db = database?.db;
        if (db === undefined) {
          return err(
            createAppError({ code: DATA_HOST_ERROR.notOpen, message: 'The database is not open.' }),
          );
        }
        // Native hosts never disclose this web-only credential unless a test opts in.
        if (request.method === 'readSyncGatewayAccess' && options.gatewayTokens !== true) {
          return ok(null);
        }
        if (
          options.authStore &&
          !options.syncService &&
          [
            'requestSyncSignInCode',
            'beginSyncSignIn',
            'completeSyncSignIn',
            'runSyncPass',
            'deleteSyncData',
            'restoreSyncAfterGenerationStop',
            'listSyncSessions',
            'revokeSyncSessionByRef',
            'renameSyncSession',
            'fetchSourceCatalog',
          ].includes(request.method)
        ) {
          request.args[0] = null;
        }
        // The validated original arguments run, so a schema never silently drops a field.
        return Promise.resolve()
          .then(() => (procedure.inTurns?.(offQueue) ?? procedure.run)(db, ...request.args))
          .then(
            (value) => ok(value),
            (error: unknown) =>
              err(failure(DATA_HOST_ERROR.procedureFailed, error, `${request.method} failed.`)),
          );
      }
    }
  };

  const handle = (port: DataHostPort, data: unknown, offQueue: OffQueue): Promise<void> => {
    const parsed = requestSchema.safeParse(data);
    const id = parsed.success ? parsed.data.id : idOf(data);
    const result = parsed.success
      ? Promise.resolve(run(parsed.data, offQueue))
      : Promise.resolve(
          err(
            createAppError({
              code: DATA_HOST_ERROR.malformedMessage,
              message: 'The data host refused a malformed message.',
            }),
          ),
        );
    return result
      .then((answer) => port.postMessage({ id, result: answer }))
      .then(undefined, (error: unknown) =>
        port.postMessage({
          id,
          result: err(
            failure(DATA_HOST_ERROR.unserializableReply, error, 'The reply could not be sent.'),
          ),
        }),
      )
      .then(() => broadcast())
      .then(undefined, () => undefined);
  };

  return {
    attach(port) {
      attached.add(port);
      port.onClose?.(() => attached.delete(port));
      port.onMessage((data) => {
        if (!isBackgroundCall(data)) {
          void queue.run((offQueue) => handle(port, data, offQueue));
          return;
        }
        // Takes a turn only to start, after the calls sent before it.
        const task = queue.run(async () => undefined).then(() => handle(port, data, stayInQueue));
        background = Promise.all([background, task]);
      });
    },
    ports: () => attached.size,
    idle: () => Promise.all([queue.idle(), background]).then(() => undefined),
    close() {
      database?.close();
      database = null;
      capture = null;
    },
  };
}
