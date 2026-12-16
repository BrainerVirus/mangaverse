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

const TITLE_TARGET_PREFIXES = [LIBRARY_TITLE_TARGET_PREFIX, RECENT_MANGA_TARGET_PREFIX] as const;

export interface RecentPaletteTarget {
  readonly id: string;
  readonly label: string;
}

interface RecentPaletteTargetDocument {
  readonly version: 1;
  readonly targets: readonly RecentPaletteTarget[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTarget(value: unknown): value is RecentPaletteTarget {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    value['id'].length > 0 &&
    typeof value['label'] === 'string' &&
    value['label'].length > 0
  );
}

/** Tolerant read: a malformed document reads as empty, unknown entries are dropped, and the cap holds. */
export function parsePaletteRecentTargets(value: unknown): RecentPaletteTarget[] {
  if (!isRecord(value) || value['version'] !== 1 || !Array.isArray(value['targets'])) return [];
  const seen = new Set<string>();
  const targets: RecentPaletteTarget[] = [];
  for (const candidate of value['targets']) {
    if (!isTarget(candidate) || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    targets.push({ id: candidate.id, label: candidate.label });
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
  return [{ id: target.id, label: target.label }, ...withoutDuplicate].slice(0, limit);
}

export function titleTargetMangaId(id: string): MangaId | undefined {
  for (const prefix of TITLE_TARGET_PREFIXES) {
    if (!id.startsWith(prefix)) continue;
    const raw = id.slice(prefix.length);
    return raw.length > 0 ? toMangaId(raw) : undefined;
  }
  return undefined;
}

/** Library title ids named by stored title targets, for the stale-title membership check. */
export function titleTargetMangaIds(targets: readonly RecentPaletteTarget[]): MangaId[] {
  const ids = new Set<MangaId>();
  for (const target of targets) {
    const mangaId = titleTargetMangaId(target.id);
    if (mangaId !== undefined) ids.add(mangaId);
  }
  return [...ids];
}

/**
 * Resolves stored recent targets against what still exists:
 * - a title target is kept only while its library entry exists (removed titles skip);
 * - any other target is kept only while its command is currently offered (for example a
 *   static navigation/action command still exists, a removed provider does not);
 * - the stored label is shown so the history reads as the user invoked it.
 */
export function buildRecentTargetCommands(
  targets: readonly RecentPaletteTarget[],
  commands: readonly Command[],
  existingTitleIds: ReadonlySet<MangaId> | undefined,
  openManga: (mangaId: MangaId) => void,
): Command[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  const resolved: Command[] = [];
  for (const target of targets) {
    const mangaId = titleTargetMangaId(target.id);
    if (mangaId !== undefined) {
      if (existingTitleIds?.has(mangaId) !== true) continue;
      resolved.push({
        id: target.id,
        label: target.label,
        section: 'Recent',
        keywords: ['recent', 'open', 'title', 'library'],
        handler: () => openManga(mangaId),
      });
      continue;
    }
    const command = byId.get(target.id);
    if (command === undefined) continue;
    resolved.push({ ...command, label: target.label, section: 'Recent' });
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
