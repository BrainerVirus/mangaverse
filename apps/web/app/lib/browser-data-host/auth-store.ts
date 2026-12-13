import type { AuthFailure, AuthSessionStore, SignedInAuth } from '@app/db/browser';
import { z } from 'zod';

const unavailable: AuthFailure = {
  ok: false,
  code: 'unreachable',
  message: 'Could not reach the sync service. Check your connection.',
};
const expired: AuthFailure = { ok: false, code: 'session-expired', message: 'Sign in again.' };
const signed = z.object({
  ok: z.literal(true),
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
    'not-provisioned',
    'rate-limited',
    'session-expired',
    'unreachable',
    'server-error',
  ]),
  message: z.string(),
});
type State = { active: string | null; pending: string[] };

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
      resolve(
        next ??
          z
            .object({ active: z.uuid().nullable(), pending: z.array(z.uuid()) })
            .safeParse(request.result).data ?? { active: null, pending: [] },
      );
    tx.onabort = () => reject(new Error('Could not persist session state.'));
    db.close();
  });
}

async function post(
  path: string,
  slot: string,
  input?: { email: string; code: string },
): Promise<unknown> {
  return fetch(`/api/auth/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    mode: 'same-origin',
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
export function browserAuthStore(persist = state, send = post, lock = exclusive): AuthSessionStore {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('mv-auth');
  const invalidated = new Set<string>();
  const previews = new Map<string, string | null>();
  if (channel)
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (typeof data === 'string') invalidated.add(data);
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
  if (typeof self !== 'undefined' && typeof self.addEventListener === 'function') {
    self.addEventListener('online', () => {
      void lock(drain).catch(() => false);
    });
    void lock(drain).catch(() => false);
  }
  async function exchange(
    slot: string,
    input?: { email: string; code: string },
  ): Promise<AuthFailure | { ok: true; value: SignedInAuth }> {
    if (!(await drain())) return unavailable;
    if (!input && (await persist()).active !== slot) return expired;
    const result = await send(input ? 'verify' : 'refresh', slot, input);
    const parsed = signed.safeParse(result);
    if (!parsed.success) return failure.safeParse(result).data ?? unavailable;
    if (parsed.data.value.session.slot !== slot) return expired;
    if (input) {
      previews.clear();
      previews.set(slot, (await persist()).active);
    }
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
    valid: (slot) => !invalidated.has(slot),
    read: async (_, slot) =>
      lock(async () => {
        const current = await persist();
        if (current.pending.length) await drain();
        return current.active === slot ? slot : null;
      }).catch(() => null),
    save: async (_, slot) =>
      lock(async () => {
        const current = await persist();
        if (current.active === slot) return true;
        if (
          previews.get(slot) !== current.active ||
          !previews.delete(slot) ||
          invalidated.has(slot)
        )
          return false;
        await persist({
          active: slot,
          pending: current.active
            ? [...new Set([...current.pending, current.active])]
            : current.pending,
        });
        if (current.active) channel?.postMessage(current.active);
        return true;
      }),
    clear: async (_, slot) =>
      lock(async () => {
        const current = await persist();
        await persist({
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
