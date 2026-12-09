import { describe, expect, it } from 'vitest';
import {
  BrowserDataHostError,
  createBrowserDataHost,
  type BrowserDataHostBackend,
  type BrowserLockManager,
} from '../browser-data-host/index.js';

function fakeBackend(): BrowserDataHostBackend {
  return {
    request: async () => ({
      id: 0,
      result: { ok: true, value: null },
      flushed: false,
    }),
    dispose: () => {},
  };
}

/** An exclusive lock manager with a test hook that simulates the owner tab closing. */
class FakeLockManager implements BrowserLockManager {
  private held = false;
  private waiters: Array<() => void> = [];
  private forceRelease: (() => void) | null = null;

  request<T>(
    name: string,
    options: {
      readonly mode: 'exclusive' | 'shared';
      readonly ifAvailable?: boolean;
      readonly signal?: AbortSignal;
    },
    callback: (lock: { readonly name: string } | null) => T | Promise<T>,
  ): Promise<T> {
    if (options.ifAvailable === true) {
      if (this.held) return Promise.resolve(callback(null));
      return this.acquire(name, callback);
    }
    if (!this.held) return this.acquire(name, callback);
    return new Promise<T>((resolve, reject) => {
      this.waiters.push(() => {
        this.acquire(name, callback).then(resolve, reject);
      });
    });
  }

  private acquire<T>(
    name: string,
    callback: (lock: { readonly name: string } | null) => T | Promise<T>,
  ): Promise<T> {
    this.held = true;
    const hold = Promise.resolve(callback({ name }));
    const released = new Promise<void>((resolve) => {
      this.forceRelease = resolve;
    });
    return (Promise.race([hold, released]) as Promise<T>).finally(() => {
      this.forceRelease = null;
      this.release();
    });
  }

  private release(): void {
    this.held = false;
    const next = this.waiters.shift();
    next?.();
  }

  get isHeld(): boolean {
    return this.held;
  }

  /** Simulates the owning tab closing so the next waiter takes the lock. */
  releaseOwner(): void {
    this.forceRelease?.();
  }
}

describe('browser data host election', () => {
  it('Given an owner start failure, When it happens, Then the lock is released and a second tab can own', async () => {
    const locks = new FakeLockManager();
    let starts = 0;
    const startOwner = async (): Promise<BrowserDataHostBackend> => {
      starts += 1;
      if (starts === 1) throw new Error('OPFS open failed');
      return fakeBackend();
    };
    const options = {
      probe: async () => true,
      locks: () => locks,
      startOwner,
      createRelay: () => fakeBackend(),
    };

    const first = createBrowserDataHost(options);
    await expect(first).rejects.toBeInstanceOf(BrowserDataHostError);
    await expect(first).rejects.toMatchObject({ retryable: true });
    expect(locks.isHeld).toBe(false);

    // The released lock is available, so the next tab becomes the owner instead of
    // falling back to the stale IndexedDB snapshot or waiting on a dead owner.
    const second = await createBrowserDataHost(options);
    expect(second?.isOwner()).toBe(true);
    second?.dispose();
  });

  it('Given no usable OPFS, When two tabs mount, Then both take the fallback without taking the lock', async () => {
    const locks = new FakeLockManager();
    let lockRequests = 0;
    let starts = 0;
    const options = {
      probe: async () => false,
      locks: () => {
        lockRequests += 1;
        return locks;
      },
      startOwner: async () => {
        starts += 1;
        return fakeBackend();
      },
      createRelay: () => fakeBackend(),
    };

    expect(await createBrowserDataHost(options)).toBeNull();
    expect(await createBrowserDataHost(options)).toBeNull();
    // The probe runs before the lock, so every tab makes the same decision.
    expect(lockRequests).toBe(0);
    expect(starts).toBe(0);
  });

  it('Given a relay tab whose takeover fails, When the owner closes, Then it fails fast instead of timing out', async () => {
    const locks = new FakeLockManager();
    let starts = 0;
    const startOwner = async (): Promise<BrowserDataHostBackend> => {
      starts += 1;
      if (starts === 1) return fakeBackend(); // the first tab owns it
      throw new Error('takeover failed'); // the relay cannot open OPFS
    };
    const options = {
      probe: async () => true,
      locks: () => locks,
      startOwner,
      createRelay: () => fakeBackend(),
    };

    const tabA = await createBrowserDataHost(options);
    expect(tabA?.isOwner()).toBe(true);
    const tabB = await createBrowserDataHost(options);
    expect(tabB?.isOwner()).toBe(false);

    locks.releaseOwner();
    // The takeover failure must settle the relay, not leave a 30 s request timeout.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect(tabB!.flush()).rejects.toThrow(/could not be opened/);
    expect(tabB?.isOwner()).toBe(false);
  });
});
