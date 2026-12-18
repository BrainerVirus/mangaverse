import { describe, expect, it } from 'vitest';

import { BACKUP_SCHEMA_VERSION, validateBackupDocument, type BackupDocumentV5 } from './index.js';
import backupV4PreS8 from './__fixtures__/backup-v4-pre-s8.json';
import backupV4Language from './__fixtures__/backup-v4-language.json';
import { backupDocumentSchemaV4 } from './__fixtures__/backup-v4-schema.js';

function fixture(name: string): Record<string, unknown> {
  return structuredClone(
    name === 'backup-v4-pre-s8.json' ? backupV4PreS8 : backupV4Language,
  ) as Record<string, unknown>;
}

function validV5(): Record<string, unknown> {
  const legacy = fixture('backup-v4-language.json');
  const validated = validateBackupDocument(legacy);
  if (!validated.ok) throw new Error(validated.error.message);
  return JSON.parse(JSON.stringify(validated.value)) as Record<string, unknown>;
}

describe('backup v5 codec', () => {
  it('reads a real pre-S8 v4 document: und/NULL defaults, canonical selections and safe references', () => {
    const res = validateBackupDocument(fixture('backup-v4-pre-s8.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.error.message);
    const doc = res.value;
    expect(doc.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(doc.schemaVersion).toBe(5);

    expect(doc.chapters).toEqual([
      expect.objectContaining({
        id: 'chapter-legacy-1',
        providerChapterId: 'remote-ch-1',
        releaseId: null,
        language: 'und',
      }),
    ]);
    expect(doc.providerSettings.providerSnapshots).toEqual([
      { providerId: 'mangadex', contentSelection: { kind: 'only', tags: ['en'] } },
    ]);
    expect(doc.appSettings).toEqual({
      explicitContent: false,
      showProviderErrors: true,
      contentLanguages: { kind: 'only', tags: ['en'] },
      reduceMotion: false,
      reduceTransparency: false,
      suspendCharacterShortcuts: false,
      locale: 'system',
    });
    expect(doc.sourceReferences).toEqual([
      {
        providerId: 'mangadex',
        name: 'MangaDex',
        version: '0.1.1',
        sourceUrl: 'https://mangadex.org',
      },
    ]);
    expect(doc.sourceReferences[0]).not.toHaveProperty('id');
    expect(doc.sourceReferences[0]).not.toHaveProperty('health');
    expect(doc.sourceReferences[0]).not.toHaveProperty('enabled');
    expect(doc.sourceReferences[0]).not.toHaveProperty('recipe');
    expect(doc.sourceReferences[0]).not.toHaveProperty('approvedForWeb');

    // Device-local app settings and non-allowlisted provider settings are refused, typed.
    const refusedPaths = res.refusedSettings.map((entry) => entry.path);
    expect(refusedPaths).toEqual(
      expect.arrayContaining([
        'appSettings.imageCacheLimitBytes',
        'appSettings.lowMemoryMode',
        'appSettings.dnsResolver',
        'appSettings.dnsCustomUrl',
        'providerSettings.providerSnapshots.0.settings.nsfwAllowed',
      ]),
    );
    expect(refusedPaths).not.toContain('appSettings.preferredLanguages');
  });

  it('carries v4 optional releaseId/language, keeps same-number translations and splits raw/release ids', () => {
    const res = validateBackupDocument(fixture('backup-v4-language.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.error.message);
    expect(res.value.chapters).toEqual([
      expect.objectContaining({
        id: 'chapter-legacy-1',
        providerChapterId: 'remote-ch-1',
        releaseId: 'rel-en-1',
        language: 'en',
        index: 1,
      }),
      expect.objectContaining({
        id: 'chapter-legacy-2',
        providerChapterId: 'remote-ch-2',
        releaseId: 'rel-es-1',
        language: 'es',
        index: 1,
      }),
    ]);
  });

  it('canonicalizes typed v5 chapter language and provider/app selections', () => {
    const doc = validV5();
    doc['chapters'] = [
      {
        id: 'c1',
        mangaId: 'm1',
        providerMappingId: 'map1',
        providerChapterId: 'raw-1',
        releaseId: 'release-1',
        language: 'PT-br',
        title: 'Chapter 1',
        index: 1,
      },
      {
        id: 'c2',
        mangaId: 'm1',
        providerMappingId: 'map1',
        language: 'und',
        title: 'Legacy chapter',
        index: 2,
      },
    ];
    doc['providerSettings'] = {
      providerSnapshots: [
        { providerId: 'p1', contentSelection: { kind: 'only', tags: ['EN', 'ja', 'en'] } },
      ],
    };
    doc['appSettings'] = { contentLanguages: { kind: 'only', tags: ['JA', 'en'] } };
    const res = validateBackupDocument(doc);
    if (!res.ok) throw new Error(JSON.stringify(res.issues));
    expect(res.ok).toBe(true);
    expect(res.value.chapters?.[0]).toMatchObject({
      providerChapterId: 'raw-1',
      releaseId: 'release-1',
      language: 'pt-BR',
    });
    expect(res.value.chapters?.[1]).toMatchObject({
      providerChapterId: null,
      releaseId: null,
      language: 'und',
    });
    expect(res.value.providerSettings.providerSnapshots[0]?.contentSelection).toEqual({
      kind: 'only',
      tags: ['en', 'ja'],
    });
    expect(res.value.appSettings?.contentLanguages).toEqual({ kind: 'only', tags: ['ja', 'en'] });
  });

  it('accepts origin-root source URLs with an explicit trailing slash or empty path', () => {
    for (const sourceUrl of ['https://example.test', 'https://example.test/']) {
      const doc = validV5();
      doc['sourceReferences'] = [{ providerId: 'p', name: 'P', version: '1', sourceUrl }];
      const res = validateBackupDocument(doc);
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error(res.error.message);
      expect(res.value.sourceReferences[0]?.sourceUrl).toBe(sourceUrl);
    }
  });

  it('is rejected cleanly by main’s frozen v4 schema (explicit typed rejection, no silent narrowing)', () => {
    const v4Doc = fixture('backup-v4-pre-s8.json');
    expect(backupDocumentSchemaV4.safeParse(v4Doc).success).toBe(true);

    const v5 = validV5();
    const oldResult = backupDocumentSchemaV4.safeParse(v5);
    expect(oldResult.success).toBe(false);
    if (oldResult.success) return;
    expect(oldResult.error.issues.some((issue) => issue.path[0] === 'schemaVersion')).toBe(true);
    expect((oldResult as { readonly data?: unknown }).data).toBeUndefined();
  });

  it('strips unknown top-level fields while keeping v5 typed validation', () => {
    const doc = { ...validV5(), injected: { token: 'CANARY' } };
    const res = validateBackupDocument(doc);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).not.toHaveProperty('injected');
  });

  it('reports refused settings typed without carrying secret values', () => {
    const doc = validV5();
    doc['appSettings'] = {
      explicitContent: true,
      showProviderErrors: true,
      contentLanguages: { kind: 'all' },
      reduceMotion: false,
      reduceTransparency: false,
      locale: 'en',
      dnsCustomUrl: 'https://secret.example/dns?token=CANARY_DNS',
    };
    doc['providerSettings'] = {
      providerSnapshots: [
        {
          providerId: 'mangadex',
          contentSelection: { kind: 'all' },
          settings: { token: 'CANARY_TOKEN', rateLimitOverrideRpm: 9999 },
          token: 'CANARY_FLAT',
        },
      ],
    };
    const res = validateBackupDocument(doc);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.appSettings).not.toHaveProperty('dnsCustomUrl');
    expect(JSON.stringify(res.refusedSettings)).not.toContain('CANARY');
    expect(res.refusedSettings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'appSettings.dnsCustomUrl', key: 'dnsCustomUrl' }),
        expect.objectContaining({
          path: 'providerSettings.providerSnapshots.0.settings.token',
          key: 'token',
          reason: 'not_host_allowlisted',
        }),
        expect.objectContaining({
          path: 'providerSettings.providerSnapshots.0.token',
          key: 'token',
          reason: 'not_host_allowlisted',
        }),
      ]),
    );
  });
});

describe('malformed v5 matrix', () => {
  const rejects: readonly (readonly [string, (doc: Record<string, unknown>) => void, string])[] = [
    ['missing sourceReferences', (doc) => delete doc['sourceReferences'], 'sourceReferences'],
    [
      'legacy installedExtensions key',
      (doc) => {
        doc['installedExtensions'] = [];
      },
      'installedExtensions',
    ],
    [
      'chapter language wrong type',
      (doc) => {
        doc['chapters'] = [
          { id: 'c', mangaId: 'm', providerMappingId: 'map', language: 7, title: 't', index: 1 },
        ];
      },
      'chapters.0.language',
    ],
    [
      'chapter language malformed tag',
      (doc) => {
        doc['chapters'] = [
          {
            id: 'c',
            mangaId: 'm',
            providerMappingId: 'map',
            language: 'Spanish',
            title: 't',
            index: 1,
          },
        ];
      },
      'chapters.0.language',
    ],
    [
      'chapter language oversized',
      (doc) => {
        doc['chapters'] = [
          {
            id: 'c',
            mangaId: 'm',
            providerMappingId: 'map',
            language: 'x'.repeat(36),
            title: 't',
            index: 1,
          },
        ];
      },
      'chapters.0.language',
    ],
    [
      'releaseId wrong type',
      (doc) => {
        doc['chapters'] = [
          {
            id: 'c',
            mangaId: 'm',
            providerMappingId: 'map',
            language: 'en',
            releaseId: 42,
            title: 't',
            index: 1,
          },
        ];
      },
      'chapters.0.releaseId',
    ],
    [
      'releaseId oversized',
      (doc) => {
        doc['chapters'] = [
          {
            id: 'c',
            mangaId: 'm',
            providerMappingId: 'map',
            language: 'en',
            releaseId: 'r'.repeat(257),
            title: 't',
            index: 1,
          },
        ];
      },
      'chapters.0.releaseId',
    ],
    [
      'providerChapterId oversized',
      (doc) => {
        doc['chapters'] = [
          {
            id: 'c',
            mangaId: 'm',
            providerMappingId: 'map',
            language: 'en',
            providerChapterId: 'p'.repeat(1025),
            title: 't',
            index: 1,
          },
        ];
      },
      'chapters.0.providerChapterId',
    ],
    [
      'provider selection unknown kind',
      (doc) => {
        doc['providerSettings'] = {
          providerSnapshots: [{ providerId: 'p', contentSelection: { kind: 'maybe' } }],
        };
      },
      'providerSettings.providerSnapshots.0.contentSelection',
    ],
    [
      'provider selection empty only list',
      (doc) => {
        doc['providerSettings'] = {
          providerSnapshots: [{ providerId: 'p', contentSelection: { kind: 'only', tags: [] } }],
        };
      },
      'providerSettings.providerSnapshots.0.contentSelection',
    ],
    [
      'provider selection oversized tag',
      (doc) => {
        doc['providerSettings'] = {
          providerSnapshots: [
            {
              providerId: 'p',
              contentSelection: { kind: 'only', tags: ['x'.repeat(36)] },
            },
          ],
        };
      },
      'providerSettings.providerSnapshots.0.contentSelection',
    ],
    [
      'provider selection too many tags',
      (doc) => {
        doc['providerSettings'] = {
          providerSnapshots: [
            {
              providerId: 'p',
              contentSelection: {
                kind: 'only',
                tags: Array.from({ length: 33 }, (_, index) => `l${String(index)}`),
              },
            },
          ],
        };
      },
      'providerSettings.providerSnapshots.0.contentSelection',
    ],
    [
      'app selection unknown kind',
      (doc) => {
        doc['appSettings'] = { contentLanguages: { kind: 'maybe' } };
      },
      'appSettings',
    ],
    [
      'app selection oversized tag',
      (doc) => {
        doc['appSettings'] = { contentLanguages: { kind: 'only', tags: ['x'.repeat(36)] } };
      },
      'appSettings',
    ],
    [
      'app selection too many tags',
      (doc) => {
        doc['appSettings'] = {
          contentLanguages: {
            kind: 'only',
            tags: Array.from({ length: 33 }, (_, index) => `l${String(index)}`),
          },
        };
      },
      'appSettings',
    ],
    [
      'source reference non-http url',
      (doc) => {
        doc['sourceReferences'] = [
          { providerId: 'p', name: 'P', version: '1', sourceUrl: 'javascript:alert(1)' },
        ];
      },
      'sourceReferences.0.sourceUrl',
    ],
    [
      'source reference credentialed url',
      (doc) => {
        doc['sourceReferences'] = [
          {
            providerId: 'p',
            name: 'P',
            version: '1',
            sourceUrl: 'https://user:pass@example.test/source',
          },
        ];
      },
      'sourceReferences.0.sourceUrl',
    ],
    [
      'source reference query locator',
      (doc) => {
        doc['sourceReferences'] = [
          {
            providerId: 'p',
            name: 'P',
            version: '1',
            sourceUrl: 'https://example.test/source?token=x',
          },
        ];
      },
      'sourceReferences.0.sourceUrl',
    ],
    [
      'source reference with executable/approval field',
      (doc) => {
        doc['sourceReferences'] = [
          {
            providerId: 'p',
            name: 'P',
            version: '1',
            recipe: { schemaVersion: 1 },
            approvedForWeb: true,
          },
        ];
      },
      'sourceReferences.0',
    ],
    [
      'source reference deep path',
      (doc) => {
        doc['sourceReferences'] = [
          {
            providerId: 'p',
            name: 'P',
            version: '1',
            sourceUrl: 'https://example.test/CANARY_DEEP/path',
          },
        ];
      },
      'sourceReferences.0.sourceUrl',
    ],
    [
      'source reference single path segment',
      (doc) => {
        doc['sourceReferences'] = [
          {
            providerId: 'p',
            name: 'P',
            version: '1',
            sourceUrl: 'https://example.test/path/',
          },
        ];
      },
      'sourceReferences.0.sourceUrl',
    ],
    [
      'source reference double slash path',
      (doc) => {
        doc['sourceReferences'] = [
          {
            providerId: 'p',
            name: 'P',
            version: '1',
            sourceUrl: 'https://example.test//double-slash-path',
          },
        ];
      },
      'sourceReferences.0.sourceUrl',
    ],
    [
      'source reference encoded path',
      (doc) => {
        doc['sourceReferences'] = [
          {
            providerId: 'p',
            name: 'P',
            version: '1',
            sourceUrl: 'https://example.test/%2Fencoded-path',
          },
        ];
      },
      'sourceReferences.0.sourceUrl',
    ],
    [
      'wrong schemaVersion literal',
      (doc) => {
        doc['schemaVersion'] = '5';
      },
      'schemaVersion',
    ],
  ];

  for (const [label, mutate, path] of rejects) {
    it(`rejects ${label} at ${path}`, () => {
      const doc = validV5();
      mutate(doc);
      const res = validateBackupDocument(doc);
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.error.code).toBe('backup.invalid');
      expect(res.issues.map((issue) => issue.path)).toContain(path);
    });
  }

  it('rejects non-object and truncated documents with a typed error', () => {
    for (const input of [null, [], '{"schemaVersion":5', 5]) {
      const res = validateBackupDocument(input);
      expect(res.ok).toBe(false);
      if (res.ok) continue;
      expect(res.error.code).toBe('backup.invalid');
    }
  });

  it('validates the same v5 document twice to the same canonical value', () => {
    const once = validateBackupDocument(fixture('backup-v4-language.json'));
    expect(once.ok).toBe(true);
    if (!once.ok) return;
    const twice = validateBackupDocument(once.value);
    expect(twice.ok).toBe(true);
    if (!twice.ok) return;
    expect(twice.value).toEqual(once.value satisfies BackupDocumentV5);
  });
});

describe('saved views in v5 backups (W4.3)', () => {
  const savedView = {
    id: 'view-1',
    name: 'Reading favorites',
    filter: { statuses: ['reading'], favoritesOnly: true },
    position: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('keeps v5 compatible without the optional savedViews section and canonicalizes it when present', () => {
    const legacyV5 = validV5();
    expect(legacyV5).not.toHaveProperty('savedViews');
    const legacyRes = validateBackupDocument(legacyV5);
    expect(legacyRes.ok).toBe(true);
    if (!legacyRes.ok) return;
    expect(legacyRes.value.savedViews).toBeUndefined();

    const doc = validV5();
    doc['savedViews'] = [
      {
        ...savedView,
        name: '  Reading favorites  ',
        filter: { statuses: ['reading'], query: '  ' },
      },
    ];
    const res = validateBackupDocument(doc);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.error.message);
    expect(res.value.savedViews).toEqual([
      {
        id: 'view-1',
        name: 'Reading favorites',
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'status', op: 'in', values: ['reading'] }],
        },
        position: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    // Validating the canonical value again is stable.
    const again = validateBackupDocument(res.value);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.value).toEqual(res.value);
  });

  it.each([
    ['unknown filter field', { filter: { sort: 'title' } }, 'savedViews.0.filter'],
    ['invalid filter shape', { filter: { statuses: ['archived'] } }, 'savedViews.0.filter'],
    ['blank name', { name: '   ' }, 'savedViews.0.name'],
    ['overlong name', { name: 'x'.repeat(65) }, 'savedViews.0.name'],
    ['negative position', { position: -1 }, 'savedViews.0.position'],
  ])('rejects a saved view with %s', (_label, patch, path) => {
    const doc = validV5();
    doc['savedViews'] = [{ ...savedView, ...patch }];
    const res = validateBackupDocument(doc);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('backup.invalid');
    expect(res.issues.map((issue) => issue.path)).toContain(path);
  });

  it('round-trips canonical smart shelf predicates and rejects malformed ones', () => {
    const doc = validV5();
    const predicate = {
      version: 2,
      match: 'all',
      rules: [
        { field: 'category', op: 'not_in', values: ['cat-hidden'] },
        { field: 'progress', op: 'lte', value: 50 },
        { field: 'unreadCount', op: 'gte', value: 1 },
      ],
    };
    delete doc['savedViews'];
    doc['savedViews'] = [{ id: 'shelf-1', name: 'Unread', predicate, position: 0 }];
    const res = validateBackupDocument(doc);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.error.message);
    expect(res.value.savedViews?.[0]?.predicate).toEqual(predicate);

    for (const [patch, path] of [
      [{ predicate: { version: 3, match: 'all', rules: [] } }, 'savedViews.0.predicate'],
      [
        {
          predicate: {
            version: 2,
            match: 'all',
            rules: [{ field: 'rating', op: 'gte', value: 3 }],
          },
        },
        'savedViews.0.predicate',
      ],
      [
        {
          predicate: {
            version: 2,
            match: 'all',
            rules: [{ field: 'unreadCount', op: 'gt', value: 1 }],
          },
        },
        'savedViews.0.predicate',
      ],
      [
        {
          predicate: {
            version: 2,
            match: 'all',
            rules: [{ field: 'favorite', op: 'is', value: true }],
          },
          filter: {},
        },
        'savedViews.0.filter',
      ],
      [{ filter: undefined, predicate: undefined }, 'savedViews.0.filter'],
    ] as const) {
      const invalid = validV5();
      invalid['savedViews'] = [{ id: 'shelf-1', name: 'Broken', position: 0, ...patch }];
      const result = validateBackupDocument(invalid);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.map((issue) => issue.path)).toContain(path);
    }
  });

  it('rejects duplicate saved view ids and names typed', () => {
    const dupId = validV5();
    dupId['savedViews'] = [savedView, { ...savedView, name: 'Other', position: 1 }];
    const idRes = validateBackupDocument(dupId);
    expect(idRes).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([expect.objectContaining({ path: 'savedViews.1.id' })]),
    });

    const dupName = validV5();
    dupName['savedViews'] = [
      savedView,
      { ...savedView, id: 'view-2', name: 'reading favorites', position: 1 },
    ];
    const nameRes = validateBackupDocument(dupName);
    expect(nameRes).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([expect.objectContaining({ path: 'savedViews.1.name' })]),
    });
  });
});
