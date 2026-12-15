/**
 * Security hunt probes (#501): each case is one EL-* row in docs/security-audit.md.
 * They pin the hardened behaviour observed on 2026-12-09.
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PLATFORM_IPC, platformIpcRequestSchema } from '@app/platform';
import type { WebFrameMain } from 'electron';
import { APP_ORIGIN, resolveAppRequest } from './app-protocol.js';
import {
  buildContentSecurityPolicy,
  PAGE_CONTENT_SECURITY_POLICY,
} from './content-security-policy.js';
import { createTrustedFrameCheck } from './data-host.js';
import { createPageProtocolHandler, createPageStore } from './page-store.js';
import { createInstallProtocolStore, ingestArgvForInstallUrls } from './protocol-handoff.js';
import { decideNavigation } from './window-security.js';
import { isSafeExternalUrl } from '@app/platform';

let base: string;
let root: string;

beforeAll(async () => {
  base = realpathSync(await mkdtemp(join(tmpdir(), 'sec-hunt-')));
  root = join(base, 'renderer');
  await mkdir(join(root, 'assets'), { recursive: true });
  await writeFile(join(root, 'index.html'), '<!doctype html>');
  await writeFile(join(root, 'assets', 'a.js'), 'export {};');
  await writeFile(join(base, 'secret.txt'), 'outside');
  await symlink(base, join(root, 'escape'));
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('EL-APP app:// path traversal', () => {
  const refused: readonly (readonly [string, string, number])[] = [
    ['EL-APP-01', 'app://app/..%2f..%2fsecret.txt', 403],
    // The URL parser folds %2e%2e segments before the handler sees them: the request becomes
    // app://app/secret.txt inside the root, which does not exist there.
    ['EL-APP-02', 'app://app/%2e%2e/secret.txt', 404],
    ['EL-APP-03', 'app://app/assets/%2e%2e/%2e%2e/secret.txt', 404],
    ['EL-APP-04', 'app://app/assets%5c..%5c..%5csecret.txt', 403],
    ['EL-APP-05', 'app://app/assets/a.js%00.png', 403],
    ['EL-APP-06', 'app://evil/index.html', 403],
    ['EL-APP-07', 'app://app/%c0%ae%c0%ae/secret.txt', 400],
    ['EL-APP-08', 'app://app/escape/secret.txt', 403],
    ['EL-APP-09', 'page://store/index.html', 403],
    ['EL-APP-10', 'file:///etc/passwd', 403],
    ['EL-APP-11', 'app://app/assets/missing.js', 404],
  ];
  for (const [id, url, status] of refused) {
    it(`${id} ${url} -> ${status}`, async () => {
      expect(await resolveAppRequest(root, url)).toEqual({ kind: 'refused', status });
    });
  }

  it('EL-APP-12 double-encoded dots are a client route (index), never a file outside', async () => {
    const result = await resolveAppRequest(root, 'app://app/%252e%252e/secret.txt');
    expect(result).toMatchObject({ kind: 'refused' });
  });

  it('EL-APP-13 a write method is refused', async () => {
    expect(await resolveAppRequest(root, 'app://app/', 'POST')).toEqual({
      kind: 'refused',
      status: 405,
    });
  });

  it('EL-APP-14 fullwidth dots and an absolute-looking path stay inside the root', async () => {
    const inside = realpathSync.native(root);
    const urls = [
      'app://app/．．/secret.txt',
      'app://app//etc/passwd',
      'app://app/C:/Windows/win.ini',
    ];
    const results = await Promise.all(urls.map((url) => resolveAppRequest(root, url)));
    expect(results.every((r) => r.kind === 'refused' || r.path.startsWith(inside))).toBe(true);
  });
});

describe('EL-PAGE page:// store', () => {
  const id = 'a'.repeat(64);
  const cases: readonly (readonly [string, string, number])[] = [
    ['EL-PAGE-01', `page://store/${'A'.repeat(64)}`, 403],
    ['EL-PAGE-02', 'page://store/../secret', 403],
    ['EL-PAGE-03', `page://store/${id}?x=1`, 400],
    ['EL-PAGE-04', `page://store/${id}#frag`, 400],
    ['EL-PAGE-05', `page://other/${id}`, 403],
    ['EL-PAGE-06', `page://store/${id}/extra`, 403],
    ['EL-PAGE-07', `page://store/${id}`, 404],
  ];
  for (const [caseId, url, status] of cases) {
    it(`${caseId} ${url} -> ${status}`, async () => {
      const store = createPageStore(join(base, 'pages'));
      expect(await store.resolve(url)).toEqual({ kind: 'refused', status });
    });
  }

  it('EL-PAGE-08 a request with no or a foreign initiator is refused before the store', async () => {
    const store = createPageStore(join(base, 'pages'));
    const handler = createPageProtocolHandler({
      store,
      allowedOrigins: [APP_ORIGIN],
      contentSecurityPolicy: PAGE_CONTENT_SECURITY_POLICY,
    });
    for (const initiator of [undefined, 'https://evil.example', 'app://app.evil']) {
      const request = new Request(`page://store/${id}`) as Request & { initiatorOrigin?: string };
      if (initiator !== undefined)
        Object.defineProperty(request, 'initiatorOrigin', { value: initiator });
      const response = await handler(request);
      expect(response.status).toBe(403);
      expect(response.headers.get('content-security-policy')).toContain('sandbox');
    }
  });
});

describe('EL-NAV navigation and window-open policy', () => {
  const options = { appOrigins: [APP_ORIGIN], isSafeExternalUrl };
  const cases: readonly (readonly [string, string, string])[] = [
    ['EL-NAV-01', 'app://app/library', 'allow'],
    ['EL-NAV-02', 'app://app.evil/', 'deny'],
    ['EL-NAV-03', 'app://appx/', 'deny'],
    ['EL-NAV-04', 'file:///etc/passwd', 'deny'],
    ['EL-NAV-05', 'javascript:alert(1)', 'deny'],
    ['EL-NAV-06', 'data:text/html,<script>1</script>', 'deny'],
    ['EL-NAV-07', 'https://example.com/', 'external'],
    ['EL-NAV-08', 'http://example.com/', 'external'],
    ['EL-NAV-09', 'devtools://devtools/bundled/x.html', 'deny'],
    ['EL-NAV-10', 'chrome://settings', 'deny'],
    ['EL-NAV-11', 'mangaverse://install-extension?url=https://x', 'deny'],
    ['EL-NAV-12', 'smb://attacker/share/app.exe', 'deny'],
    ['EL-NAV-13', 'ms-msdt:/id PCWDiagnostic', 'deny'],
    ['EL-NAV-14', 'page://store/abc', 'deny'],
    ['EL-NAV-15', 'blob:app://app/uuid', 'deny'],
  ];
  for (const [id, url, expected] of cases) {
    it(`${id} ${url} -> ${expected}`, () => {
      expect(decideNavigation(url, options)).toBe(expected);
    });
  }
});

describe('EL-CSP production renderer policy', () => {
  const csp = buildContentSecurityPolicy(false);
  const directives = new Map(
    csp.split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name ?? '', values.join(' ')] as const;
    }),
  );
  const cases: readonly (readonly [string, string, (value: string | undefined) => boolean])[] = [
    [
      'EL-CSP-01 script-src has no unsafe-inline/unsafe-eval',
      'script-src',
      (v) => v !== undefined && !/'unsafe-inline'|'unsafe-eval'/.test(v),
    ],
    ['EL-CSP-02 object-src none', 'object-src', (v) => v === "'none'"],
    ['EL-CSP-03 frame-ancestors none', 'frame-ancestors', (v) => v === "'none'"],
    ['EL-CSP-04 base-uri self', 'base-uri', (v) => v === "'self'"],
    ['EL-CSP-05 connect-src self only', 'connect-src', (v) => v === "'self'"],
    [
      'EL-CSP-06 img-src has no remote https',
      'img-src',
      (v) => v !== undefined && !v.includes('https:'),
    ],
    ['EL-CSP-07 default-src self', 'default-src', (v) => v === "'self'"],
    ['EL-CSP-08 worker-src self only (no blob loophole)', 'worker-src', (v) => v === "'self'"],
  ];
  for (const [label, name, check] of cases) {
    it(`${label}`, () => {
      expect(check(directives.get(name))).toBe(true);
    });
  }

  it('EL-CSP-09 page:// responses are sandboxed with default-src none', () => {
    expect(PAGE_CONTENT_SECURITY_POLICY).toContain("default-src 'none'");
    expect(PAGE_CONTENT_SECURITY_POLICY).toContain('sandbox');
  });

  it('EL-CSP-10 style-src keeps unsafe-inline (accepted: inline styles, no script)', () => {
    expect(directives.get('style-src')).toContain("'unsafe-inline'");
  });
});

describe('EL-FRAME trusted sender frame', () => {
  const owned = { processId: 1, routingId: 1 };
  const check = createTrustedFrameCheck({
    ownedMainFrames: () => [owned],
    allowedOrigins: [APP_ORIGIN],
  });
  const frame = (
    patch: Partial<{ url: string; parent: unknown; processId: number; routingId: number }>,
  ) =>
    ({
      url: 'app://app/',
      parent: null,
      processId: 1,
      routingId: 1,
      ...patch,
    }) as unknown as WebFrameMain;
  const cases: readonly (readonly [string, WebFrameMain | null, boolean])[] = [
    ['EL-FRAME-01 owned app main frame', frame({}), true],
    ['EL-FRAME-02 null frame', null, false],
    ['EL-FRAME-03 subframe', frame({ parent: {} }), false],
    [
      'EL-FRAME-04 foreign origin in an owned window',
      frame({ url: 'https://evil.example/' }),
      false,
    ],
    ['EL-FRAME-05 origin prefix confusion', frame({ url: 'app://app.evil/' }), false],
    ['EL-FRAME-06 a window main did not create', frame({ routingId: 2 }), false],
  ];
  for (const [label, value, expected] of cases) {
    it(`${label}`, () => {
      expect(check(value)).toBe(expected);
    });
  }
});

describe('EL-IPC renderer payload schema', () => {
  const parse = (channel: string, args: unknown[]) =>
    platformIpcRequestSchema.safeParse({ channel, args }).success;
  const cases: readonly (readonly [string, string, unknown[], boolean])[] = [
    [
      'EL-IPC-01 openExternal file:',
      PLATFORM_IPC.EXTERNAL_LINK_OPEN,
      ['file:///Applications/Calculator.app'],
      false,
    ],
    ['EL-IPC-02 openExternal smb:', PLATFORM_IPC.EXTERNAL_LINK_OPEN, ['smb://host/share'], false],
    [
      'EL-IPC-03 openExternal https',
      PLATFORM_IPC.EXTERNAL_LINK_OPEN,
      ['https://example.com'],
      true,
    ],
    [
      'EL-IPC-04 save defaultPath traversal',
      PLATFORM_IPC.FILE_SAVE_TEXT,
      [{ defaultPath: '../../.zshrc', content: 'x' }],
      false,
    ],
    [
      'EL-IPC-05 save defaultPath absolute',
      PLATFORM_IPC.FILE_SAVE_TEXT,
      [{ defaultPath: '/etc/x', content: 'x' }],
      false,
    ],
    [
      'EL-IPC-06 save extra key',
      PLATFORM_IPC.FILE_SAVE_TEXT,
      [{ content: 'x', path: '/etc/x' }],
      false,
    ],
    ['EL-IPC-07 secure key with slash', PLATFORM_IPC.SECURE_STORAGE_GET, ['../x'], false],
    ['EL-IPC-08 secure key too long', PLATFORM_IPC.SECURE_STORAGE_GET, ['a'.repeat(121)], false],
    ['EL-IPC-09 extra argument', PLATFORM_IPC.CAPABILITIES_GET, [1], false],
    [
      'EL-IPC-10 fetch bytes to loopback',
      PLATFORM_IPC.NETWORK_FETCH_BYTES,
      ['http://127.0.0.1:9229/json'],
      false,
    ],
    [
      'EL-IPC-11 fetch bytes to metadata',
      PLATFORM_IPC.NETWORK_FETCH_BYTES,
      ['http://169.254.169.254/'],
      false,
    ],
    [
      'EL-IPC-12 fetch bytes file:',
      PLATFORM_IPC.NETWORK_FETCH_BYTES,
      ['file:///etc/passwd'],
      false,
    ],
    ['EL-IPC-13 clipboard write non-string', PLATFORM_IPC.CLIPBOARD_WRITE_TEXT, [{}], false],
    [
      'EL-IPC-14 open dialog suggestedName with NUL',
      PLATFORM_IPC.FILE_OPEN_TEXT,
      [{ suggestedName: 'a\0b' }],
      false,
    ],
    ['EL-IPC-15 unknown channel', 'platform:shell:exec', ['ls'], false],
  ];
  for (const [label, channel, args, expected] of cases) {
    it(`${label}`, () => {
      expect(parse(channel, args)).toBe(expected);
    });
  }
});

describe('EL-DEEP mangaverse:// deep links', () => {
  const cases: readonly (readonly [string, string, string | null])[] = [
    [
      'EL-DEEP-01 valid https',
      'mangaverse://install-extension?url=https%3A%2F%2Fex.com%2Fm.json',
      'https://ex.com/m.json',
    ],
    [
      'EL-DEEP-02 javascript: payload',
      'mangaverse://install-extension?url=javascript%3Aalert(1)',
      null,
    ],
    [
      'EL-DEEP-03 file: payload',
      'mangaverse://install-extension?url=file%3A%2F%2F%2Fetc%2Fpasswd',
      null,
    ],
    ['EL-DEEP-04 other host', 'mangaverse://open?url=https%3A%2F%2Fex.com', null],
    ['EL-DEEP-05 malformed percent', 'mangaverse://install-extension?url=%E0%A4%A', null],
    ['EL-DEEP-06 data: payload', 'mangaverse://install-extension?url=data%3Atext%2Fhtml%2Cx', null],
  ];
  for (const [label, raw, expected] of cases) {
    it(`${label}`, () => {
      const store = createInstallProtocolStore();
      store.ingestFromRawUrl(raw);
      expect(store.take()).toBe(expected);
    });
  }

  it('EL-DEEP-07 argv: only mangaverse:// args are read, switches are ignored', () => {
    const store = createInstallProtocolStore();
    ingestArgvForInstallUrls(['--inspect=9229', '--remote-debugging-port=1', 'https://x'], store);
    expect(store.take()).toBeNull();
  });

  it('EL-DEEP-08 a pending install URL is taken once (no replay)', () => {
    const store = createInstallProtocolStore();
    store.ingestFromRawUrl('mangaverse://install-extension?url=https%3A%2F%2Fex.com%2Fm.json');
    expect(store.take()).not.toBeNull();
    expect(store.take()).toBeNull();
  });
});
