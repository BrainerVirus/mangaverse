import { languageRank, normalizeChapterLanguage } from './language-tags.js';

/**
 * UI-independent grouping and reading navigation (proposal §5). A group key is
 * `(mapping, volume, display number, language)`; grouping alternate releases is
 * for presentation and unread counts and never discards storage rows. Continue
 * reading pins an exact release (the caller passes the stored chapter id); next
 * and previous prefer the same language and mapping before moving to the next
 * distinct eligible number.
 */
export interface ChapterGroupingKey {
  readonly providerMappingId?: string | undefined;
  readonly volume?: string | undefined;
  readonly index: number;
  readonly language?: string | undefined;
}

export interface ChapterGroupEntry extends ChapterGroupingKey {
  readonly id: string;
}

export interface ChapterReleaseGroup<T extends ChapterGroupEntry> {
  readonly key: string;
  readonly providerMappingId?: string;
  readonly volume?: string;
  readonly index: number;
  readonly language: string;
  readonly releases: readonly T[];
}

const GROUP_SEPARATOR = '\u0000';

/** Deterministic key for one display group; `und` is a real language, never empty. */
export function chapterGroupKey(chapter: ChapterGroupingKey): string {
  return [
    chapter.providerMappingId ?? '',
    chapter.volume ?? '',
    String(chapter.index),
    normalizeChapterLanguage(chapter.language),
  ].join(GROUP_SEPARATOR);
}

/** Groups alternate releases in first-seen order, preserving every row in its group. */
export function groupChapterReleases<T extends ChapterGroupEntry>(
  chapters: readonly T[],
): readonly ChapterReleaseGroup<T>[] {
  const groups = new Map<string, { group: ChapterReleaseGroup<T>; releases: T[] }>();
  for (const chapter of chapters) {
    const key = chapterGroupKey(chapter);
    const language = normalizeChapterLanguage(chapter.language);
    const existing = groups.get(key);
    if (existing !== undefined) {
      existing.releases.push(chapter);
      continue;
    }
    const releases: T[] = [chapter];
    groups.set(key, {
      releases,
      group: {
        key,
        index: chapter.index,
        language,
        releases,
        ...(chapter.providerMappingId !== undefined
          ? { providerMappingId: chapter.providerMappingId }
          : {}),
        ...(chapter.volume !== undefined ? { volume: chapter.volume } : {}),
      },
    });
  }
  return [...groups.values()].map(({ group, releases }) => ({
    ...group,
    releases: [...releases],
  }));
}

export type ChapterDirection = 'next' | 'previous';

export interface ChapterNavigationOptions {
  /** Restricts candidates to currently eligible releases (for example language-selected). */
  readonly isEligible?: (chapter: ChapterGroupEntry) => boolean;
  /** Which release of a number opens when the current language has none, first choice first. */
  readonly languageOrder?: readonly string[];
}

function compareId(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function nearestDistinctNumber<T extends ChapterGroupEntry>(
  current: T,
  candidates: readonly T[],
  direction: ChapterDirection,
  languageOrder: readonly string[],
): T | undefined {
  const next = direction === 'next';
  const rankOf = (chapter: T) =>
    languageRank(normalizeChapterLanguage(chapter.language), languageOrder);
  const ahead = candidates.filter((candidate) =>
    next ? candidate.index > current.index : candidate.index < current.index,
  );
  if (ahead.length === 0) return undefined;
  const ordered = [...ahead].sort((left, right) =>
    next
      ? left.index - right.index || rankOf(left) - rankOf(right) || compareId(left.id, right.id)
      : right.index - left.index || rankOf(left) - rankOf(right) || compareId(right.id, left.id),
  );
  return ordered[0];
}

/**
 * The adjacent chapter for a reader move. Candidates should exclude the current
 * chapter and already be limited to the active source; `isEligible` applies the
 * effective content selection. Same language wins over a nearer translation;
 * within that pool the same mapping/edition wins, then the nearest distinct
 * number. A same-number alternate release is never "next".
 */
export function selectAdjacentChapter<T extends ChapterGroupEntry>(
  current: T,
  candidates: readonly T[],
  direction: ChapterDirection,
  options: ChapterNavigationOptions = {},
): T | undefined {
  const next = direction === 'next';
  const eligible = candidates.filter(
    (candidate) =>
      candidate.id !== current.id &&
      (next ? candidate.index > current.index : candidate.index < current.index) &&
      (options.isEligible === undefined || options.isEligible(candidate)),
  );
  if (eligible.length === 0) return undefined;
  const currentLanguage = normalizeChapterLanguage(current.language);
  const sameLanguage = eligible.filter(
    (candidate) => normalizeChapterLanguage(candidate.language) === currentLanguage,
  );
  const languagePool = sameLanguage.length > 0 ? sameLanguage : eligible;
  const sameMapping = languagePool.filter(
    (candidate) => (candidate.providerMappingId ?? '') === (current.providerMappingId ?? ''),
  );
  const pool = sameMapping.length > 0 ? sameMapping : languagePool;
  return nearestDistinctNumber(current, pool, direction, options.languageOrder ?? []);
}

export function selectNextChapter<T extends ChapterGroupEntry>(
  current: T,
  candidates: readonly T[],
  options: ChapterNavigationOptions = {},
): T | undefined {
  return selectAdjacentChapter(current, candidates, 'next', options);
}

export function selectPreviousChapter<T extends ChapterGroupEntry>(
  current: T,
  candidates: readonly T[],
  options: ChapterNavigationOptions = {},
): T | undefined {
  return selectAdjacentChapter(current, candidates, 'previous', options);
}
