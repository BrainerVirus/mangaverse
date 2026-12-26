import { and, asc, eq } from 'drizzle-orm';
import {
  adoptServerClock,
  compareHlc,
  compareHlcOrder,
  keyParts,
  resetDecision,
  resolveServerOffset,
  type ResetDecision,
  type SyncCollection,
  type SyncPerFieldCollection,
  type SyncPushInput,
  type SyncPushResult,
  type SyncRecordPush,
  type SyncSettingsPush,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import {
  categories,
  libraryEntries,
  mangaIdentities,
  mangaProviderMappings,
  readerPreferences,
  syncAcked,
  syncOutbox,
  syncSettingState,
  themePreferences,
} from '../schema.js';
import { newestPendingEdit } from './account.js';
import { applyPull, drainPending } from './apply.js';
import {
  enqueueRecordUpsert,
  readSyncState,
  restampAheadEdits,
  writeSyncState,
} from './local-state.js';
import {
  identityPayload,
  libraryEntryPayload,
  categoryPayload,
  themePreferencePayload,
} from './payloads.js';
import type {
  OutboxEntry,
  SyncEngineOptions,
  SyncRunResult,
  SyncSession,
  SyncTransport,
} from './types.js';

interface AcceptedIndex {
  readonly byKey: Map<string, OutboxEntry>;
}

function outboxKey(collection: string, recordKey: string, field: string): string {
  return `${collection}\u0000${recordKey}\u0000${field}`;
}

/** Groups outbox rows into the RPC's record and per-field shapes. */
function buildPushInput(entries: readonly OutboxEntry[]): {
  readonly input: SyncPushInput;
  readonly index: AcceptedIndex;
} {
  const records: SyncRecordPush[] = [];
  const settings = new Map<string, SyncSettingsPush>();
  const byKey = new Map<string, OutboxEntry>();

  for (const entry of entries) {
    const field = entry.field ?? '';
    byKey.set(outboxKey(entry.collection, entry.recordKey, field), entry);
    if (field === '') {
      records.push({
        collection: entry.collection as SyncCollection,
        record_key: entry.recordKey,
        hlc: entry.hlc,
        device_id: entry.deviceId,
        deleted: entry.op === 'delete',
        payload: entry.op === 'upsert' ? (entry.payload ?? null) : null,
      });
      continue;
    }
    if (entry.collection !== 'app_settings' && entry.collection !== 'provider_settings') continue;
    const groupKey = `${entry.collection}\u0000${entry.recordKey}`;
    const group = settings.get(groupKey) ?? {
      collection: entry.collection as SyncPerFieldCollection,
      record_key: entry.recordKey,
      fields: {},
    };
    const value =
      entry.payload !== null && typeof entry.payload === 'object' && 'value' in entry.payload
        ? entry.payload.value
        : null;
    settings.set(groupKey, {
      ...group,
      fields: {
        ...group.fields,
        [field]: { hlc: entry.hlc, device_id: entry.deviceId, value },
      },
    });
  }

  return { input: [...records, ...settings.values()], index: { byKey } };
}

function readOutbox(db: AppDrizzleDb, accountId: string, limit: number): OutboxEntry[] {
  return db
    .select()
    .from(syncOutbox)
    .where(eq(syncOutbox.accountId, accountId))
    .orderBy(asc(syncOutbox.createdAt), asc(syncOutbox.id))
    .limit(limit)
    .all()
    .map((row) => ({
      id: row.id,
      collection: row.collection as SyncCollection | SyncPerFieldCollection,
      recordKey: row.recordKey,
      field: row.field,
      hlc: row.hlc,
      deviceId: row.deviceId,
      op: row.op === 'delete' ? 'delete' : 'upsert',
      payload: (row.payloadJson ?? null) as Readonly<Record<string, unknown>> | null,
    }));
}

/** Removes an outbox row only if it still holds the value this push sent. */
function ackOutboxRow(
  db: AppDrizzleDb,
  session: SyncSession,
  entry: OutboxEntry,
  storedHlc: string,
  storedDeviceId: string,
  serverSeq: number,
  deleted: boolean,
  now: number,
): void {
  const current = db.select().from(syncOutbox).where(eq(syncOutbox.id, entry.id)).get();
  if (current === undefined) return;
  if (compareHlcOrder(current.hlc, current.deviceId, entry.hlc, entry.deviceId) !== 0) return;
  db.delete(syncOutbox).where(eq(syncOutbox.id, entry.id)).run();

  const updatedAt = new Date(now).toISOString();
  const field = entry.field ?? '';
  if (field === '') {
    db.insert(syncAcked)
      .values({
        accountId: session.accountId,
        collection: entry.collection,
        recordKey: entry.recordKey,
        field: '',
        hlc: storedHlc,
        deviceId: storedDeviceId,
        serverSeq,
        deleted,
        updatedAt,
      })
      .onConflictDoUpdate({
        target: [syncAcked.accountId, syncAcked.collection, syncAcked.recordKey, syncAcked.field],
        set: { hlc: storedHlc, deviceId: storedDeviceId, serverSeq, deleted, updatedAt },
      })
      .run();
  }
}

/**
 * A stale push means the server already holds a strictly greater (hlc, device) row. Drop
 * the rejected local copy and clear what we acknowledged for the key, so the following
 * pull adopts the server's winner instead of keeping the loser under an equal clock.
 */
function dropStaleOutboxRow(db: AppDrizzleDb, session: SyncSession, entry: OutboxEntry): void {
  const current = db.select().from(syncOutbox).where(eq(syncOutbox.id, entry.id)).get();
  if (current === undefined) return;
  if (compareHlcOrder(current.hlc, current.deviceId, entry.hlc, entry.deviceId) !== 0) return;
  db.delete(syncOutbox).where(eq(syncOutbox.id, entry.id)).run();

  const field = entry.field ?? '';
  if (field === '') {
    db.delete(syncAcked)
      .where(
        and(
          eq(syncAcked.accountId, session.accountId),
          eq(syncAcked.collection, entry.collection),
          eq(syncAcked.recordKey, entry.recordKey),
          eq(syncAcked.field, ''),
        ),
      )
      .run();
  } else {
    db.delete(syncSettingState)
      .where(
        and(
          eq(syncSettingState.accountId, session.accountId),
          eq(syncSettingState.collection, entry.collection),
          eq(syncSettingState.recordKey, entry.recordKey),
          eq(syncSettingState.field, field),
        ),
      )
      .run();
  }
}

function rejectedKey(item: { collection?: string; record_key?: string; field?: string }): string {
  return outboxKey(item.collection ?? '', item.record_key ?? '', item.field ?? '');
}

/** The client sync engine: push the outbox, then pull and apply, all over the RPCs. */
export class SyncEngine {
  private readonly db: AppDrizzleDb;
  private readonly transport: SyncTransport;
  private readonly session: SyncSession;
  private readonly now: () => number;
  private readonly pullLimit: number;
  private readonly pushChunkSize: number;

  constructor(options: SyncEngineOptions) {
    this.db = options.db;
    this.transport = options.transport;
    this.session = options.session;
    this.now = options.now ?? (() => Date.now());
    this.pullLimit = options.pullLimit ?? 500;
    this.pushChunkSize = options.pushChunkSize ?? 500;
  }

  /**
   * One sync pass: check the generation, push the outbox, then pull and apply. Local
   * use is never blocked: a failure throws and the caller backs off quietly.
   */
  async syncNow(): Promise<SyncRunResult> {
    const now = this.now();
    const { accountId } = this.session;
    const state = readSyncState(this.db, accountId);

    const serverGeneration = await this.transport.readGeneration();
    if (serverGeneration !== this.session.expectedGeneration) {
      // Observing a generation does not accept it; only explicit recovery does.
      if (serverGeneration !== state.generation) {
        writeSyncState(this.db, accountId, { generation: serverGeneration }, now);
      }
      return {
        pushed: 0,
        pulled: 0,
        pendingHeld: 0,
        cursor: state.cursor,
        stopped: 'generation-mismatch',
        rejected: [],
      };
    }
    if (serverGeneration !== state.generation) {
      writeSyncState(this.db, accountId, { generation: serverGeneration }, now);
    }

    const pendingHeld = await drainPending(this.db, this.session, now);
    const pushed = await this.pushAll(serverGeneration, now);
    if (pushed.generationMismatch !== undefined) {
      writeSyncState(this.db, accountId, { generation: pushed.generationMismatch }, now);
      return {
        pushed: pushed.pushed,
        pulled: 0,
        pendingHeld,
        cursor: state.cursor,
        stopped: 'generation-mismatch',
        rejected: pushed.rejected,
      };
    }
    const pulled = await this.pullAll(now);

    return {
      pushed: pushed.pushed,
      pulled: pulled.pulled,
      pendingHeld: pendingHeld + pulled.held,
      cursor: readSyncState(this.db, accountId).cursor,
      rejected: pushed.rejected,
    };
  }

  private async pushAll(
    generation: number,
    now: number,
  ): Promise<{
    readonly pushed: number;
    readonly rejected: { collection?: string; reason: string }[];
    readonly generationMismatch?: number;
  }> {
    let pushed = 0;
    const rejected: { collection?: string; reason: string }[] = [];
    // Edits made while this pushes are newer, so they still count as unsent.
    let triedHlc = newestPendingEdit(this.db, this.session.accountId);
    let restamped = false;
    let verified = this.transport.verifyBeforePull !== true;
    // A bounded loop: each pass either drains rows or makes no progress and stops.
    for (let pass = 0; pass < 100; pass += 1) {
      const entries = readOutbox(this.db, this.session.accountId, this.pushChunkSize);
      if (entries.length === 0 && verified) break;
      const { input, index } = buildPushInput(entries);
      if (input.length === 0 && verified) break;
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- push then acknowledge, chunk by chunk
      const outcome = await this.transport.push({ records: input, generation });
      if (outcome.kind === 'generation-mismatch') {
        return { pushed, rejected, generationMismatch: outcome.generation };
      }
      verified = true;
      const progressed = this.handlePushResult(index, outcome.result, now);
      pushed += progressed.pushed;
      rejected.push(...progressed.rejected);
      const serverTimeMs = Date.parse(outcome.result.server_time);
      // A sealed clock cannot be changed by the server, so edits it refuses as too far ahead
      // get a corrected one here and go again, once.
      if (
        !restamped &&
        Number.isFinite(serverTimeMs) &&
        progressed.rejected.some(({ reason }) => reason === 'clock_ahead')
      ) {
        restamped = true;
        restampAheadEdits(this.db, this.session.accountId, serverTimeMs, this.now());
        triedHlc = newestPendingEdit(this.db, this.session.accountId);
        continue;
      }
      if (!progressed.progressed) break;
    }
    if (triedHlc !== null) writeSyncState(this.db, this.session.accountId, { triedHlc }, now);
    return { pushed, rejected };
  }

  private handlePushResult(
    index: AcceptedIndex,
    result: SyncPushResult,
    now: number,
  ): { pushed: number; progressed: boolean; rejected: { collection?: string; reason: string }[] } {
    const rejected: { collection?: string; reason: string }[] = [];
    const staleKeys = new Set<string>();
    for (const item of result.rejected) {
      if (item.reason === 'stale') {
        staleKeys.add(rejectedKey(item));
        continue;
      }
      rejected.push({
        ...(item.collection === undefined ? {} : { collection: item.collection }),
        reason: item.reason,
      });
    }

    let pushed = 0;
    for (const accepted of result.accepted) {
      const key = outboxKey(accepted.collection, accepted.record_key, accepted.field ?? '');
      const entry = index.byKey.get(key);
      if (entry === undefined) continue;
      ackOutboxRow(
        this.db,
        this.session,
        entry,
        accepted.hlc,
        entry.deviceId,
        accepted.server_seq,
        false,
        now,
      );
      pushed += 1;
    }
    // A stale rejection means the server already holds a greater (hlc, device): drop our
    // copy and whatever we acknowledged, so the following pull adopts the winner.
    for (const key of staleKeys) {
      const entry = index.byKey.get(key);
      if (entry !== undefined) {
        dropStaleOutboxRow(this.db, this.session, entry);
      }
    }

    const localNow = this.now();
    const serverTimeMs = Date.parse(result.server_time);
    const validServerTime = Number.isFinite(serverTimeMs);
    const state = readSyncState(this.db, this.session.accountId);
    const clock = adoptServerClock(
      state.clock,
      validServerTime ? serverTimeMs : localNow,
      result.accepted.map((item) => item.hlc),
    );
    // Keep the raw server time for diagnostics and persist the bounded offset that
    // `nextHlc` applies to later edits, so a behind device stops freezing its wall time at
    // the sync moment (FU6).
    writeSyncState(
      this.db,
      this.session.accountId,
      {
        clock: clock.hlc,
        ...(validServerTime
          ? {
              serverTimeMs,
              serverOffsetMs: resolveServerOffset(localNow, serverTimeMs),
            }
          : {}),
      },
      now,
    );

    const remaining = readOutbox(this.db, this.session.accountId, 1).length;
    return { pushed, progressed: pushed > 0 || staleKeys.size > 0 || remaining === 0, rejected };
  }

  /**
   * Learns the server clock from a pull response, so a device that has nothing to push
   * still calibrates before its next edit (FU6). The offset is bounded and monotonic use
   * happens in `nextHlc`; this only records it.
   */
  private captureServerTime(serverTimeText: string | undefined, now: number): void {
    if (serverTimeText === undefined) return;
    const serverTimeMs = Date.parse(serverTimeText);
    if (!Number.isFinite(serverTimeMs)) return;
    const localNow = this.now();
    writeSyncState(
      this.db,
      this.session.accountId,
      {
        serverTimeMs,
        // A valid but ahead/absurd response is stored as 0, clearing a stale offset.
        serverOffsetMs: resolveServerOffset(localNow, serverTimeMs),
      },
      now,
    );
  }

  /** An edit made after seeing a row must order after it, whichever clock was right. */
  private adoptPulledClock(rows: readonly { readonly hlc: string }[], now: number): void {
    const { clock } = readSyncState(this.db, this.session.accountId);
    let newest = clock ?? '';
    for (const { hlc } of rows) if (compareHlc(hlc, newest) > 0) newest = hlc;
    if (newest !== (clock ?? '')) {
      writeSyncState(this.db, this.session.accountId, { clock: newest }, now);
    }
  }

  private async pullAll(now: number): Promise<{ pulled: number; held: number }> {
    let pulled = 0;
    let held = 0;
    for (let pass = 0; pass < 1000; pass += 1) {
      const state = readSyncState(this.db, this.session.accountId);
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- the cursor advances only between pages
      const page = await this.transport.pull({ cursor: state.cursor, limit: this.pullLimit });
      this.captureServerTime(page.server_time, now);
      if (page.records.length === 0 && page.setting_fields.length === 0) {
        if (page.cursor > state.cursor) {
          writeSyncState(this.db, this.session.accountId, { cursor: page.cursor }, now);
        }
        if (!page.has_more || page.cursor <= state.cursor) break;
        continue;
      }
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- apply one page before the next
      const outcome = await applyPull(this.db, this.session, page, now);
      pulled += outcome.applied;
      held += outcome.held;
      this.adoptPulledClock([...page.records, ...page.setting_fields], now);
      writeSyncState(this.db, this.session.accountId, { cursor: page.cursor }, now);
      if (!page.has_more) break;
      if (outcome.applied === 0 && outcome.held > 0) break; // nothing advances; retry next sync
    }
    return { pulled, held };
  }

  /**
   * Deletes the server copy for this account, clears the local outbox and records the new
   * generation. Local rows stay on the device (a separate action removes them); a device
   * with a pending outbox stops on the generation mismatch instead of restoring data.
   */
  async deleteMyData(): Promise<number> {
    const result = await this.transport.deleteMyData();
    const now = this.now();
    this.db.delete(syncOutbox).where(eq(syncOutbox.accountId, this.session.accountId)).run();
    writeSyncState(
      this.db,
      this.session.accountId,
      { generation: result.generation, cursor: 0 },
      now,
    );
    return result.generation;
  }

  /**
   * Reset comparison for a device returning after tombstone retention. Pulls the whole
   * server picture, then decides each previously-synced local row: a row that reached the
   * server and is gone stays deleted unless edited locally (then it is restored and
   * uploaded); a row that never reached the server uploads.
   */
  async resetComparison(): Promise<{
    readonly decisions: readonly { readonly key: string; readonly decision: ResetDecision }[];
  }> {
    const now = this.now();
    const serverKeys = await this.collectServerKeys();
    const acked = this.db
      .select()
      .from(syncAcked)
      .where(and(eq(syncAcked.accountId, this.session.accountId), eq(syncAcked.field, '')))
      .all();

    const decisions: { key: string; decision: ResetDecision }[] = [];
    for (const row of acked) {
      const local = this.readLocalRow(row.collection as SyncCollection, row.recordKey);
      const pendingLocal = this.db
        .select({ hlc: syncOutbox.hlc, deviceId: syncOutbox.deviceId })
        .from(syncOutbox)
        .where(
          and(
            eq(syncOutbox.accountId, this.session.accountId),
            eq(syncOutbox.collection, row.collection),
            eq(syncOutbox.recordKey, row.recordKey),
            eq(syncOutbox.field, ''),
          ),
        )
        .get();
      const editedSinceLastSync =
        pendingLocal !== undefined &&
        compareHlcOrder(pendingLocal.hlc, pendingLocal.deviceId, row.hlc, row.deviceId) > 0;
      const presentOnServer = serverKeys.has(`${row.collection}\u0000${row.recordKey}`);
      const decision = resetDecision({
        localExists: local !== undefined,
        everReachedServer: true,
        editedSinceLastSync,
        presentOnServer,
      });
      decisions.push({ key: `${row.collection}\u0000${row.recordKey}`, decision });
      if (decision === 'keep-deleted') {
        this.deleteLocalRow(row.collection as SyncCollection, row.recordKey);
      }
      if (decision === 'restore' && local !== undefined) this.enqueueLocalRow(local, now);
    }
    return { decisions };
  }

  private async collectServerKeys(): Promise<Set<string>> {
    const keys = new Set<string>();
    let cursor = 0;
    for (let pass = 0; pass < 10_000; pass += 1) {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- the cursor advances only between pages
      const page = await this.transport.pull({ cursor, limit: 1000 });
      for (const record of page.records) {
        if (!record.deleted) keys.add(`${record.collection}\u0000${record.record_key}`);
      }
      if (!page.has_more || page.cursor <= cursor) break;
      cursor = page.cursor;
    }
    return keys;
  }

  private readLocalRow(
    collection: SyncCollection,
    recordKey: string,
  ):
    | { collection: SyncCollection; recordKey: string; payload: Record<string, unknown> }
    | undefined {
    switch (collection) {
      case 'manga_identities': {
        const row = this.db
          .select()
          .from(mangaIdentities)
          .where(eq(mangaIdentities.id, recordKey))
          .get();
        return row === undefined
          ? undefined
          : { collection, recordKey, payload: identityPayload(row) };
      }
      case 'manga_provider_mappings': {
        const [providerId, providerMangaId] = keyParts(recordKey);
        if (providerId === undefined || providerMangaId === undefined) return undefined;
        const row = this.db
          .select()
          .from(mangaProviderMappings)
          .where(
            and(
              eq(mangaProviderMappings.providerId, providerId),
              eq(mangaProviderMappings.providerMangaId, providerMangaId),
            ),
          )
          .get();
        if (row === undefined) return undefined;
        return {
          collection,
          recordKey,
          payload: { ...row, id: row.id } as Record<string, unknown>,
        };
      }
      case 'library_entries': {
        const row = this.db
          .select()
          .from(libraryEntries)
          .where(eq(libraryEntries.mangaId, recordKey))
          .get();
        return row === undefined
          ? undefined
          : { collection, recordKey, payload: libraryEntryPayload(row) };
      }
      case 'categories': {
        const row = this.db.select().from(categories).where(eq(categories.id, recordKey)).get();
        return row === undefined
          ? undefined
          : { collection, recordKey, payload: categoryPayload(row) };
      }
      case 'reader_preferences': {
        const row = this.db
          .select()
          .from(readerPreferences)
          .where(eq(readerPreferences.id, recordKey))
          .get();
        return row === undefined
          ? undefined
          : {
              collection,
              recordKey,
              payload: { id: row.id, settings: row.settingsJson, updatedAt: row.updatedAt },
            };
      }
      case 'theme_preferences': {
        const row = this.db
          .select()
          .from(themePreferences)
          .where(eq(themePreferences.id, recordKey))
          .get();
        return row === undefined
          ? undefined
          : {
              collection,
              recordKey,
              payload: themePreferencePayload(row),
            };
      }
      default:
        return undefined;
    }
  }

  private deleteLocalRow(collection: SyncCollection, recordKey: string): void {
    switch (collection) {
      case 'manga_identities':
        this.db.delete(mangaIdentities).where(eq(mangaIdentities.id, recordKey)).run();
        break;
      case 'categories':
        this.db.delete(categories).where(eq(categories.id, recordKey)).run();
        break;
      case 'library_entries':
        this.db.delete(libraryEntries).where(eq(libraryEntries.mangaId, recordKey)).run();
        break;
      case 'reader_preferences':
        this.db.delete(readerPreferences).where(eq(readerPreferences.id, recordKey)).run();
        break;
      case 'theme_preferences':
        this.db.delete(themePreferences).where(eq(themePreferences.id, recordKey)).run();
        break;
      default:
        break;
    }
  }

  private enqueueLocalRow(
    row: { collection: SyncCollection; recordKey: string; payload: Record<string, unknown> },
    now: number,
  ): void {
    enqueueRecordUpsert(this.db, row.collection, row.recordKey, row.payload, now);
  }
}

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  return new SyncEngine(options);
}
