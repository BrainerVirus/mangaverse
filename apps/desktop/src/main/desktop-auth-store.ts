import { refreshAuthSession, textKeyStore, type AuthSessionStore } from '@app/db/host';

type DesktopVaultAction = 'read' | 'save' | 'clear';
type DesktopVaultCall = (
  action: DesktopVaultAction,
  subject: string,
  slot: string,
  value?: string,
) => Promise<string | null>;

/** The vault keeps one sealed file per account and slot; the session uses the other slots. */
const KEY_SLOT = 'account-key';

export function createDesktopAuthStore(
  syncService: Parameters<typeof refreshAuthSession>[0] | null,
  vault: DesktopVaultCall,
): AuthSessionStore {
  const clear = async (subject: string, slot: string): Promise<void> => {
    if (!syncService) return;
    if ((await vault('clear', subject, slot)) !== 'cleared') {
      throw new Error('Could not clear the saved secret.');
    }
  };
  return {
    kind: 'desktop',
    keys: textKeyStore({
      read: (accountId) => vault('read', accountId, KEY_SLOT),
      save: async (accountId, text) => (await vault('save', accountId, KEY_SLOT, text)) === 'saved',
      clear: (accountId) => clear(accountId, KEY_SLOT),
    }),
    read: (subject, id) => vault('read', subject, id),
    save: async (subject, id, value) => (await vault('save', subject, id, value)) === 'saved',
    clear,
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
        session.refreshToken ||
        (session.slot && (await vault('read', session.userId, session.slot)));
      if (!refreshToken || !syncService)
        return { ok: false, code: 'session-expired', message: 'Sign in again.' };
      return refreshAuthSession(syncService, { ...session, refreshToken });
    },
  };
}
