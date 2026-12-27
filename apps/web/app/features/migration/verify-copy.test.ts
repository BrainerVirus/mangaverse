// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { activateLocale, i18n } from '@/i18n/runtime';
import type { MigrationVerificationItem } from '@/data/migration-repository';

import {
  verificationItemLines,
  verificationLineStatusLabel,
  verificationStatusLabel,
} from './verify-copy.js';

afterEach(async () => {
  await activateLocale('en');
});

function item(overrides: Partial<MigrationVerificationItem> = {}): MigrationVerificationItem {
  return {
    mangaId: 'm1' as MigrationVerificationItem['mangaId'],
    canonicalTitle: 'Solo Leveling',
    sourceProviderId: 'source',
    sourceProviderMangaId: 'source-1',
    targetProviderId: 'target',
    targetProviderMangaId: 'target-1',
    historyId: 'h1',
    sourceMappingId: 'mapping-1' as NonNullable<MigrationVerificationItem['sourceMappingId']>,
    targetMappingId: 'mapping-2' as NonNullable<MigrationVerificationItem['targetMappingId']>,
    status: 'passed',
    sourceMappingPresent: true,
    targetMappingPresent: true,
    expectedDefaultMappingId: 'mapping-2',
    actualDefaultMappingId: 'mapping-2',
    defaultPointerOk: true,
    expectedActiveMappingId: 'mapping-2',
    actualActiveMappingId: 'mapping-2',
    activePointerOk: true,
    libraryEntryExpected: true,
    libraryEntryPresent: true,
    lastReadChapterId: 'ch2',
    lastReadChapterIndex: 2,
    lastReadPercent: 42,
    lastReadCompleted: false,
    continueChapterId: 'ch2',
    continueResolves: true,
    lastReadResolves: true,
    expectedSourceChapterCount: 2,
    expectedTargetChapterCount: 0,
    sourceChapterCount: 2,
    targetChapterCount: 0,
    chaptersPreserved: true,
    expectedSourceReadStateCount: 1,
    sourceReadStateCount: 1,
    readStateStatus: 'preserved',
    lastReadChanged: false,
    targetReadStateUnchanged: null,
    expectedDownloadCount: 1,
    expectedOfflineDownloadCount: 1,
    downloadCount: 1,
    offlineDownloadCount: 1,
    orphanDownloadCount: 0,
    downloadsStatus: 'retained',
    ...overrides,
  };
}

describe('verify-copy', () => {
  it('renders every verification status and line label in English and Spanish', async () => {
    expect(verificationStatusLabel('passed', i18n)).toBe('passed');
    expect(verificationStatusLabel('warning', i18n)).toBe('warning');
    expect(verificationStatusLabel('failed', i18n)).toBe('failed');
    expect(verificationLineStatusLabel('error', i18n)).toBe('Error');
    expect(verificationLineStatusLabel('info', i18n)).toBe('Info');

    await activateLocale('es');
    expect(verificationStatusLabel('passed', i18n)).toBe('correcto');
    expect(verificationStatusLabel('warning', i18n)).toBe('aviso');
    expect(verificationStatusLabel('failed', i18n)).toBe('fallido');
    expect(verificationLineStatusLabel('ok', i18n)).toBe('Correcto');
    expect(verificationLineStatusLabel('warning', i18n)).toBe('Aviso');
    expect(verificationItemLines(item(), 'applied', i18n).map((line) => line.text)).toEqual(
      expect.arrayContaining([
        'La asignación de destino está presente.',
        'Las tiendas predeterminada y activa apuntan al destino.',
        'Capítulos originales conservados: 2. Capítulos del destino: 0.',
        'El destino aún no tiene capítulos; se cargan desde la nueva tienda al abrir el título.',
        'La entrada de la biblioteca se puede leer; continuar se resuelve.',
        'El progreso de lectura permanece en la tienda anterior (Cap. 2, 42%).',
        'Descargas conservadas en la tienda anterior: 1 (1 sin conexión).',
      ]),
    );
  });

  it('orders failures first and covers each failure, warning and info line', async () => {
    const lines = verificationItemLines(
      item({
        status: 'failed',
        sourceMappingPresent: true,
        targetMappingPresent: false,
        defaultPointerOk: false,
        activePointerOk: false,
        libraryEntryExpected: true,
        libraryEntryPresent: false,
        expectedSourceChapterCount: 3,
        expectedTargetChapterCount: 2,
        sourceChapterCount: 2,
        targetChapterCount: 1,
        chaptersPreserved: false,
        readStateStatus: 'lost',
        downloadsStatus: 'lost',
        expectedDownloadCount: 2,
        expectedOfflineDownloadCount: 2,
        downloadCount: 0,
        offlineDownloadCount: 0,
        orphanDownloadCount: 1,
        lastReadChanged: true,
        targetReadStateUnchanged: false,
      }),
      'applied',
      i18n,
    );
    expect(lines[0]?.status).toBe('error');
    expect(lines.map((line) => line.text)).toEqual(
      expect.arrayContaining([
        'Target mapping is missing.',
        'The default shop does not point to the target.',
        'The active shop does not point to the target.',
        'Original chapters are missing (found 2, expected 3).',
        'Target chapters are missing (found 1, expected 2).',
        'Library entry is missing.',
        'Reading progress expected from preflight is missing.',
        'The last-read chapter changed since preflight.',
        "The target chapter's existing progress changed since preflight.",
        'Downloads on the old shop are missing (found 0, expected 2).',
        'Downloads are missing their chapters.',
      ]),
    );
  });

  it('renders rollback verification copy and warning/observed states', async () => {
    const rollback = verificationItemLines(
      item({
        targetMappingPresent: false,
        defaultPointerOk: false,
        activePointerOk: false,
        readStateStatus: 'changed',
        downloadsStatus: 'changed',
        expectedDownloadCount: 0,
        downloadCount: 1,
      }),
      'rolled_back',
      i18n,
    );
    expect(rollback.map((line) => line.text)).toEqual(
      expect.arrayContaining([
        'Target mapping is no longer present.',
        'Shop links were not restored to their previous state.',
        'Reading progress changed since preflight.',
        'Downloads on the old shop changed since preflight (now 1, expected 0).',
      ]),
    );

    const observed = verificationItemLines(
      item({
        readStateStatus: 'none',
        sourceReadStateCount: 3,
        downloadsStatus: 'none',
        downloadCount: 0,
      }),
      'applied',
      i18n,
    );
    expect(observed.map((line) => line.text)).toEqual(
      expect.arrayContaining([
        '3 reading progress record(s) stay on the old source; progress is not copied to the target.',
        'No downloads on the old shop; nothing to retain.',
      ]),
    );
    const empty = verificationItemLines(
      item({
        readStateStatus: 'none',
        sourceReadStateCount: 0,
        downloadsStatus: 'none',
        downloadCount: 0,
        targetMappingPresent: true,
        continueResolves: false,
        libraryEntryPresent: true,
      }),
      'applied',
      i18n,
    );
    expect(empty.map((line) => line.text)).toEqual(
      expect.arrayContaining([
        'Continue chapter could not be resolved.',
        'No reading progress to compare; existing progress stays on the old shop.',
      ]),
    );
  });
});
