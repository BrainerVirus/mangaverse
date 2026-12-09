import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

// #459 on the production build: the sync engine runs inside the data host, so Settings →
// Sync signs in, uploads the seeded library and shows status while the renderer never
// holds the database or the token. The host reaches a localhost Supabase stub through the
// runtime SUPABASE_URL/SUPABASE_ANON_KEY launch env.
//
// Build first with a public sync config baked in, e.g.
//   SUPABASE_URL=http://supabase.e2e.test SUPABASE_ANON_KEY=e2e-anon-key pnpm --filter @app/desktop build
// The launch env then points the data host at the stub's real origin.

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const dbPackageRoot = join(desktopRoot, '../../packages/db');
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
const DATABASE = 'mangaverse.sqlite';
const EMAIL = 'host@example.test';
const ACCESS_TOKEN = 'e2e-host-access-token';

const cleanups: (() => void | Promise<void>)[] = [];

test.afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await Promise.resolve(cleanup()).catch(() => undefined);
  }
});

interface StubSupabase {
  readonly origin: string;
  readonly requests: string[];
  close(): Promise<void>;
}

/** A Supabase stub the host can reach over loopback: email OTP, push, pull, delete. */
async function startStubSupabase(): Promise<StubSupabase> {
  const requests: string[] = [];
  let seq = 0;

  const send = (response: ServerResponse, status: number, body: unknown) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://stub.local');
    requests.push(`${request.method} ${url.pathname}`);
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = chunks.length === 0 ? undefined : JSON.parse(Buffer.concat(chunks).toString());

      if (url.pathname === '/auth/v1/otp') {
        return send(response, 200, {});
      }
      if (url.pathname === '/auth/v1/verify') {
        return send(response, 200, {
          access_token: ACCESS_TOKEN,
          refresh_token: 'e2e-host-refresh-token',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: EMAIL },
        });
      }
      if (url.pathname === '/auth/v1/token') {
        return send(response, 200, {
          access_token: ACCESS_TOKEN,
          refresh_token: 'e2e-host-refresh-token',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: EMAIL },
        });
      }
      if (url.pathname === '/rest/v1/accounts') {
        return send(response, 200, [{ generation: 0 }]);
      }
      if (url.pathname === '/rest/v1/rpc/push') {
        const records = (body as { p_records?: unknown[] } | undefined)?.p_records ?? [];
        const accepted: unknown[] = [];
        for (const item of records as Record<string, unknown>[]) {
          if (typeof item.fields === 'object' && item.fields !== null) {
            for (const [field, value] of Object.entries(
              item.fields as Record<string, { hlc: string }>,
            )) {
              seq += 1;
              accepted.push({
                collection: item.collection,
                record_key: item.record_key,
                field,
                hlc: value.hlc,
                server_seq: seq,
              });
            }
            continue;
          }
          seq += 1;
          accepted.push({
            collection: item.collection,
            record_key: item.record_key,
            hlc: item.hlc,
            server_seq: seq,
          });
        }
        return send(response, 200, {
          accepted,
          rejected: [],
          server_time: new Date().toISOString(),
        });
      }
      if (url.pathname === '/rest/v1/rpc/pull') {
        return send(response, 200, { cursor: 0, has_more: false, records: [], setting_fields: [] });
      }
      if (url.pathname === '/rest/v1/rpc/delete_my_data') {
        return send(response, 200, { generation: 1 });
      }
      return send(response, 404, { message: `unexpected ${url.pathname}` });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('stub has no port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    },
  };
}

/** A profile with onboarding finished and one library title, before sync ever runs. */
async function seededProfile(): Promise<string> {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-sync-settings-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const host = await import(pathToFileURL(join(dbPackageRoot, 'dist/host/index.js')).href);
  const native = host.openNativeDatabase(join(directory, DATABASE));
  const database = native.client.database;
  const now = new Date().toISOString();
  database.exec('BEGIN');
  database
    .prepare(
      'INSERT INTO manga_identities (id, canonical_title, status, content_rating, merged, default_provider_mapping_id) VALUES (?,?,?,?,?,?)',
    )
    .run('sync-manga', 'Host Sync Title', 'ongoing', 'safe', 0, 'sync-mapping');
  database
    .prepare(
      'INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id) VALUES (?,?,?,?)',
    )
    .run('sync-mapping', 'sync-manga', 'mangadex', 'sync-remote');
  database
    .prepare(
      'INSERT INTO library_entries (id, manga_id, favorite, status, unread_count, added_at, updated_at) VALUES (?,?,?,?,?,?,?)',
    )
    .run('sync-entry', 'sync-manga', 0, 'reading', 0, now, now);
  database.prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?,?,?)').run(
    'onboarding',
    JSON.stringify({
      status: 'completed',
      currentStep: 'provider',
      completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
      startedAt: now,
      completedAt: now,
    }),
    now,
  );
  database.exec('COMMIT');
  native.close();
  return directory;
}

async function launch(
  userDataDir: string,
  stub: StubSupabase,
): Promise<{ app: ElectronApplication; page: Page }> {
  if (!existsSync(join(desktopRoot, 'dist/renderer/index.html'))) {
    throw new Error('Build the desktop app first: pnpm --filter @app/desktop build');
  }
  const env = { ...process.env } as Record<string, string>;
  delete env.VITE_DEV_SERVER_URL;
  // The renderer was built with *some* public sync config; the runtime env points the
  // data host (where the engine and token live) at this test's stub.
  env.SUPABASE_URL = stub.origin;
  env.SUPABASE_ANON_KEY = 'e2e-anon-key';
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, `--user-data-dir=${userDataDir}`],
    env,
  });
  cleanups.unshift(() => void app.close().catch(() => undefined));
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

test.describe.configure({ timeout: 120_000 });

test('Given a signed-out device, When Settings → Sync signs in and uploads, Then the host holds the token and sign-out keeps the library', async () => {
  const stub = await startStubSupabase();
  cleanups.unshift(() => stub.close());
  const userDataDir = await seededProfile();
  const { page } = await launch(userDataDir, stub);

  await page.goto('app://app/settings/app');
  await expect(page.getByRole('heading', { name: 'Sync' })).toBeVisible({ timeout: 20_000 });
  // A build without a public sync config cannot exercise this path; fail with the reason.
  await expect(page.getByText(/Sync is invite-only/)).toBeVisible();

  await page.getByLabel('Email').fill(EMAIL);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code', exact: true }).click();

  const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await expect(preview.getByText('Titles')).toBeVisible();
  await preview.getByRole('button', { name: `Upload to ${EMAIL}` }).click();
  await expect(preview).toBeHidden({ timeout: 20_000 });

  const section = page.getByRole('region', { name: 'App settings' });
  await expect(section.getByText(EMAIL)).toBeVisible();
  await expect(section.getByText('Last synced')).toBeVisible();
  await expect(section.getByText('Nothing waiting')).toBeVisible();

  // A reload runs the DB-ready scheduler trigger; the pass still executes in the host.
  const pullsBeforeReload = stub.requests.filter(
    (request) => request === 'POST /rest/v1/rpc/pull',
  ).length;
  await page.reload();
  await expect(section.getByText(EMAIL)).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => stub.requests.filter((request) => request === 'POST /rest/v1/rpc/pull').length, {
      timeout: 20_000,
    })
    .toBeGreaterThan(pullsBeforeReload);

  // The engine ran in the host: the OTP request/verify and both sync RPCs reached the stub.
  expect(stub.requests).toContain('POST /auth/v1/otp');
  expect(stub.requests).toContain('POST /auth/v1/verify');
  expect(stub.requests).toContain('POST /rest/v1/rpc/push');
  expect(stub.requests).toContain('POST /rest/v1/rpc/pull');

  // The token is in the host's sync_state; the renderer's web storage never saw it.
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(join(userDataDir, DATABASE), { readOnly: true });
  const authRows = database
    .prepare("SELECT value_json FROM sync_state WHERE key = 'auth'")
    .all() as { value_json: string }[];
  database.close();
  expect(authRows).toHaveLength(1);
  expect(JSON.parse(authRows[0]!.value_json).accessToken).toBe(ACCESS_TOKEN);
  const rendererStorage = await page.evaluate(() => ({
    local: JSON.stringify(localStorage),
    session: JSON.stringify(sessionStorage),
  }));
  expect(rendererStorage.local).not.toContain(ACCESS_TOKEN);
  expect(rendererStorage.session).not.toContain(ACCESS_TOKEN);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
  await page.goto('app://app/library');
  await expect(page.getByText('Host Sync Title').first()).toBeVisible({ timeout: 20_000 });
});
