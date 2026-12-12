// The data host's utility process: owns the native SQLite file and serves the ports main
// attaches. Started by main with MANGAVERSE_DATA_HOST_DB naming the database file.
import { createDataHost, resolveSyncServiceConfig } from '@app/db/host';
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

const host = createDataHost({ databasePath, syncService });
const parentMessage = z.object({ type: z.literal('attach') });

process.parentPort.on('message', (event) => {
  const [port] = event.ports;
  if (!parentMessage.safeParse(event.data).success || port === undefined) return;
  host.attach({
    postMessage: (reply) => port.postMessage(reply),
    onMessage: (listener) => {
      port.on('message', (message) => listener(message.data));
      port.start();
    },
    onClose: (listener) => port.once('close', listener),
  });
});

process.on('exit', () => host.close());
