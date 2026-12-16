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
  recordPaletteRecentTarget,
  titleTargetMangaId,
  titleTargetMangaIds,
  type RecentPaletteTarget,
} from '../palette-recent-targets.js';

const target = (id: string, label = `Label ${id}`): RecentPaletteTarget => ({ id, label });

describe('recent palette targets document', () => {
  it('keeps most-recent-first order, dedupes by id and caps the history', () => {
    let history: RecentPaletteTarget[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
      history = addRecentPaletteTarget(history, target(id));
    }
    expect(history.map((entry) => entry.id)).toEqual(['f', 'e', 'd', 'c', 'b']);
    expect(history).toHaveLength(PALETTE_RECENT_TARGET_LIMIT);

    const promoted = addRecentPaletteTarget(history, target('c', 'Updated c'));
    expect(promoted.map((entry) => entry.id)).toEqual(['c', 'f', 'e', 'd', 'b']);
    expect(promoted[0]?.label).toBe('Updated c');
  });

  it('tolerates malformed documents, drops invalid entries and dedupes stored records', () => {
    expect(parsePaletteRecentTargets(undefined)).toEqual([]);
    expect(parsePaletteRecentTargets({ version: 2, targets: [target('a')] })).toEqual([]);
    expect(parsePaletteRecentTargets({ version: 1, targets: 'nope' })).toEqual([]);
    expect(
      parsePaletteRecentTargets({
        version: 1,
        targets: [
          target('a'),
          { id: '', label: 'bad' },
          { id: 'b', label: 5 },
          target('a', 'duplicate'),
          target('c'),
          ...Array.from({ length: 8 }, (_, index) => target(`extra-${index}`)),
        ],
      }).map((entry) => entry.id),
    ).toEqual(['a', 'c', 'extra-0', 'extra-1', 'extra-2']);
  });

  it('classifies the storage key as device-only so history never syncs or enters backup', () => {
    expect(PALETTE_RECENT_TARGETS_KEY).toBe('palette.recent-targets');
    expect(appSettingSyncPolicy(PALETTE_RECENT_TARGETS_KEY)).toBe('device');
  });

  it('persists targets in the app settings row and reads them back', async () => {
    const { db } = await createSqlJsHarness();
    expect(await readPaletteRecentTargets(db)).toEqual([]);

    await recordPaletteRecentTarget(db, target('nav-library', 'Go to Library'));
    await recordPaletteRecentTarget(db, target('library-title:m1', 'Open Test Title'));
    await recordPaletteRecentTarget(db, target('nav-library', 'Go to Library'));
    expect((await readPaletteRecentTargets(db)).map((entry) => entry.id)).toEqual([
      'nav-library',
      'library-title:m1',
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

    // The row is a versioned document rather than a bare array.
    const { getAppSetting } = await import('@/data/settings-repository');
    expect(await getAppSetting(db, PALETTE_RECENT_TARGETS_KEY)).toMatchObject({ version: 1 });
  });
});

describe('buildRecentTargetCommands', () => {
  const staticCommand: Command = {
    id: 'nav-library',
    label: 'Go to Library',
    section: 'Navigation',
    handler: vi.fn<() => void>(),
  };

  it('resolves stored targets to live commands with their stored labels, in order', () => {
    const commands = buildRecentTargetCommands(
      [target('nav-library', 'Library (recent)'), target('gone', 'Removed')],
      [staticCommand],
      undefined,
      vi.fn<(id: string) => void>(),
    );
    expect(commands.map((command) => [command.id, command.label, command.section])).toEqual([
      ['nav-library', 'Library (recent)', 'Recent'],
    ]);
    commands[0]?.handler();
    expect(staticCommand.handler).toHaveBeenCalledTimes(1);
  });

  it('keeps title targets while the title exists and skips removed titles or unknown commands', () => {
    const openManga = vi.fn<(id: string) => void>();
    const stored = [
      target('library-title:m1', 'Open Still Here'),
      target('library-title:m2', 'Open Removed'),
      target('recent-manga:m3', 'Open Still Here Too'),
    ];
    expect(titleTargetMangaId('library-title:m1')).toBe(toMangaId('m1'));
    expect(titleTargetMangaIds(stored).sort()).toEqual([
      toMangaId('m1'),
      toMangaId('m2'),
      toMangaId('m3'),
    ]);

    const commands = buildRecentTargetCommands(
      stored,
      [],
      new Set([toMangaId('m1'), toMangaId('m3')]),
      openManga,
    );
    expect(commands.map((command) => command.label)).toEqual([
      'Open Still Here',
      'Open Still Here Too',
    ]);
    commands[0]?.handler();
    expect(openManga).toHaveBeenCalledWith(toMangaId('m1'));
    commands[1]?.handler();
    expect(openManga).toHaveBeenCalledWith(toMangaId('m3'));
  });

  it('waits for title membership instead of flashing a possibly removed title', () => {
    const commands = buildRecentTargetCommands(
      [target('library-title:m1')],
      [],
      undefined,
      vi.fn<(id: string) => void>(),
    );
    expect(commands).toEqual([]);
  });
});
