/**
 * Passwordless email sign-in against the LOCAL Supabase stack (#227/#481).
 *
 * Skipped unless `SYNC_LOCAL_STACK=1` (run with the other local-stack test through
 * `pnpm test:sync-client`). It provisions a user with the owner script (admin user + a
 * `sync.accounts` marker), asks for an emailed one-time code, reads the code from the
 * local mail catcher (Inbucket), verifies it, uploads a first-sign-in snapshot, converges
 * a second device that signs in the same way, then deletes the account's sync data and
 * proves the other device stops. It also measures that an unknown address gets the same
 * neutral answer and no auth user.
 *
 * Codes and tokens are read into local variables only; nothing here prints them.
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
import { requestSignInCode, verifySignInCode } from './auth.js';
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
  readonly serviceRoleKey: string;
  /** The mail catcher origin (Mailpit on newer CLI, Inbucket on older). */
  readonly mailcatcherUrl: string;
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
  const serviceRoleKey = values.SERVICE_ROLE_KEY;
  if (anonKey === undefined) throw new Error('local Supabase anon key missing');
  if (serviceRoleKey === undefined) throw new Error('local Supabase service-role key missing');
  return {
    apiUrl,
    restUrl,
    anonKey,
    serviceRoleKey,
    mailcatcherUrl: values.MAILPIT_URL ?? values.INBUCKET_URL ?? 'http://127.0.0.1:54324',
  };
}

/** Runs the owner procedure and returns the provisioned address + id (never a secret). */
function provisionUser(): { email: string; userId: string } {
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
  const parsed = JSON.parse(line) as { email: string; userId: string };
  if (typeof parsed.email !== 'string' || typeof parsed.userId !== 'string') {
    throw new Error('provision script output is missing email or userId');
  }
  return parsed;
}

interface MailMessage {
  /** Mailpit uses `ID`; Inbucket uses `id`. */
  readonly ID?: string;
  readonly id?: string;
  readonly To?: readonly { readonly Address?: string }[];
  readonly Text?: string;
  readonly HTML?: string;
  readonly body?: { readonly text?: string; readonly html?: string };
  readonly text?: string;
  readonly html?: string;
}

function sixDigitCode(text: string): string | undefined {
  return /\b(\d{6})\b/.exec(text)?.[1];
}

async function mailpitCode(stack: StackEnv, email: string): Promise<string | undefined> {
  const listed = await fetch(`${stack.mailcatcherUrl}/api/v1/messages?limit=50`).catch(
    () => undefined,
  );
  if (listed === undefined || !listed.ok) return undefined;
  const body = (await listed.json().catch(() => null)) as {
    readonly messages?: readonly MailMessage[];
  } | null;
  const matching = (body?.messages ?? []).filter((message) =>
    (message.To ?? []).some((recipient) => recipient.Address === email),
  );
  for (const summary of matching) {
    if (summary.ID === undefined) continue;
    const detail = await fetch(
      `${stack.mailcatcherUrl}/api/v1/message/${encodeURIComponent(summary.ID)}`,
    ).catch(() => undefined);
    if (detail === undefined || !detail.ok) continue;
    const message = (await detail.json().catch(() => null)) as MailMessage | null;
    const code = sixDigitCode(`${message?.Text ?? ''}\n${message?.HTML ?? ''}`);
    if (code !== undefined) return code;
  }
  return undefined;
}

async function inbucketCode(stack: StackEnv, email: string): Promise<string | undefined> {
  for (const mailbox of [email, email.split('@')[0] ?? email]) {
    const listed = await fetch(
      `${stack.mailcatcherUrl}/api/v1/mailbox/${encodeURIComponent(mailbox)}`,
    ).catch(() => undefined);
    if (listed === undefined || !listed.ok) continue;
    const body = (await listed.json().catch(() => null)) as unknown;
    const messages = Array.isArray(body)
      ? (body as readonly MailMessage[])
      : ((body as { messages?: readonly MailMessage[] } | null)?.messages ?? []);
    const newest = messages.at(-1);
    if (newest?.id === undefined) continue;
    const detail = await fetch(
      `${stack.mailcatcherUrl}/api/v1/mailbox/${encodeURIComponent(mailbox)}/${encodeURIComponent(newest.id)}`,
    ).catch(() => undefined);
    if (detail === undefined || !detail.ok) continue;
    const message = (await detail.json().catch(() => null)) as MailMessage | null;
    const code = sixDigitCode(
      `${message?.body?.text ?? message?.text ?? ''}\n${message?.body?.html ?? message?.html ?? ''}`,
    );
    if (code !== undefined) return code;
  }
  return undefined;
}

/**
 * Waits for the address's newest message and returns its six-digit code. Newer Supabase
 * CLIs run Mailpit; older ones run Inbucket, so both are tried. The code lives only in
 * this local variable; it is never logged or asserted against.
 */
async function waitForCode(stack: StackEnv, email: string): Promise<string> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const code = (await mailpitCode(stack, email)) ?? (await inbucketCode(stack, email));
    if (code !== undefined) return code;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1_000));
  }
  throw new Error('no one-time code arrived in the local mail catcher');
}

async function findAuthUser(stack: StackEnv, email: string): Promise<unknown> {
  const response = await fetch(`${stack.apiUrl}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: {
      apikey: stack.serviceRoleKey,
      Authorization: `Bearer ${stack.serviceRoleKey}`,
    },
  });
  if (!response.ok) throw new Error(`admin list users failed (${response.status})`);
  const body = (await response.json()) as unknown;
  const users = Array.isArray(body) ? body : ((body as { users?: unknown[] }).users ?? []);
  return (users as readonly { email?: unknown }[]).find((user) => user.email === email);
}

/** The raw HTTP answer for an OTP request; used only to measure anti-enumeration. */
async function rawOtpStatus(stack: StackEnv, email: string): Promise<number> {
  const response = await fetch(`${stack.apiUrl}/auth/v1/otp`, {
    method: 'POST',
    headers: {
      apikey: stack.anonKey,
      Authorization: `Bearer ${stack.anonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, create_user: false }),
  });
  return response.status;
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

describe.skipIf(!enabled)('email OTP sign-in against the local stack', () => {
  it('signs in, uploads a first snapshot and converges a second device, then stops after delete', async () => {
    const stack = readStack();
    const user = provisionUser();

    // Anti-enumeration (measured): an unknown address answers like the provisioned one
    // through the seam, and asking for it creates no auth user.
    const unknownEmail = `unknown-${Date.now()}@example.test`;
    const unknownStatus = await rawOtpStatus(stack, unknownEmail);
    expect(unknownStatus).toBeLessThan(500);
    expect(await findAuthUser(stack, unknownEmail)).toBeUndefined();
    // The seam's answer must be identical for the unknown and the provisioned address.
    expect(await requestSignInCode(authConfig(stack), { email: unknownEmail })).toEqual(
      await requestSignInCode(authConfig(stack), { email: user.email }),
    );

    const code = await waitForCode(stack, user.email);
    const first = await verifySignInCode(authConfig(stack), { email: user.email, code });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.session.userId).toBe(user.userId);
    expect(first.value.generation).toBe(0);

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

    // The second device signs in the same way with a fresh code. Supabase refuses a
    // second send for the same address inside its minimum window, so wait it out.
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
    const secondRequest = await requestSignInCode(authConfig(stack), { email: user.email });
    expect(secondRequest).toEqual({ ok: true, value: { sent: true } });
    const secondCode = await waitForCode(stack, user.email);
    const second = await verifySignInCode(authConfig(stack), {
      email: user.email,
      code: secondCode,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.session.userId).toBe(accountId);
    expect(second.value.generation).toBe(0);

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

    // The stored session's next read sees the bumped generation, the value a later sign-in
    // will carry (a third email would exceed the local send rate limit).
    expect(await transportFor(stack, second.value.session.accessToken).readGeneration()).toBe(1);
  }, 180_000);
});
