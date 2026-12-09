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
const buildUrl =
  typeof __MANGAVERSE_BUILD_SUPABASE_URL__ === 'string' ? __MANGAVERSE_BUILD_SUPABASE_URL__ : '';
const buildAnonKey =
  typeof __MANGAVERSE_BUILD_SUPABASE_ANON_KEY__ === 'string'
    ? __MANGAVERSE_BUILD_SUPABASE_ANON_KEY__
    : '';
const syncService = resolveSyncServiceConfig({
  SUPABASE_URL: process.env.SUPABASE_URL || buildUrl,
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || buildAnonKey,
});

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
