// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { appSettingSyncPolicy, toMangaId } from '@app/shared';
import { createSqlJsHarness } from '@/data/testing';
import type { Command } from '../CommandRegistry.js';
import {
  addRecentPaletteTarget,
  buildRecentTargetCommands,
  PALETTE_RECENT_TARGET_LIMIT,
  PALETTE_RECENT_TARGETS_KEY,
  parsePaletteRecentTargets,
  readPaletteRecentTargets,
  recentTargetCommandId,
  recentTargetSourceId,
  recordPaletteRecentTarget,
  titleTargetMangaId,
  titleTargetMangaIds,
  type RecentPaletteTarget,
} from '../palette-recent-targets.js';

const target = (id: string): RecentPaletteTarget => ({ id });

describe('recent palette targets document', () => {
  it('keeps most-recent-first order, dedupes by id and caps the history', () => {
    let history: RecentPaletteTarget[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
      history = addRecentPaletteTarget(history, target(id));
    }
    expect(history.map((entry) => entry.id)).toEqual(['f', 'e', 'd', 'c', 'b']);
    expect(history).toHaveLength(PALETTE_RECENT_TARGET_LIMIT);

    const promoted = addRecentPaletteTarget(history, target('c'));
    expect(promoted.map((entry) => entry.id)).toEqual(['c', 'f', 'e', 'd', 'b']);
    expect(promoted.every((entry) => Object.keys(entry).join() === 'id')).toBe(true);
  });

  it('tolerates malformed documents, drops invalid entries and stores ids only', () => {
    expect(parsePaletteRecentTargets(undefined)).toEqual([]);
    expect(parsePaletteRecentTargets({ version: 2, targets: [target('a')] })).toEqual([]);
    expect(parsePaletteRecentTargets({ version: 1, targets: 'nope' })).toEqual([]);
    const parsed = parsePaletteRecentTargets({
      version: 1,
      targets: [
        target('a'),
        { id: '' },
        { id: 5, label: 'bad' },
        { id: 'legacy', label: 'stored label' },
        target('a'),
        target('c'),
        ...Array.from({ length: 8 }, (_, index) => target(`extra-${index}`)),
      ],
    });
    expect(parsed.map((entry) => entry.id)).toEqual(['a', 'legacy', 'c', 'extra-0', 'extra-1']);
    expect(parsed.every((entry) => !('label' in entry))).toBe(true);
  });

  it('classifies the storage key as device-only so history never syncs or enters backup', () => {
    expect(PALETTE_RECENT_TARGETS_KEY).toBe('palette.recent-targets');
    expect(appSettingSyncPolicy(PALETTE_RECENT_TARGETS_KEY)).toBe('device');
  });

  it('persists only target ids in the app settings row and reads them back', async () => {
    const { db } = await createSqlJsHarness();
    expect(await readPaletteRecentTargets(db)).toEqual([]);

    await recordPaletteRecentTarget(db, target('nav-library'));
    await recordPaletteRecentTarget(db, target('library-title:m1'));
    await recordPaletteRecentTarget(db, target('nav-library'));
    expect(await readPaletteRecentTargets(db)).toEqual([
      { id: 'nav-library' },
      { id: 'library-title:m1' },
    ]);

    for (let index = 0; index < 6; index += 1) {
      await recordPaletteRecentTarget(db, target(`extra-${index}`));
    }
    const stored = await readPaletteRecentTargets(db);
    expect(stored).toHaveLength(PALETTE_RECENT_TARGET_LIMIT);
    expect(stored.map((entry) => entry.id)).toEqual([
      'extra-5',
      'extra-4',
      'extra-3',
      'extra-2',
      'extra-1',
    ]);

    const { getAppSetting } = await import('@/data/settings-repository');
    expect(await getAppSetting(db, PALETTE_RECENT_TARGETS_KEY)).toEqual({
      version: 1,
      targets: [
        { id: 'extra-5' },
        { id: 'extra-4' },
        { id: 'extra-3' },
        { id: 'extra-2' },
        { id: 'extra-1' },
      ],
    });
  });
});

describe('buildRecentTargetCommands', () => {
  const command = (id: string, label: string): Command => ({
    id,
    label,
    section: 'Navigation',
    handler: vi.fn<() => void>(),
  });

  it('resolves stored target ids to live commands and their current labels, in order', () => {
    const live = command('nav-library', 'Ir a Biblioteca');
    const commands = buildRecentTargetCommands([target('nav-library'), target('gone')], [live]);
    expect(commands.map((entry) => [entry.id, entry.label, entry.section])).toEqual([
      ['recent-target:nav-library', 'Ir a Biblioteca', 'Recent'],
    ]);
    expect(recentTargetSourceId(commands[0]!.id)).toBe('nav-library');
    expect(recentTargetCommandId('nav-library')).toBe('recent-target:nav-library');
    commands[0]?.handler();
    expect(live.handler).toHaveBeenCalledTimes(1);
  });

  it('skips title targets whose live library command is gone and uses the resolved command label', () => {
    const openManga = vi.fn<(id: string) => void>();
    const correctTitle = command('library-title:m1', 'Abrir Still Here');
    correctTitle.handler = () => openManga(toMangaId('m1'));
    const liveCommands = [correctTitle, command('recent-manga:m3', 'Abrir Still Here Too')];
    const stored = [
      target('library-title:m1'),
      target('library-title:m2'),
      target('recent-manga:m3'),
    ];
    expect(titleTargetMangaId('library-title:m1')).toBe(toMangaId('m1'));
    expect(titleTargetMangaId('recent-resume:m4')).toBe(toMangaId('m4'));
    expect(titleTargetMangaIds(stored)).toEqual([
      toMangaId('m1'),
      toMangaId('m2'),
      toMangaId('m3'),
    ]);

    const commands = buildRecentTargetCommands(stored, liveCommands);
    expect(commands.map((entry) => [entry.id, entry.label])).toEqual([
      ['recent-target:library-title:m1', 'Abrir Still Here'],
      ['recent-target:recent-manga:m3', 'Abrir Still Here Too'],
    ]);
    commands[0]?.handler();
    expect(openManga).toHaveBeenCalledWith(toMangaId('m1'));
  });
});
