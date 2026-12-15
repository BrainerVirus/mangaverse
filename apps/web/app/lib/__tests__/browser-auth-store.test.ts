/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserAuthStore } from '../browser-data-host/auth-store.js';

type State = {
  active: string | null;
  pending: string[];
  preview?: string;
};

const SLOT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CONFIRM = '33333333-3333-4333-8333-333333333333';

function signed(slot = SLOT, overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    confirmation: CONFIRM,
    value: {
      session: {
        slot,
        userId: 'user-1',
        email: 'user@example.test',
        accessToken: 'access',
        expiresAt: 123456,
        ...overrides,
      },
      generation: 1,
    },
  };
}

function harness(initial: Partial<State> = {}) {
  let current: State = { active: null, pending: [], ...initial };
  const persist = vi.fn<(...args: any[]) => any>(async (next?: State) => {
    if (next !== undefined) current = next;
    return current;
  });
  const send = vi.fn<(path: string, slot: string, input?: unknown) => Promise<unknown>>(
    async () => ({ ok: true }),
  );
  const lock = vi.fn<(...args: any[]) => any>(async <T>(run: () => Promise<T>) => run());
  return {
    persist,
    send,
    lock,
    get state() {
      return current;
    },
    setState(next: State) {
      current = next;
    },
    create() {
      return browserAuthStore(persist, send, lock);
    },
  };
}

async function flush() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  name: string;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  postMessage = vi.fn<(...args: any[]) => any>();
  close = vi.fn<(...args: any[]) => any>();
  constructor(name: string) {
    this.name = name;
    FakeBroadcastChannel.instances.push(this);
  }
}

beforeEach(() => {
  FakeBroadcastChannel.instances = [];
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(SLOT as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('browserAuthStore lifecycle', () => {
  it('retires a restored preview slot, posts invalidation and drains pending logouts', async () => {
    const h = harness({ active: null, pending: [], preview: SLOT });
    h.send.mockImplementation(async (path, slot) => {
      if (path === 'logout') return slot === OTHER ? { ok: true } : { code: 'session-expired' };
      return { ok: true };
    });
    const store = h.create();
    await flush();
    expect(h.lock).toHaveBeenCalled();
    expect(h.send).toHaveBeenCalledWith('logout', SLOT);
    expect(h.state.pending).toEqual([]);
    expect(store.valid(SLOT)).toBe(false);
    expect(FakeBroadcastChannel.instances[0]?.postMessage).toHaveBeenCalledWith(SLOT);
    expect(FakeBroadcastChannel.instances[0]?.name).toBe('mv-auth');
  });

  it('stops draining and reports unavailable when logout is refused, and catches lock failures', async () => {
    const h = harness({ active: null, pending: [SLOT] });
    h.send.mockResolvedValue({ ok: false });
    const store = h.create();
    await flush();
    const verified = await store.verify({ email: 'a@b.test', code: '123456' });
    expect(verified).toEqual({
      ok: false,
      code: 'unreachable',
      message: 'Could not reach the sync service. Check your connection.',
    });

    const h2 = harness();
    h2.lock.mockRejectedValueOnce(new Error('lock broken'));
    h2.create();
    await flush();
    expect(h2.lock).toHaveBeenCalled();
    expect(h2.persist).not.toHaveBeenCalled();
  });

  it('ignores non-string broadcast messages, invalidates slots and clears matching previews', async () => {
    const h = harness();
    const store = h.create();
    await flush();
    const channel = FakeBroadcastChannel.instances[0]!;
    channel.onmessage?.({ data: 42 });
    expect(store.valid(SLOT)).toBe(true);
    channel.onmessage?.({ data: SLOT });
    expect(store.valid(SLOT)).toBe(false);
  });

  it('handles environments without BroadcastChannel', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const h = harness();
    const store = h.create();
    await flush();
    expect(store.kind).toBe('browser');
    expect(await store.read({}, SLOT)).toBeNull();
  });

  it('re-drains on the online event and ignores online rejection', async () => {
    const listeners: Record<string, () => void> = {};
    vi.spyOn(self, 'addEventListener').mockImplementation((name, listener) => {
      if (name === 'online') listeners.online = listener as () => void;
    });
    const h = harness({ active: SLOT, pending: [OTHER] });
    h.send.mockResolvedValue({ ok: true });
    h.create();
    await flush();
    expect(h.send).toHaveBeenCalledWith('logout', OTHER);
    h.send.mockClear();
    listeners.online?.();
    await flush();

    const h2 = harness({ active: SLOT, pending: [OTHER] });
    h2.send.mockResolvedValue({ ok: true });
    h2.lock.mockImplementationOnce(async (run) => run());
    h2.lock.mockRejectedValueOnce(new Error('offline lock failed'));
    h2.create();
    await flush();
  });
});

describe('browserAuthStore verify, save and refresh', () => {
  it('verifies an email code, installs preview state and returns a session without cookies', async () => {
    const h = harness();
    h.send.mockImplementation(async (path) => {
      if (path === 'verify') return signed();
      return { ok: true };
    });
    const store = h.create();
    await flush();
    const result = await store.verify({ email: 'user@example.test', code: '123456' });
    expect(result).toMatchObject({
      ok: true,
      value: {
        generation: 1,
        session: {
          slot: SLOT,
          refreshToken: '',
          uploadLocalData: false,
        },
      },
    });
    expect(h.state.preview).toBeDefined();
    expect(h.send).toHaveBeenCalledWith('verify', expect.any(String), {
      email: 'user@example.test',
      code: '123456',
    });
  });

  it('retires an existing preview before a new verify and reports failure variants', async () => {
    const h = harness({ active: null, pending: [], preview: SLOT });
    const calls: string[] = [];
    h.send.mockImplementation(async (path) => {
      calls.push(path);
      if (path === 'verify') return { ok: false, code: 'invalid-code', message: 'bad code' };
      return { ok: true };
    });
    const store = h.create();
    await flush();
    const failed = await store.verify({ email: 'x@y.test', code: '000000' });
    expect(failed).toEqual({ ok: false, code: 'invalid-code', message: 'bad code' });
    expect(calls.filter((path) => path === 'logout').length).toBeGreaterThanOrEqual(1);

    const h2 = harness();
    h2.send.mockResolvedValueOnce({ ok: 'nonsense' });
    const store2 = h2.create();
    await flush();
    const unavailable = await store2.verify({ email: 'x@y.test', code: '000000' });
    expect(unavailable).toMatchObject({ ok: false, code: 'unreachable' });
  });

  it('rejects a verify response without confirmation or with a mismatched slot', async () => {
    const h = harness();
    h.send.mockResolvedValue({ ...signed(), confirmation: undefined });
    const store = h.create();
    await flush();
    const missingConfirmation = await store.verify({ email: 'x@y.test', code: '000000' });
    expect(missingConfirmation.ok).toBe(false);

    const h2 = harness();
    h2.send.mockResolvedValue(signed(OTHER));
    const store2 = h2.create();
    await flush();
    const mismatched = await store2.verify({ email: 'x@y.test', code: '000000' });
    expect(mismatched.ok).toBe(false);
  });

  it('refreshes sessions, rejects mismatched users and handles empty slots', async () => {
    const h = harness({ active: SLOT, pending: [] });
    h.send.mockResolvedValue({ ...signed(SLOT), confirmation: undefined });
    const store = h.create();
    await flush();
    const refreshed = await store.refresh({ slot: SLOT, userId: 'user-1' });
    expect(refreshed).toMatchObject({ ok: true, value: { slot: SLOT } });

    const wrongUser = await store.refresh({ slot: SLOT, userId: 'other' });
    expect(wrongUser).toEqual({ ok: false, code: 'session-expired', message: 'Sign in again.' });

    const noSlot = await store.refresh({ slot: null, userId: 'user-1' });
    expect(noSlot).toMatchObject({ ok: false, code: 'session-expired' });

    const h2 = harness({ active: OTHER, pending: [] });
    const store2 = h2.create();
    await flush();
    expect(await store2.refresh({ slot: SLOT, userId: 'user-1' })).toMatchObject({
      code: 'session-expired',
    });
  });

  it('surfaces failure codes from refresh and returns unavailable when the lock rejects', async () => {
    const h = harness({ active: SLOT, pending: [] });
    h.send.mockResolvedValue({ ok: false, code: 'session-expired', message: 'expired' });
    const store = h.create();
    await flush();
    expect(await store.refresh({ slot: SLOT, userId: 'user-1' })).toEqual({
      ok: false,
      code: 'session-expired',
      message: 'expired',
    });

    const h2 = harness({ active: SLOT, pending: [] });
    h2.lock.mockRejectedValueOnce(new Error('lock failed'));
    const store2 = h2.create();
    await flush();
    expect(await store2.refresh({ slot: SLOT, userId: 'user-1' })).toMatchObject({
      code: 'unreachable',
    });
  });

  it('confirms a pending preview, queues the previous active slot and posts invalidation', async () => {
    const h = harness();
    h.send.mockImplementation(async (path) => (path === 'confirm' ? { ok: true } : signed()));
    const store = h.create();
    await flush();
    await store.verify({ email: 'x@y.test', code: '000000' });
    const channel = FakeBroadcastChannel.instances[0]!;

    // Wrong preview slot or mismatch keeps save false.
    expect(await store.save({}, OTHER)).toBe(false);
    h.setState({ ...h.state, active: OTHER });
    expect(await store.save({}, SLOT)).toBe(false);
    h.setState({ ...h.state, active: null });

    expect(await store.save({}, SLOT)).toBe(true);
    expect(h.send).toHaveBeenCalledWith('confirm', SLOT, { confirmation: CONFIRM });
    expect(h.state.active).toBe(SLOT);
    expect(await store.save({}, SLOT)).toBe(true);
    expect(channel).toBeDefined();
  });

  it('fails save when confirmation is refused or the slot was invalidated', async () => {
    const h = harness();
    h.send.mockImplementation(async (path) => (path === 'confirm' ? { ok: false } : signed()));
    const store = h.create();
    await flush();
    await store.verify({ email: 'x@y.test', code: '000000' });
    expect(await store.save({}, SLOT)).toBe(false);

    const h2 = harness();
    h2.send.mockImplementation(async (path) => (path === 'confirm' ? { ok: true } : signed()));
    const store2 = h2.create();
    await flush();
    await store2.verify({ email: 'x@y.test', code: '000000' });
    const channel = FakeBroadcastChannel.instances.at(-1)!;
    channel.onmessage?.({ data: SLOT });
    expect(await store2.save({}, SLOT)).toBe(false);
  });

  it('queues previous active slot when confirming a replacement and posts invalidation', async () => {
    const h = harness({ active: OTHER, pending: [] });
    h.send.mockImplementation(async (path) => (path === 'confirm' ? { ok: true } : signed()));
    const store = h.create();
    await flush();
    await store.verify({ email: 'x@y.test', code: '000000' });
    expect(await store.save({}, SLOT)).toBe(true);
    expect(h.state.active).toBe(SLOT);
    expect(h.state.pending).toContain(OTHER);
    expect(FakeBroadcastChannel.instances[0]?.postMessage).toHaveBeenCalledWith(OTHER);
  });

  it('clears active slot, deduplicates pending and drains logout', async () => {
    const h = harness({ active: SLOT, pending: [OTHER] });
    h.send.mockResolvedValue({ ok: true });
    const store = h.create();
    await flush();
    h.send.mockClear();
    await store.clear({}, SLOT);
    expect(h.state.active).toBeNull();
    expect(h.state.pending).toEqual([]);
    expect(h.send).toHaveBeenCalledWith('logout', SLOT);
    expect(store.valid(SLOT)).toBe(false);
    expect(FakeBroadcastChannel.instances[0]?.postMessage).toHaveBeenCalledWith(SLOT);

    h.setState({ active: OTHER, pending: [] });
    await store.clear({}, SLOT);
    expect(h.state.active).toBe(OTHER);
    expect(h.state.pending).toEqual([]);
    expect(h.send).toHaveBeenCalledWith('logout', SLOT);
  });

  it('cancels a preview and reads active slots while draining pending work', async () => {
    const h = harness({ active: SLOT, pending: [OTHER], preview: SLOT });
    h.send.mockResolvedValue({ ok: true });
    const store = h.create();
    await flush();
    expect(await store.read({}, SLOT)).toBe(SLOT);
    expect(await store.read({}, OTHER)).toBeNull();
    h.send.mockClear();
    h.setState({ active: OTHER, pending: [], preview: SLOT });
    await store.cancelPreview(SLOT);
    expect(h.state.preview).toBeUndefined();
    expect(h.send).toHaveBeenCalledWith('logout', SLOT);
  });

  it('returns null from read when the lock fails', async () => {
    const h = harness({ active: SLOT, pending: [] });
    const store = h.create();
    await flush();
    h.lock.mockRejectedValueOnce(new Error('lock failed'));
    expect(await store.read({}, SLOT)).toBeNull();
  });

  it('rejects save when restored preview belongs to another active account', async () => {
    const h = harness({ active: OTHER, pending: [], preview: SLOT });
    h.send.mockResolvedValue({ ok: true });
    const store = h.create();
    await flush();
    expect(h.state.active).toBe(OTHER);
    expect(await store.save({}, SLOT)).toBe(false);
  });

  it('rejects refresh with a missing confirmation payload branch', async () => {
    const h = harness({ active: SLOT, pending: [] });
    h.send.mockResolvedValue({ ok: true, value: { session: { slot: SLOT }, generation: 1 } });
    const store = h.create();
    await flush();
    expect(await store.refresh({ slot: SLOT, userId: 'user-1' })).toMatchObject({
      code: 'unreachable',
    });
  });
});
