import type { LocalDataHandle } from '@/data/local-data-handle';
import { toMangaId, type MangaId } from '@app/shared';
import type { Command } from './CommandRegistry.js';

/**
 * Recently invoked palette targets live in one device-only app-settings row.
 * They are local UI history: `appSettingSyncPolicy` leaves an unmarked key on
 * the device, so this never leaves the machine, never enters backup, and never
 * competes with settings synced from another device.
 */
export const PALETTE_RECENT_TARGETS_KEY = 'palette.recent-targets';

/** How many recently invoked targets the palette remembers. */
export const PALETTE_RECENT_TARGET_LIMIT = 5;

export const LIBRARY_TITLE_TARGET_PREFIX = 'library-title:';
const RECENT_MANGA_TARGET_PREFIX = 'recent-manga:';
const RECENT_RESUME_TARGET_PREFIX = 'recent-resume:';

const TITLE_TARGET_PREFIXES = [
  LIBRARY_TITLE_TARGET_PREFIX,
  RECENT_MANGA_TARGET_PREFIX,
  RECENT_RESUME_TARGET_PREFIX,
] as const;

/** Only the target id is persisted; every label is resolved live in the active locale. */
export interface RecentPaletteTarget {
  readonly id: string;
}

interface RecentPaletteTargetDocument {
  readonly version: 1;
  readonly targets: readonly RecentPaletteTarget[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTarget(value: unknown): value is RecentPaletteTarget {
  return isRecord(value) && typeof value['id'] === 'string' && value['id'].length > 0;
}

/**
 * Tolerant read: a malformed document reads as empty, unknown entries are
 * dropped, and the cap holds. Only ids are kept; an unreleased label field
 * from an earlier build is ignored rather than read as display copy.
 */
export function parsePaletteRecentTargets(value: unknown): RecentPaletteTarget[] {
  if (!isRecord(value) || value['version'] !== 1 || !Array.isArray(value['targets'])) return [];
  const seen = new Set<string>();
  const targets: RecentPaletteTarget[] = [];
  for (const candidate of value['targets']) {
    if (!isTarget(candidate) || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    targets.push({ id: candidate.id });
    if (targets.length >= PALETTE_RECENT_TARGET_LIMIT) break;
  }
  return targets;
}

/** Most-recent-first, deduped by target id, capped at the recent limit. */
export function addRecentPaletteTarget(
  current: readonly RecentPaletteTarget[],
  target: RecentPaletteTarget,
  limit: number = PALETTE_RECENT_TARGET_LIMIT,
): RecentPaletteTarget[] {
  if (limit <= 0) return [];
  const withoutDuplicate = current.filter((candidate) => candidate.id !== target.id);
  return [{ id: target.id }, ...withoutDuplicate].slice(0, limit);
}

export function titleTargetMangaId(id: string): MangaId | undefined {
  for (const prefix of TITLE_TARGET_PREFIXES) {
    if (!id.startsWith(prefix)) continue;
    const raw = id.slice(prefix.length);
    return raw.length > 0 ? toMangaId(raw) : undefined;
  }
  return undefined;
}

/** Library title ids named by stored title targets, for the live library target lookup. */
export function titleTargetMangaIds(targets: readonly RecentPaletteTarget[]): MangaId[] {
  const ids = new Set<MangaId>();
  for (const target of targets) {
    const mangaId = titleTargetMangaId(target.id);
    if (mangaId !== undefined) ids.add(mangaId);
  }
  return [...ids];
}

/**
 * Recent rows are copies of live commands, so their option values must differ
 * from every source command still listed below them (the DS Command uses the
 * value as the DOM option id). The prefix keeps every flattened option unique;
 * the source id is recovered for history recording and handlers.
 */
const RECENT_TARGET_COMMAND_PREFIX = 'recent-target:';

export function recentTargetCommandId(sourceId: string): string {
  return `${RECENT_TARGET_COMMAND_PREFIX}${sourceId}`;
}

export function recentTargetSourceId(commandId: string): string {
  return commandId.startsWith(RECENT_TARGET_COMMAND_PREFIX)
    ? commandId.slice(RECENT_TARGET_COMMAND_PREFIX.length)
    : commandId;
}

/**
 * Resolves stored recent target ids against the live command list, using each
 * command's current label (already localized for the active locale). A target
 * whose command or underlying library item is gone is skipped; no label is
 * read from the persisted history.
 */
export function buildRecentTargetCommands(
  targets: readonly RecentPaletteTarget[],
  commands: readonly Command[],
): Command[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  const resolved: Command[] = [];
  for (const target of targets) {
    const command = byId.get(target.id);
    if (command === undefined) continue;
    resolved.push({
      ...command,
      id: recentTargetCommandId(command.id),
      section: 'Recent',
    });
  }
  return resolved;
}

/** Serialized writes per database handle so two quick invocations cannot drop one another. */
const writeLocks = new WeakMap<object, Promise<unknown>>();

function withWriteLock<T>(db: LocalDataHandle, work: () => Promise<T>): Promise<T> {
  const previous = writeLocks.get(db) ?? Promise.resolve();
  const next = previous.then(work, work);
  writeLocks.set(
    db,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

export async function readPaletteRecentTargets(
  db: LocalDataHandle,
): Promise<readonly RecentPaletteTarget[]> {
  const { getAppSetting } = await import('@/data/settings-repository');
  return parsePaletteRecentTargets(await getAppSetting(db, PALETTE_RECENT_TARGETS_KEY));
}

/** Records one invocation, returns the stored most-recent-first list. */
export function recordPaletteRecentTarget(
  db: LocalDataHandle,
  target: RecentPaletteTarget,
): Promise<readonly RecentPaletteTarget[]> {
  return withWriteLock(db, async () => {
    const { getAppSetting, upsertAppSetting } = await import('@/data/settings-repository');
    const current = parsePaletteRecentTargets(await getAppSetting(db, PALETTE_RECENT_TARGETS_KEY));
    const targets = addRecentPaletteTarget(current, target);
    const document: RecentPaletteTargetDocument = { version: 1, targets };
    await upsertAppSetting(db, PALETTE_RECENT_TARGETS_KEY, document);
    return targets;
  });
}
