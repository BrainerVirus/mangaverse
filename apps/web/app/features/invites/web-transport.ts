import type { LocalDataHandle } from '@/data/local-data-handle';
import { readGatewayAccess, readSyncConfig } from '@/features/sync';
import { createInviteAdminTransport, type InviteAdminTransport } from './transport.js';

/**
 * The app's transport: the bearer is the sync session's access token, read fresh (and
 * refreshed when near expiry) from whichever process holds the session. Without a sync
 * configuration or a session there is no token, so nothing is sent and the page shows
 * "not available". The desktop data host never discloses the token, so Electron never
 * calls the endpoint either.
 */
export function createAppInviteAdminTransport(db: LocalDataHandle | null): InviteAdminTransport {
  const config = readSyncConfig();
  return createInviteAdminTransport({
    getAccessToken: () =>
      db === null || config === null
        ? Promise.resolve(null)
        : readGatewayAccess(db, config).then((access) => access?.accessToken ?? null),
  });
}
