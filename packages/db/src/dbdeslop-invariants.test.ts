import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
  type MangaIdentity,
} from '@app/shared';
import { importSnapshot } from './host/import-snapshot.js';
import { NATIVE_PRAGMAS, openNativeDatabase } from './host/open-native.js';
import { upsertMangaIdentity } from './repositories/identities.js';
import { mangaIdentities, mangaProviderMappings } from './schema.js';
import { createSqlJsHarness } from './testing/sqljs-harness.js';

const migrationsRoot = fileURLToPath(new URL('../migrations', import.meta.url));
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function makeIdentity(
  id: string,
  mappingId: string,
  providerId: string,
  providerMangaId: string,
): MangaIdentity {
  return {
    id: toMangaId(id),
    canonicalTitle: `Title ${id}`,
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    merged: false,
    defaultProviderMappingId: toProviderMappingId(mappingId),
    providerMappings: [
      {
        id: toProviderMappingId(mappingId),
        providerId: toProviderId(providerId),
        providerMangaId: toProviderMangaId(providerMangaId),
      },
    ],
  };
}

describe('dbdeslop invariants', () => {
  it('keeps Drizzle migration journal timestamps strictly monotonic', () => {
    const journal = JSON.parse(readFileSync(`${migrationsRoot}/meta/_journal.json`, 'utf8')) as {
      entries: readonly { idx: number; tag: string; when: number }[];
    };

    expect(journal.entries.length).toBeGreaterThan(0);
    expect(journal.entries.map((entry) => entry.idx)).toEqual(
      journal.entries.map((_, index) => index),
    );
    const nonMonotonic: string[] = [];
    for (let i = 1; i < journal.entries.length; i += 1) {
      const previous = journal.entries[i - 1]!;
      const entry = journal.entries[i]!;
      if (entry.when <= previous.when) {
        nonMonotonic.push(`${entry.tag} (${entry.when}) <= ${previous.tag} (${previous.when})`);
      }
    }
    expect(nonMonotonic).toEqual([]);
  });

  it('indexes every foreign-key column prefix across all migrated SQLite tables', async () => {
    const { raw } = await createSqlJsHarness();
    try {
      const tables = (
        raw.exec(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' ORDER BY name",
        )[0]?.values ?? []
      ).map((row) => String(row[0]));

      const missing: string[] = [];

      for (const table of tables) {
        const fkRows = raw.exec(`PRAGMA foreign_key_list('${table}')`)[0]?.values ?? [];
        if (fkRows.length === 0) continue;

        const fks = new Map<number, string[]>();
        for (const row of fkRows) {
          const fkId = Number(row[0]);
          const seq = Number(row[1]);
          const fromCol = String(row[3]);
          const cols = fks.get(fkId) ?? [];
          cols[seq] = fromCol;
          fks.set(fkId, cols);
        }

        const indexedColumnPrefixes: string[][] = [];
        const tableInfo = raw.exec(`PRAGMA table_info('${table}')`)[0]?.values ?? [];
        const pkCols = tableInfo
          .filter((row) => Number(row[5]) > 0)
          .sort((a, b) => Number(a[5]) - Number(b[5]))
          .map((row) => String(row[1]));
        if (pkCols.length > 0) {
          indexedColumnPrefixes.push(pkCols);
        }

        const indexList = raw.exec(`PRAGMA index_list('${table}')`)[0]?.values ?? [];
        for (const idxRow of indexList) {
          const indexName = String(idxRow[1]);
          const partial = Number(idxRow[4]);
          if (partial === 1) continue;
          const idxInfo = raw.exec(`PRAGMA index_info('${indexName}')`)[0]?.values ?? [];
          const cols = idxInfo
            .sort((a, b) => Number(a[0]) - Number(b[0]))
            .map((colRow) => String(colRow[2]));
          if (cols.length > 0) {
            indexedColumnPrefixes.push(cols);
          }
        }

        for (const fkCols of fks.values()) {
          const covered = indexedColumnPrefixes.some(
            (idxCols) =>
              idxCols.length >= fkCols.length &&
              fkCols.every((col, index) => idxCols[index] === col),
          );
          if (!covered) {
            missing.push(`${table}(${fkCols.join(', ')})`);
          }
        }
      }

      expect(missing).toEqual([]);
      expect(raw.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
      expect(raw.exec('PRAGMA integrity_check')[0]?.values?.[0]?.[0]).toBe('ok');
    } finally {
      raw.close();
    }
  });

  it('sets busy_timeout, secure_delete, WAL, foreign_keys, and synchronous=NORMAL on native connections', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mangaverse-dbdeslop-pragmas-'));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const opened = openNativeDatabase(join(directory, 'library.sqlite'));
    try {
      const pragma = (name: string) =>
        Object.values(opened.client.database.prepare(`PRAGMA ${name}`).get() ?? {})[0];
      expect(pragma('journal_mode')).toBe(NATIVE_PRAGMAS.journal_mode);
      expect(pragma('foreign_keys')).toBe(NATIVE_PRAGMAS.foreign_keys);
      expect(pragma('synchronous')).toBe(NATIVE_PRAGMAS.synchronous);
      expect(pragma('busy_timeout')).toBe(NATIVE_PRAGMAS.busy_timeout);
      expect(pragma('secure_delete')).toBe(NATIVE_PRAGMAS.secure_delete);
    } finally {
      opened.close();
    }
  });

  it('rolls back upsertMangaIdentity atomically if mapping insertion hits a uniqueness conflict', async () => {
    const { db, raw } = await createSqlJsHarness();
    try {
      await upsertMangaIdentity(
        db,
        makeIdentity('manga-existing', 'map-existing', 'provider-a', 'remote-shared'),
      );

      await expect(
        upsertMangaIdentity(
          db,
          makeIdentity('manga-orphan-check', 'map-conflict', 'provider-a', 'remote-shared'),
        ),
      ).rejects.toThrow(/UNIQUE constraint failed/i);

      // Because the entire upsert runs inside one IMMEDIATE transaction, no orphan identity row remains.
      const leaked = db
        .select()
        .from(mangaIdentities)
        .where(eq(mangaIdentities.id, 'manga-orphan-check'))
        .all();
      expect(leaked).toEqual([]);
      const existingMappings = db
        .select()
        .from(mangaProviderMappings)
        .where(eq(mangaProviderMappings.mangaId, 'manga-existing'))
        .all();
      expect(existingMappings).toHaveLength(1);
    } finally {
      raw.close();
    }
  });

  it('rejects a snapshot violating foreign keys before committing and leaves no target database behind', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'mangaverse-dbdeslop-import-'));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const targetPath = join(directory, 'target.sqlite');
    const badSnapshotPath = join(directory, 'bad-snapshot.sqlite');

    const badSnapshot = openNativeDatabase(badSnapshotPath);
    try {
      badSnapshot.client.database.exec('PRAGMA foreign_keys = OFF');
      badSnapshot.client.database
        .prepare(
          "INSERT INTO library_entries (id, manga_id, favorite, status, unread_count) VALUES ('bad-entry', 'missing-manga', 0, 'reading', 0)",
        )
        .run();
    } finally {
      badSnapshot.close();
    }

    await expect(importSnapshot(readFileSync(badSnapshotPath), targetPath)).rejects.toThrow(
      /foreign key/i,
    );
    expect(existsSync(targetPath)).toBe(false);
    expect(existsSync(`${targetPath}.import-work`)).toBe(false);
    expect(existsSync(`${targetPath}.import-source`)).toBe(false);
  });
});
