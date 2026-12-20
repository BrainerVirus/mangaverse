import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProviderSessionStore } from './provider-session-store.js';
import type { ElectronSafeStorageLike } from './secure-storage.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-session-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function fakeStorage(available = true): ElectronSafeStorageLike & {
  getSelectedStorageBackend: () => string;
} {
  return {
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (value: string) =>
      Buffer.from(value, 'utf8').toString('base64') as never,
    decryptStringAsync: async (encrypted: Buffer) => ({
      result: Buffer.from(encrypted.toString('utf8'), 'base64').toString('utf8'),
    }),
    getSelectedStorageBackend: () => 'gnome_libsecret',
  };
}

describe('provider session store', () => {
  it('isolates cookies and token slots per installation partition and matches the request origin and path', async () => {
    const directory = tempDirectory();
    const store = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => 1_000,
    });
    const api = new URL('https://api.example.com/v1/search');
    await store.storeSetCookie(
      'partition-a',
      api,
      'sid=alpha; Path=/; Secure; HttpOnly; Max-Age=3600',
    );
    await store.storeSetCookie('partition-b', api, 'sid=beta; Path=/; Secure; Max-Age=3600');
    await store.setToken('partition-a', 'api-token', 'token-a');
    await store.setToken('partition-b', 'api-token', 'token-b');

    await expect(store.cookiesFor('partition-a', api)).resolves.toBe('sid=alpha');
    await expect(store.cookiesFor('partition-b', api)).resolves.toBe('sid=beta');
    await expect(
      store.cookiesFor('partition-a', new URL('https://api.example.com/v2')),
    ).resolves.toBe('sid=alpha');
    await expect(store.cookiesFor('partition-c', api)).resolves.toBeUndefined();
    await expect(
      store.cookiesFor('partition-a', new URL('http://api.example.com/v1')),
    ).resolves.toBeUndefined();
    await expect(store.getToken('partition-a', 'api-token')).resolves.toBe('token-a');
    await expect(store.getToken('partition-b', 'api-token')).resolves.toBe('token-b');
    await expect(store.getToken('partition-c', 'api-token')).resolves.toBeUndefined();
  });

  it('persists encrypted state across restart and rotates clears by partition', async () => {
    const directory = tempDirectory();
    const first = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => 2_000,
    });
    const url = new URL('https://api.example.com/v1/search');
    await first.storeSetCookie('partition-a', url, 'sid=alpha; Path=/; Secure; Max-Age=3600');
    await first.setToken('partition-a', 'api-token', 'token-a');

    const files = readdirSync(directory);
    expect(files).toHaveLength(1);
    const sealed = readFileSync(join(directory, files[0]!));
    expect(sealed.toString('utf8')).not.toContain('sid=alpha');
    expect(sealed.toString('utf8')).not.toContain('token-a');

    const restarted = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => 2_000,
    });
    await expect(restarted.cookiesFor('partition-a', url)).resolves.toBe('sid=alpha');
    await expect(restarted.getToken('partition-a', 'api-token')).resolves.toBe('token-a');

    await restarted.clearPartition('partition-a');
    await expect(restarted.cookiesFor('partition-a', url)).resolves.toBeUndefined();
    await expect(restarted.getToken('partition-a', 'api-token')).resolves.toBeUndefined();
    expect(readdirSync(directory)).toEqual([]);
  });

  it('falls back to memory only when safeStorage is unavailable and never writes plaintext', async () => {
    const directory = tempDirectory();
    const store = createProviderSessionStore({
      directory,
      storage: fakeStorage(false),
      platform: 'darwin',
      now: () => 3_000,
    });
    const url = new URL('https://api.example.com/v1');
    await store.storeSetCookie('partition-a', url, 'sid=alpha; Path=/; Secure; Max-Age=3600');
    await store.setToken('partition-a', 'api-token', 'token-a');
    expect(readdirSync(directory)).toEqual([]);
    await expect(store.cookiesFor('partition-a', url)).resolves.toBe('sid=alpha');

    const restarted = createProviderSessionStore({
      directory,
      storage: fakeStorage(false),
      platform: 'darwin',
    });
    await expect(restarted.cookiesFor('partition-a', url)).resolves.toBeUndefined();
    await expect(restarted.getToken('partition-a', 'api-token')).resolves.toBeUndefined();
  });

  it('honours expiry, removal, secure flags and exact host-only domains', async () => {
    let now = 5_000;
    const directory = tempDirectory();
    const store = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => now,
    });
    const url = new URL('https://api.example.com/v1');
    await store.storeSetCookie('p', url, 'a=1; Path=/v1; Max-Age=10');
    await store.storeSetCookie('p', url, 'b=2; Path=/; Max-Age=0');
    // Cross-host Domain and non-secure cookie over http are refused.
    await store.storeSetCookie('p', url, 'c=3; Domain=example.com; Path=/; Secure');
    await store.storeSetCookie('p', new URL('http://api.example.com/v1'), 'd=4; Path=/; Secure');
    await expect(store.cookiesFor('p', url)).resolves.toBe('a=1');
    await expect(
      store.cookiesFor('p', new URL('https://api.example.com/v2')),
    ).resolves.toBeUndefined();
    now = 16_000;
    await expect(store.cookiesFor('p', url)).resolves.toBeUndefined();
  });
});

describe('provider session cookie attribute precedence', () => {
  it('applies Max-Age over Expires regardless of attribute order', async () => {
    let now = 1_700_000_000_000;
    const directory = tempDirectory();
    const store = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => now,
    });
    const url = new URL('https://api.example.com/v1');
    const past = 'Thu, 01 Jan 1970 00:00:00 GMT';
    const future = 'Thu, 01 Jan 2099 00:00:00 GMT';

    await store.storeSetCookie('past-then-max', url, `a=1; Expires=${past}; Max-Age=3600`);
    await store.storeSetCookie('max-then-past', url, `b=2; Max-Age=3600; Expires=${past}`);
    await store.storeSetCookie('future-then-zero', url, `c=3; Expires=${future}; Max-Age=0`);
    await store.storeSetCookie('zero-then-future', url, `d=4; Max-Age=0; Expires=${future}`);
    await store.storeSetCookie('negative-max', url, `e=5; Max-Age=-1; Expires=${future}`);
    await store.storeSetCookie(
      'invalid-max-future-expires',
      url,
      `f=6; Max-Age=abc; Expires=${future}`,
    );
    await store.storeSetCookie(
      'invalid-max-past-expires',
      url,
      `g=7; Max-Age=abc; Expires=${past}`,
    );
    await store.storeSetCookie(
      'future-expires-positive-max',
      url,
      `h=8; Expires=${future}; Max-Age=10`,
    );

    await expect(store.cookiesFor('past-then-max', url)).resolves.toBe('a=1');
    await expect(store.cookiesFor('max-then-past', url)).resolves.toBe('b=2');
    await expect(store.cookiesFor('future-then-zero', url)).resolves.toBeUndefined();
    await expect(store.cookiesFor('zero-then-future', url)).resolves.toBeUndefined();
    await expect(store.cookiesFor('negative-max', url)).resolves.toBeUndefined();
    await expect(store.cookiesFor('invalid-max-future-expires', url)).resolves.toBe('f=6');
    await expect(store.cookiesFor('invalid-max-past-expires', url)).resolves.toBeUndefined();

    now += 9_999;
    await expect(store.cookiesFor('past-then-max', url)).resolves.toBe('a=1');
    await expect(store.cookiesFor('future-expires-positive-max', url)).resolves.toBe('h=8');
    now += 2;
    await expect(store.cookiesFor('future-expires-positive-max', url)).resolves.toBeUndefined();
    await expect(store.cookiesFor('past-then-max', url)).resolves.toBe('a=1');
    now += 3_600_000;
    await expect(store.cookiesFor('past-then-max', url)).resolves.toBeUndefined();
  });
});

describe('provider session clearance jar', () => {
  it('stores browser-observed parent-domain clearance cookies only for allowed domains and applies them to subdomains', async () => {
    let now = 10_000;
    const directory = tempDirectory();
    const store = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => now,
    });
    const allowed = [
      'api.mangadex.org',
      'uploads.mangadex.org',
      '*.mangadex.network',
      'mangadex.org',
    ];
    await store.storeClearanceCookies(
      'partition-a',
      [
        {
          name: 'clearance',
          value: 'ok',
          domain: '.MangaDex.org',
          hostOnly: false,
          path: '/',
          secure: true,
          expiresAt: now + 60_000,
        },
        {
          name: 'netparent',
          value: 'yes',
          domain: 'mangadex.network',
          hostOnly: false,
          path: '/',
          secure: true,
        },
        {
          name: 'stolen',
          value: 'no',
          domain: 'evil.example',
          hostOnly: false,
          path: '/',
          secure: true,
        },
        {
          name: 'badpath',
          value: 'no',
          domain: 'api.mangadex.org',
          hostOnly: true,
          path: 'not-a-path',
          secure: true,
        },
        {
          name: 'expired',
          value: 'gone',
          domain: 'api.mangadex.org',
          hostOnly: true,
          path: '/',
          secure: true,
          expiresAt: now - 1,
        },
      ],
      allowed,
    );

    await expect(
      store.cookiesFor('partition-a', new URL('https://api.mangadex.org/manga')),
    ).resolves.toBe('clearance=ok');
    await expect(
      store.cookiesFor('partition-a', new URL('https://uploads.mangadex.org/x')),
    ).resolves.toBe('clearance=ok');
    await expect(store.cookiesFor('partition-a', new URL('https://mangadex.org/'))).resolves.toBe(
      'clearance=ok',
    );
    await expect(
      store.cookiesFor('partition-a', new URL('https://cmdx.mangadex.network/data/1.jpg')),
    ).resolves.toBe('netparent=yes');
    await expect(
      store.cookiesFor('partition-a', new URL('https://evilmangadex.org/')),
    ).resolves.toBeUndefined();
    await expect(
      store.cookiesFor('partition-a', new URL('https://api.mangadex.org/manga')),
    ).resolves.not.toContain('stolen');
    await expect(
      store.cookiesFor('partition-b', new URL('https://api.mangadex.org/manga')),
    ).resolves.toBeUndefined();

    now += 60_001;
    await expect(
      store.cookiesFor('partition-a', new URL('https://api.mangadex.org/manga')),
    ).resolves.toBeUndefined();
  });

  it('does not let an HTTP response Domain cookie widen beyond its exact host', async () => {
    const store = createProviderSessionStore({
      directory: tempDirectory(),
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => 1_000,
    });
    await store.storeSetCookie(
      'p',
      new URL('https://api.example.com/start'),
      'local=1; Domain=api.example.com; Path=/; Secure; Max-Age=3600',
    );
    await store.storeSetCookie(
      'p',
      new URL('https://api.example.com/start'),
      'parent=1; Domain=.example.com; Path=/; Secure; Max-Age=3600',
    );
    await expect(store.cookiesFor('p', new URL('https://api.example.com/x'))).resolves.toBe(
      'local=1',
    );
    await expect(
      store.cookiesFor('p', new URL('https://sub.api.example.com/x')),
    ).resolves.toBeUndefined();
    await expect(
      store.cookiesFor('p', new URL('https://www.example.com/x')),
    ).resolves.toBeUndefined();
    await expect(
      store.cookiesFor('p', new URL('https://other.example.com/x')),
    ).resolves.toBeUndefined();
  });

  it('persists clearance cookies and user agent sealed, validates on load and clears on partition rotation', async () => {
    const directory = tempDirectory();
    const first = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => 2_000,
    });
    await first.storeClearanceCookies(
      'partition-a',
      [
        {
          name: 'clearance',
          value: 'secret-clearance',
          domain: 'mangadex.org',
          hostOnly: false,
          path: '/',
          secure: true,
          expiresAt: 2_000 + 3_600_000,
        },
      ],
      ['mangadex.org', 'api.mangadex.org'],
    );
    await first.setClearanceUserAgent('partition-a', 'Mozilla/5.0 CapturedBrowser');

    const files = readdirSync(directory);
    expect(files).toHaveLength(1);
    expect(readFileSync(join(directory, files[0]!)).toString('utf8')).not.toContain(
      'secret-clearance',
    );
    expect(readFileSync(join(directory, files[0]!)).toString('utf8')).not.toContain(
      'CapturedBrowser',
    );

    const restarted = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => 2_000,
    });
    await expect(
      restarted.cookiesFor('partition-a', new URL('https://api.mangadex.org/manga')),
    ).resolves.toBe('clearance=secret-clearance');
    await expect(restarted.clearanceUserAgent('partition-a')).resolves.toBe(
      'Mozilla/5.0 CapturedBrowser',
    );

    await restarted.clearPartition('partition-a');
    await expect(
      restarted.cookiesFor('partition-a', new URL('https://api.mangadex.org/manga')),
    ).resolves.toBeUndefined();
    await expect(restarted.clearanceUserAgent('partition-a')).resolves.toBeUndefined();
    expect(readdirSync(directory)).toEqual([]);
  });

  it('ignores tampered loaded clearance records with invalid domains or oversized user agents', async () => {
    const directory = tempDirectory();
    const key = createHash('sha256')
      .update(JSON.stringify(['mangaverse-provider-session', 'p', directory]))
      .digest('hex');
    const tampered = `${key}:${JSON.stringify({
      partition: 'p',
      cookies: [
        {
          name: 'bad',
          value: 'x',
          domain: '.evil.example',
          hostOnly: false,
          path: '/',
          secure: true,
          clearance: true,
        },
        {
          name: 'bad',
          value: 'x',
          domain: 'evil.example',
          hostOnly: false,
          path: 'no',
          secure: true,
          clearance: true,
        },
      ],
      tokens: {},
      userAgent: 'x'.repeat(600),
    })}`;
    const writer = createProviderSessionStore({
      directory,
      storage: fakeStorage(),
      platform: 'darwin',
    });
    await writer.setClearanceUserAgent('p', 'ok');
    const reader = createProviderSessionStore({
      directory,
      storage: {
        ...fakeStorage(),
        decryptStringAsync: async () => ({ result: tampered }),
      },
      platform: 'darwin',
    });
    await expect(reader.cookiesFor('p', new URL('https://evil.example/'))).resolves.toBeUndefined();
    await expect(reader.clearanceUserAgent('p')).resolves.toBeUndefined();
  });
});
