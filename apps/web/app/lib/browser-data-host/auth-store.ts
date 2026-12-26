import type { AuthFailure, AuthSessionStore, SignedInAuth, SignInProof } from '@app/db/browser';
import { z } from 'zod';
import { browserKeyStore } from './key-store.js';

const unavailable: AuthFailure = {
  ok: false,
  code: 'unreachable',
  message: 'Could not reach the sync service. Check your connection.',
};
const expired: AuthFailure = { ok: false, code: 'session-expired', message: 'Sign in again.' };
const signed = z.object({
  ok: z.literal(true),
  confirmation: z.uuid().optional(),
  value: z.object({
    session: z.object({
      slot: z.uuid(),
      userId: z.string().min(1),
      email: z.string(),
      accessToken: z.string().min(1),
      expiresAt: z.number(),
    }),
    generation: z.number(),
  }),
});
const failure = z.object({
  ok: z.literal(false),
  code: z.enum([
    'invalid-code',
    'invite-gone',
    'not-provisioned',
    'rate-limited',
    'session-expired',
    'unreachable',
    'server-error',
  ]),
  message: z.string(),
});
const epochs = z.object({
  active: z.uuid().nullable(),
  pending: z.array(z.uuid()),
  preview: z.uuid().optional(),
});
type State = z.infer<typeof epochs>;

/** Kept outside snapshot CAS so a stale sql.js working copy cannot undo logout.
 * Only random slot names, never access or refresh credentials. */
async function state(next?: State): Promise<State> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mv-auth-epochs', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('epochs');
    request.onerror = () => reject(new Error('Could not open session state.'));
    request.onsuccess = () => resolve(request.result);
  });
  return new Promise<State>((resolve, reject) => {
    const tx = db.transaction('epochs', next ? 'readwrite' : 'readonly');
    const store = tx.objectStore('epochs');
    const request = next ? store.put(next, 'current') : store.get('current');
    tx.oncomplete = () =>
      resolve(next ?? epochs.safeParse(request.result).data ?? { active: null, pending: [] });
    tx.onabort = () => reject(new Error('Could not persist session state.'));
    db.close();
  });
}

/** One same-origin call to the session broker; `null` when it did not answer. */
export async function postAuth(
  path: string,
  slot: string,
  input?: SignInProof | { confirmation: string },
): Promise<unknown> {
  return fetch(`/api/auth/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    mode: 'same-origin',
    // WebKit sends `Origin: null` under the default referrer policy, which
    // the broker correctly rejects; same-origin keeps the serialized origin.
    referrerPolicy: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-MangaVerse-CSRF': '1' },
    body: JSON.stringify({ slot, ...input }),
    signal: AbortSignal.timeout(15000),
  })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
}

/** Browsers without Web Locks still serialize on an exclusive transaction.
 * Separate database: the epoch writes must commit before we release the lock.
 * The browser aborts the transaction if the owner tab dies. */
async function exclusive<T>(run: () => Promise<T>): Promise<T> {
  if (typeof navigator.locks !== 'undefined') return navigator.locks.request('mv-auth', run);
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('mv-auth-mutex', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('lock');
    open.onerror = () => reject(new Error('Session lock unavailable.'));
    open.onsuccess = () => {
      const tx = open.result.transaction('lock', 'readwrite');
      const store = tx.objectStore('lock');
      let done = false;
      const hold = () => {
        if (!done) store.get('owner').onsuccess = hold;
      };
      tx.onabort = () => reject(new Error('Session lock lost.'));
      store.get('owner').onsuccess = () => {
        hold();
        void run()
          .then(resolve, reject)
          .finally(() => {
            done = true;
          });
      };
      open.result.close();
    };
  });
}

/** Hold through receipt of Set-Cookie, not just dispatch. */
export function browserAuthStore(
  persist = state,
  send = postAuth,
  lock = exclusive,
): AuthSessionStore {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('mv-auth');
  const invalidated = new Set<string>();
  let preview: { slot: string; previous: string | null; confirmation: string } | undefined;
  if (channel)
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (typeof data !== 'string') return;
      invalidated.add(data);
      if (preview?.slot === data) preview = undefined;
    };
  async function drain(): Promise<boolean> {
    const current = await persist();
    const [slot, ...remaining] = current.pending;
    if (slot) {
      const answer = await send('logout', slot);
      if (
        !z.object({ ok: z.literal(true) }).safeParse(answer).success &&
        !z.object({ code: z.literal('session-expired') }).safeParse(answer).success
      )
        return false;
      await persist({
        ...current,
        pending: remaining,
      });
      return drain();
    }
    return true;
  }
  // Caller owns the same cross-tab lock as save/refresh. Never interpret
  // a stale preview dismissal as a request to sign out the active account.
  async function retirePreview(current: State, slot: string) {
    if (preview?.slot === slot) preview = undefined;
    if (current.preview !== slot || current.active === slot) return;
    await persist({ active: current.active, pending: [...new Set([...current.pending, slot])] });
    invalidated.add(slot);
    channel?.postMessage(slot);
  }
  // The preview dialog and confirmation nonce die with their host. A new
  // host must retire, never restore, that slot even if SQLite has no account.
  // Queue before network I/O; only the broker can expire an HttpOnly cookie.
  let restored = false;
  async function restore() {
    if (restored) return;
    const current = await persist();
    if (current.preview) await retirePreview(current, current.preview);
    restored = true;
  }
  void lock(async () => {
    await restore();
    await drain();
  }).catch(() => false);
  if (typeof self !== 'undefined' && typeof self.addEventListener === 'function') {
    self.addEventListener('online', () => {
      void lock(drain).catch(() => false);
    });
  }
  async function exchange(
    slot: string,
    input?: SignInProof,
  ): Promise<AuthFailure | { ok: true; value: SignedInAuth }> {
    await restore();
    if (input) {
      const current = await persist();
      if (current.preview) await retirePreview(current, current.preview);
    }
    if (!(await drain())) return unavailable;
    const current = await persist();
    if (!input && current.active !== slot) return expired;
    // Record the slot before a response can install a cookie, including when
    // the owner dies after headers arrive but before the body is parsed.
    if (input) await persist({ ...current, preview: slot });
    const result = await send(
      input === undefined ? 'refresh' : 'invite' in input ? 'redeem' : 'verify',
      slot,
      input,
    );
    const parsed = signed.safeParse(result);
    if (
      !parsed.success ||
      parsed.data.value.session.slot !== slot ||
      (input && !parsed.data.confirmation)
    ) {
      if (input) {
        await retirePreview(await persist(), slot);
        await drain();
      }
      return failure.safeParse(result).data ?? unavailable;
    }
    if (input && parsed.data.confirmation)
      preview = { slot, previous: current.active, confirmation: parsed.data.confirmation };
    return {
      ok: true,
      value: {
        ...parsed.data.value,
        session: { ...parsed.data.value.session, refreshToken: '', uploadLocalData: false },
      },
    };
  }
  return {
    kind: 'browser',
    keys: browserKeyStore(),
    cancelPreview: async (slot) =>
      lock(async () => {
        await retirePreview(await persist(), slot);
        await drain();
      }),
    valid: (slot) => !invalidated.has(slot),
    read: async (_, slot) =>
      lock(async () => {
        await restore();
        const current = await persist();
        if (current.pending.length) await drain();
        return current.active === slot ? slot : null;
      }).catch(() => null),
    save: async (_, slot) =>
      lock(async () => {
        const current = await persist();
        if (current.active === slot) return true;
        if (
          current.preview !== slot ||
          preview?.slot !== slot ||
          preview.previous !== current.active ||
          invalidated.has(slot)
        )
          return false;
        const answer = await send('confirm', slot, { confirmation: preview.confirmation });
        if (!z.object({ ok: z.literal(true) }).safeParse(answer).success) {
          await retirePreview(current, slot);
          await drain();
          return false;
        }
        await persist({
          active: slot,
          pending: current.active
            ? [...new Set([...current.pending, current.active])]
            : current.pending,
        });
        preview = undefined;
        if (current.active) channel?.postMessage(current.active);
        return true;
      }),
    clear: async (_, slot) =>
      lock(async () => {
        const current = await persist();
        await persist({
          ...current,
          active: current.active === slot ? null : current.active,
          pending: [...new Set([...current.pending, slot])],
        });
        invalidated.add(slot);
        channel?.postMessage(slot);
        await drain();
      }),
    verify: async (input) =>
      lock(() => exchange(crypto.randomUUID(), input)).catch(() => unavailable),
    refresh: async (session) =>
      lock(async () => {
        if (!session.slot) return expired;
        const result = await exchange(session.slot);
        if (!result.ok) return result;
        if (result.value.session.userId !== session.userId) return expired;
        return { ok: true as const, value: result.value.session };
      }).catch(() => unavailable),
  };
}
