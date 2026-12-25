// The data host's utility process: owns the native SQLite file and serves the ports main
// attaches. Started by main with MANGAVERSE_DATA_HOST_DB naming the database file.
import {
  createDataHost,
  resolveSyncServiceConfig,
  refreshAuthSession,
  textKeyStore,
  type AuthSessionStore,
} from '@app/db/host';
import { z } from 'zod';

const databasePath = process.env.MANGAVERSE_DATA_HOST_DB;
if (databasePath === undefined || databasePath.length === 0) {
  throw new Error('MANGAVERSE_DATA_HOST_DB is not set');
}

// Runtime values win (the E2E launch points the host at a localhost stub); otherwise the
// values the desktop bundle was built with keep a packaged app configured.
const buildProfile =
  typeof __MANGAVERSE_BUILD_PROFILE__ === 'string' ? __MANGAVERSE_BUILD_PROFILE__ : '';
const buildUrl =
  typeof __MANGAVERSE_BUILD_SUPABASE_URL__ === 'string' ? __MANGAVERSE_BUILD_SUPABASE_URL__ : '';
const buildAnonKey =
  typeof __MANGAVERSE_BUILD_SUPABASE_ANON_KEY__ === 'string'
    ? __MANGAVERSE_BUILD_SUPABASE_ANON_KEY__
    : '';

// A release build baked the project the renderer was compiled with. A launch-time
// override there would point the data host at a different project than the renderer
// (which cannot read runtime env), a silent two-process split, so this half refuses it.
// `desktop-local` and `test` keep the runtime-first order: the E2E stub and a local
// desktop build have no project of their own. A partial runtime pair is ignored rather
// than mixed with the baked one.
const runtimeWins = buildProfile !== 'desktop-release';
const runtimeUrl = process.env.SUPABASE_URL ?? '';
const runtimeAnonKey = process.env.SUPABASE_ANON_KEY ?? '';
if (
  !runtimeWins &&
  ((runtimeUrl !== '' && runtimeUrl !== buildUrl) ||
    (runtimeAnonKey !== '' && runtimeAnonKey !== buildAnonKey))
) {
  console.warn(
    '[data-host] ignoring launch-time SUPABASE_URL/SUPABASE_ANON_KEY for a desktop-release build: the bundled project config wins so both processes agree',
  );
}
const runtimeOverride =
  runtimeWins && runtimeUrl !== '' && runtimeAnonKey !== ''
    ? { SUPABASE_URL: runtimeUrl, SUPABASE_ANON_KEY: runtimeAnonKey }
    : null;
const syncService = resolveSyncServiceConfig(
  runtimeOverride ?? { SUPABASE_URL: buildUrl, SUPABASE_ANON_KEY: buildAnonKey },
);

const replies = new Map<string, (value: string | null) => void>();
const vaultResult = z.object({
  type: z.literal('auth-result'),
  request: z.string(),
  value: z.string().nullable(),
});
function vault(action: 'read' | 'save' | 'clear', subject: string, slot: string, value?: string) {
  if (!syncService) return Promise.resolve(null);
  const request = crypto.randomUUID();
  return new Promise<string | null>((resolve) => {
    replies.set(request, resolve);
    process.parentPort.postMessage({
      type: 'auth-vault',
      request,
      action,
      subject,
      slot,
      value,
      project: syncService.url,
    });
  });
}
/** The vault keeps one sealed file per account and slot; the session uses the other slots. */
const KEY_SLOT = 'account-key';
const authStore: AuthSessionStore = {
  kind: 'desktop',
  keys: textKeyStore({
    read: (accountId) => vault('read', accountId, KEY_SLOT),
    save: async (accountId, text) => (await vault('save', accountId, KEY_SLOT, text)) === 'saved',
    clear: async (accountId) => {
      await vault('clear', accountId, KEY_SLOT);
    },
  }),
  read: (subject, id) => vault('read', subject, id),
  save: async (subject, id, value) => (await vault('save', subject, id, value)) === 'saved',
  clear: async (subject, id) => {
    await vault('clear', subject, id);
  },
  async revoke(session) {
    if (!syncService) return;
    // Local erasure above is unconditional. A disconnected host cannot
    // guarantee remote invalidation and must not retain a token for retry.
    await fetch(`${syncService.url}/auth/v1/logout?scope=local`, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { apikey: syncService.anonKey, Authorization: `Bearer ${session.accessToken}` },
    }).catch(() => undefined);
  },
  async refresh(session) {
    const refreshToken =
      session.refreshToken || (session.slot && (await vault('read', session.userId, session.slot)));
    if (!refreshToken || !syncService)
      return { ok: false, code: 'session-expired', message: 'Sign in again.' };
    return refreshAuthSession(syncService, { ...session, refreshToken });
  },
};
const host = createDataHost({ databasePath, syncService, authStore });
const parentMessage = z.object({ type: z.literal('attach') });

process.parentPort.on('message', (event) => {
  const reply = vaultResult.safeParse(event.data);
  if (reply.success) {
    replies.get(reply.data.request)?.(reply.data.value);
    replies.delete(reply.data.request);
    return;
  }
  const [port] = event.ports;
  if (!parentMessage.safeParse(event.data).success || port === undefined) return;
  host.attach({
    postMessage: (answer) => port.postMessage(answer),
    onMessage: (listener) => {
      port.on('message', (message) => listener(message.data));
      port.start();
    },
    onClose: (listener) => port.once('close', listener),
  });
});

process.on('exit', () => host.close());
