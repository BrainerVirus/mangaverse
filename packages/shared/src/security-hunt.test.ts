/**
 * Security hunt probes (#501): DATA-BK-* (backup import) and DATA-LOG-* (log redaction)
 * rows in docs/security-audit.md. Passing cases pin behaviour observed on 2026-12-09;
 * `it.fails` cases reproduce open findings.
 */
import { describe, expect, it } from 'vitest';
import { getDefaultReaderSettings } from './reader-settings';
import { BACKUP_SCHEMA_VERSION, validateBackupDocument } from './backup';
import { sanitizeLogDetails, sanitizeLogMessage } from './redact';

const manifest = {
  id: 'demo',
  name: 'Demo Provider',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['web'] },
  capabilities: { 'metadata.details': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

const extension = {
  id: 'ext1',
  manifest,
  sourceUrl: 'https://example.com/ext',
  installedVersion: '1.0.0',
  enabled: true,
  installedAt: '2026-12-09T00:00:00.000Z',
  state: 'installed',
  health: 'ok',
  warnings: [],
};

const identity = {
  id: 'm1',
  canonicalTitle: 'Test Manga',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'unknown',
  contentRating: 'unknown',
  merged: false,
  providerMappings: [{ id: 'map1', providerId: 'demo', providerMangaId: 'pm1' }],
  defaultProviderMappingId: 'map1',
};

function backup(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    metadata: { createdAt: '2026-12-09T00:00:00.000Z', appVersion: '0.0.1' },
    library: [
      {
        id: 'le1',
        mangaId: 'm1',
        favorite: false,
        categoryIds: [],
        status: 'reading',
        unreadCount: 0,
      },
    ],
    mangaIdentities: [identity],
    installedExtensions: [extension],
    readerSettings: getDefaultReaderSettings(),
    providerSettings: { providerSnapshots: [] },
    themeSettings: { presetId: 'default', dark: false },
    ...patch,
  };
}

describe('DATA-BK backup import validation', () => {
  it('DATA-BK-00 control: the base document is valid', () => {
    expect(validateBackupDocument(backup()).ok).toBe(true);
  });

  it('DATA-BK-01 a __proto__ key in the JSON pollutes no prototype', () => {
    const parsed = JSON.parse(`{"__proto__":{"polluted":1},${JSON.stringify(backup()).slice(1)}`);
    validateBackupDocument(parsed);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('DATA-BK-02 unknown keys are stripped, not stored (no mass assignment)', () => {
    const result = validateBackupDocument(
      backup({
        library: [
          {
            id: 'le1',
            mangaId: 'm1',
            favorite: false,
            categoryIds: [],
            status: 'reading',
            isAdmin: true,
          },
        ],
        injected: { owner: true },
      }),
    );
    const value = result.ok ? (result.value as unknown as Record<string, unknown>) : {};
    expect(value['injected']).toBeUndefined();
    expect(
      (value['library'] as Record<string, unknown>[] | undefined)?.[0]?.['isAdmin'],
    ).toBeUndefined();
  });

  const rejects: readonly (readonly [string, Record<string, unknown>])[] = [
    ['DATA-BK-03 authors null', { mangaIdentities: [{ ...identity, authors: null }] }],
    [
      'DATA-BK-04 favorite as string',
      { library: [{ id: 'le1', mangaId: 'm1', favorite: 'yes', categoryIds: [] }] },
    ],
    ['DATA-BK-05 schemaVersion 99', { schemaVersion: 99 }],
    ['DATA-BK-06 schemaVersion missing', { schemaVersion: undefined }],
    ['DATA-BK-07 unknown manga status', { mangaIdentities: [{ ...identity, status: 'pwned' }] }],
    [
      'DATA-BK-08 extension state outside the enum',
      { installedExtensions: [{ ...extension, state: 'root' }] },
    ],
    [
      'DATA-BK-09 extension manifest that fails validation',
      { installedExtensions: [{ ...extension, manifest: { id: 'x' } }] },
    ],
    [
      'DATA-BK-10 empty canonical title',
      { mangaIdentities: [{ ...identity, canonicalTitle: '   ' }] },
    ],
    ['DATA-BK-11 library as an object', { library: { 0: {} } }],
    [
      'DATA-BK-12 readPercent over 100',
      {
        chapterReadStates: [
          {
            chapterId: 'c1',
            mangaId: 'm1',
            progress: { readPercent: 1000, lastPageIndex: 0, completed: false },
          },
        ],
      },
    ],
  ];
  for (const [label, patch] of rejects) {
    it(`${label} is rejected`, () => {
      expect(validateBackupDocument(backup(patch)).ok).toBe(false);
    });
  }

  it('DATA-BK-13 a non-object document is rejected', () => {
    for (const input of [null, [], 'x', 4, undefined]) {
      expect(validateBackupDocument(input).ok).toBe(false);
    }
  });

  // SEC-DATA-1: link-like fields accept any scheme; they reach `href` in
  // packages/extensions/src/components/ExtensionsPage.tsx:175 and ProviderDetailPage.tsx:694.
  it.fails('DATA-BK-14 an installed extension sourceUrl must be http(s)', () => {
    const result = validateBackupDocument(
      backup({
        installedExtensions: [{ ...extension, sourceUrl: 'data:text/html,<script>1</script>' }],
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('DATA-BK-15 tracking/cover URLs accept any string (rendered only after an http(s) check)', () => {
    const result = validateBackupDocument(
      backup({
        mangaIdentities: [
          {
            ...identity,
            coverImageUrl: 'javascript:alert(1)',
            trackingLinks: [{ service: 'x', externalId: '1', externalUrl: 'javascript:alert(1)' }],
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('DATA-BK-16 a 5,000-entry library validates in bounded time', () => {
    const library = Array.from({ length: 5000 }, (_, i) => ({
      id: `le${i}`,
      mangaId: 'm1',
      favorite: false,
      categoryIds: [],
      status: 'reading',
      unreadCount: 0,
    }));
    expect(validateBackupDocument(backup({ library })).ok).toBe(true);
    const started = performance.now();
    validateBackupDocument(backup({ library }));
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('DATA-LOG on-device log redaction', () => {
  const jwtLike = ['eyJhbGciOiJFUzI1NiJ9', 'eyJzdWIiOiJ1c2VyIn0', 'c2lnbmF0dXJlLWJ5dGVz'].join('.');
  const redacted: readonly (readonly [string, string, string])[] = [
    ['DATA-LOG-01 token field in JSON', '{"token":"482913"}', '482913'],
    ['DATA-LOG-02 credentialed URL', 'GET https://bob:hunter2@api.example.com/x', 'hunter2'],
    ['DATA-LOG-03 access_token query', 'https://api.example.com/x?access_token=abc123', 'abc123'],
    [
      'DATA-LOG-04 signed URL query',
      'https://cdn.example.com/x?X-Amz-Signature=deadbeef',
      'deadbeef',
    ],
    ['DATA-LOG-05 Authorization header', `Authorization: Bearer ${jwtLike}`, jwtLike],
    ['DATA-LOG-06 refresh_token pair', 'refresh_token=v1.MRs0a9f', 'v1.MRs0a9f'],
    ['DATA-LOG-07 apikey header', 'apikey: sb_publishable_ABCdef123', 'sb_publishable_ABCdef123'],
    ['DATA-LOG-08 cookie header', 'cookie: sb-access-token=xyz; a=1', 'xyz'],
    ['DATA-LOG-09 password with spaces', 'password: "pa ss word"', 'pa ss'],
    ['DATA-LOG-10 x-api-key', 'x-api-key=AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
  ];
  for (const [label, input, secret] of redacted) {
    it(`${label}`, () => {
      expect(sanitizeLogMessage(input)).not.toContain(secret);
    });
  }

  it('DATA-LOG-11 details keep only allow-listed keys', () => {
    expect(
      sanitizeLogDetails({ email: 'a@b.test', code: '482913', url: 'https://x?t=1', status: 401 }),
    ).toEqual({ status: 401 });
  });

  // Gaps (SEC-DATA-2, low): free-text secrets with no key are kept. No caller is known to log
  // these today; a bare JWT is being fixed separately under #500.
  const kept: readonly (readonly [string, string])[] = [
    ['DATA-LOG-12 bare OTP code in prose', 'Sign-in failed for code 482913'],
    ['DATA-LOG-13 email address', 'user alice@example.com requested a code'],
    ['DATA-LOG-14 bare sb_secret_ key', 'sb_secret_ABCdef1234567890 in message'],
    ['DATA-LOG-15 64-hex invite code', `invite ${'9f'.repeat(32)}`],
  ];
  for (const [label, input] of kept) {
    it(`${label} is kept verbatim (gap)`, () => {
      expect(sanitizeLogMessage(input)).toBe(input);
    });
  }

  it('DATA-LOG-16 messages are truncated to 300 characters', () => {
    expect(sanitizeLogMessage('x'.repeat(1000)).length).toBeLessThanOrEqual(300);
  });
});
