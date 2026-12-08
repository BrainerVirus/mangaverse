/**
 * Invite sign-in against the LOCAL Supabase stack (#227).
 *
 * Skipped unless `SYNC_LOCAL_STACK=1` (run with the other local-stack test through
 * `pnpm test:sync-client`). It provisions a user and invite with the owner script, signs
 * in through the same fetch-based seam the renderer uses, uploads a first-sign-in
 * snapshot, converges a second device that signs in with the same email + code, then
 * deletes the account's sync data and proves the other device stops.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toChapterId, toProviderMappingId } from '@app/shared';
import type { SyncPullResult, SyncPushInput, SyncPushResult } from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { createMangaIdentityWithInitialMapping } from '../repositories/identities.js';
import {
  addLibraryEntry,
  listLibraryEntries,
  updateLibraryEntryReadingProgress,
} from '../repositories/library.js';
import { upsertChapterMetadata } from '../repositories/chapters.js';
import { upsertChapterReadState } from '../repositories/read-state.js';
import { signInWithInvite } from './auth.js';
import { createSyncEngine } from './engine.js';
import { enqueueLocalSnapshot } from './snapshot.js';
import { setSyncSession } from './local-state.js';
import type { SyncSession, SyncTransport } from './types.js';

const enabled = process.env.SYNC_LOCAL_STACK === '1';
const repoRoot = resolve(process.cwd(), '../..');

interface StackEnv {
  readonly apiUrl: string;
  readonly restUrl: string;
  readonly anonKey: string;
}

function readStack(): StackEnv {
  const output = execFileSync('supabase', ['status', '-o', 'env'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const values: Record<string, string> = {};
  for (const line of output.split('\n')) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]!] = match[2]!.replace(/^"(.*)"$/, '$1');
  }
  const apiUrl = values.API_URL ?? 'http://127.0.0.1:54321';
  const restUrl = values.REST_URL ?? `${apiUrl}/rest/v1`;
  const anonKey = values.ANON_KEY;
  if (anonKey === undefined) throw new Error('local Supabase anon key missing');
  return { apiUrl, restUrl, anonKey };
}

/** Runs the owner procedure and returns the invitee's email + code. */
function provisionInvite(): { email: string; code: string; userId: string } {
  const output = execFileSync(
    process.execPath,
    [
      resolve(repoRoot, 'scripts/sync/provision-invite.mjs'),
      '--email',
      `auth-${Date.now()}@example.test`,
    ],
    { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const line = output.trim().split('\n').at(-1);
  if (line === undefined) throw new Error('provision script printed nothing');
  return JSON.parse(line) as { email: string; code: string; userId: string };
}

function authConfig(stack: StackEnv) {
  return { url: stack.apiUrl, anonKey: stack.anonKey };
}

function transportFor(stack: StackEnv, accessToken: string): SyncTransport {
  const rpc = async <T>(path: string, body: unknown): Promise<T> => {
    const response = await fetch(`${stack.restUrl}${path}`, {
      method: 'POST',
      headers: {
        apikey: stack.anonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Accept-Profile': 'sync',
        'Content-Profile': 'sync',
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path} failed (${response.status}): ${text}`);
    return JSON.parse(text) as T;
  };
  return {
    pull: ({ cursor, limit }) =>
      rpc<SyncPullResult>('/rpc/pull', { p_cursor: cursor, p_limit: limit }),
    push: (records: SyncPushInput) => rpc<SyncPushResult>('/rpc/push', { p_records: records }),
    deleteMyData: () => rpc<{ generation: number }>('/rpc/delete_my_data', {}),
    async readGeneration() {
      const response = await fetch(`${stack.restUrl}/accounts?select=generation`, {
        headers: {
          apikey: stack.anonKey,
          Authorization: `Bearer ${accessToken}`,
          'Accept-Profile': 'sync',
        },
      });
      const rows = (await response.json()) as { generation: number }[];
      return rows[0]?.generation ?? 0;
    },
  };
}

function engineFor(
  stack: StackEnv,
  db: Parameters<typeof setSyncSession>[0],
  session: SyncSession,
  token: string,
) {
  setSyncSession(db, session);
  return createSyncEngine({ db, transport: transportFor(stack, token), session, pullLimit: 200 });
}

describe.skipIf(!enabled)('invite sign-in against the local stack', () => {
  it('signs in, uploads a first snapshot and converges a second device, then stops after delete', async () => {
    const stack = readStack();
    const invite = provisionInvite();

    const first = await signInWithInvite(authConfig(stack), {
      email: invite.email,
      code: invite.code,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.session.userId).toBe(invite.userId);
    expect(first.value.generation).toBe(0);
    expect(first.value.returning).toBe(false);

    const accountId = first.value.session.userId;
    const deviceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const a = await createSqlJsHarness();

    // Seed without a session, as a local-only library, then upload through the snapshot.
    const created = await createMangaIdentityWithInitialMapping(a.db, {
      canonicalTitle: 'Auth Title',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: `auth-${Date.now()}`,
    });
    if (!created.ok) throw new Error('seed failed');
    await addLibraryEntry(a.db, { mangaId: created.value.mangaId, status: 'reading' });
    const chapter = await upsertChapterMetadata(a.db, {
      mangaId: created.value.mangaId,
      providerMappingId: toProviderMappingId(created.value.mappingId),
      providerId: 'mangadex',
      providerChapterId: 'auth-ch-1',
      title: 'Chapter 1',
      index: 1,
    });
    if (!chapter.ok) throw new Error('chapter seed failed');
    await upsertChapterReadState(a.db, {
      chapterId: toChapterId(chapter.value.chapterId),
      mangaId: created.value.mangaId,
      providerMappingId: toProviderMappingId(created.value.mappingId),
      progress: { readPercent: 55, lastPageIndex: 5, completed: false },
    });
    await updateLibraryEntryReadingProgress(a.db, {
      mangaId: created.value.mangaId,
      chapterId: toChapterId(chapter.value.chapterId),
      progressPercent: 55,
    });

    const sessionA: SyncSession = { accountId, deviceId, expectedGeneration: 0 };
    setSyncSession(a.db, sessionA);
    enqueueLocalSnapshot(a.db, sessionA);
    const engineA = createSyncEngine({
      db: a.db,
      transport: transportFor(stack, first.value.session.accessToken),
      session: sessionA,
      pullLimit: 200,
    });
    const uploaded = await engineA.syncNow();
    expect(uploaded.pushed).toBeGreaterThan(1);

    // The second device signs in with the same email + code; the invite is already used,
    // which the seam accepts for this user's existing account.
    const second = await signInWithInvite(authConfig(stack), {
      email: invite.email,
      code: invite.code,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.returning).toBe(true);
    expect(second.value.session.userId).toBe(accountId);

    const b = await createSqlJsHarness();
    const engineB = engineFor(
      stack,
      b.db,
      { accountId, deviceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', expectedGeneration: 0 },
      second.value.session.accessToken,
    );
    const pulled = await engineB.syncNow();
    expect(pulled.pulled).toBeGreaterThan(1);
    const entries = await listLibraryEntries(b.db);
    expect(entries.find((entry) => entry.mangaId === created.value.mangaId)?.progressPercent).toBe(
      55,
    );

    // Delete-my-sync-data on A bumps the generation; B's next pass must stop and ask.
    const generation = await engineA.deleteMyData();
    expect(generation).toBe(1);
    const stopped = await engineB.syncNow();
    expect(stopped.stopped).toBe('generation-mismatch');

    // A later sign-in sees the bumped generation instead of the original one.
    const returning = await signInWithInvite(authConfig(stack), {
      email: invite.email,
      code: invite.code,
    });
    expect(returning.ok).toBe(true);
    if (!returning.ok) return;
    expect(returning.value.generation).toBe(1);
  }, 120_000);
});
