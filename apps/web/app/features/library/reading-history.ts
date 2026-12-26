import type { LocalDataHandle } from '@/data/local-data-handle';
import type {
  ClearReadingHistoryInput,
  DeleteReadingHistoryResult,
  ReadingHistoryListItem,
  ReadingHistoryQuery,
  ReadingHistoryQueryResult,
} from '@/data/library-repository';
import { readingHistoryDayKey, resolveReadingRecapTimeZone } from '@app/shared';

export type {
  ClearReadingHistoryInput,
  DeleteReadingHistoryResult,
  ReadingHistoryListItem,
  ReadingHistoryQuery,
  ReadingHistoryQueryResult,
};

export const READING_HISTORY_PAGE_SIZE = 100;

type HistoryDayKind = 'today' | 'yesterday' | 'date';

export interface ReadingHistoryDayGroup {
  /** Local civil date key `YYYY-MM-DD` in the grouping time zone. */
  readonly key: string;
  readonly kind: HistoryDayKind;
  /** Localized medium date for `kind: 'date'`; Today/Yesterday are localized by the page. */
  readonly dateLabel?: string;
  readonly items: readonly ReadingHistoryListItem[];
}

const MS_PER_DAY = 86_400_000;
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const timeFormatterCache = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(locale: string, timeZone: string): Intl.DateTimeFormat {
  const key = `${locale}\u0000${timeZone}`;
  const cached = dateFormatterCache.get(key);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone });
  dateFormatterCache.set(key, formatter);
  return formatter;
}

function timeFormatter(locale: string, timeZone: string): Intl.DateTimeFormat {
  const key = `${locale}\u0000${timeZone}`;
  const cached = timeFormatterCache.get(key);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone });
  timeFormatterCache.set(key, formatter);
  return formatter;
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function previousCivilDateKey(key: string): string {
  const [year, month, day] = key.split('-').map((part) => Number(part));
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day)
  ) {
    return '';
  }
  const shifted = new Date(Date.UTC(year, month - 1, day) - MS_PER_DAY);
  return `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1, 2)}-${pad(shifted.getUTCDate(), 2)}`;
}

export interface GroupReadingHistoryOptions {
  readonly now?: Date | string | undefined;
  readonly timeZone?: string | undefined;
  readonly locale?: string | undefined;
}

/**
 * Groups chronological reading history entries by local civil day in `timeZone`,
 * newest day first, preserving the repository's newest-first order inside each day.
 */
export function groupReadingHistoryByDay(
  items: readonly ReadingHistoryListItem[],
  options: GroupReadingHistoryOptions = {},
): ReadingHistoryDayGroup[] {
  const timeZone = resolveReadingRecapTimeZone(options.timeZone);
  const locale = options.locale ?? 'en';
  const now = options.now ?? new Date();
  const todayKey = readingHistoryDayKey(now, timeZone);
  const yesterdayKey = previousCivilDateKey(todayKey);
  const labelFormatter = dateFormatter(locale, timeZone);

  const groups = new Map<string, ReadingHistoryListItem[]>();
  for (const item of items) {
    const key = readingHistoryDayKey(item.readAt, timeZone) || 'unknown';
    const existing = groups.get(key);
    if (existing === undefined) groups.set(key, [item]);
    else existing.push(item);
  }

  return [...groups.entries()]
    .sort(([left], [right]) => (left < right ? 1 : left > right ? -1 : 0))
    .map(([key, groupedItems]) => {
      const first = groupedItems[0];
      if (key === todayKey) return { key, kind: 'today' as const, items: groupedItems };
      if (key === yesterdayKey) return { key, kind: 'yesterday' as const, items: groupedItems };
      const dateLabel =
        first === undefined || key === 'unknown'
          ? key
          : labelFormatter.format(new Date(first.readAt));
      return { key, kind: 'date' as const, dateLabel, items: groupedItems };
    });
}

/** Localized short time of day for a reading-history entry in the grouping time zone. */
export function formatReadingHistoryTime(
  instant: string,
  options: { readonly timeZone?: string; readonly locale?: string } = {},
): string {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return instant;
  const timeZone = resolveReadingRecapTimeZone(options.timeZone);
  const locale = options.locale ?? 'en';
  return timeFormatter(locale, timeZone).format(date);
}

/** Chronological local reading history, enriched with title, cover and chapter info. */
export async function fetchReadingHistory(
  db: LocalDataHandle,
  input: ReadingHistoryQuery = {},
): Promise<ReadingHistoryQueryResult> {
  const { queryReadingHistory } = await import('@/data/library-repository');
  return queryReadingHistory(db, input);
}

/** Removes specific reading-history row ids without altering chapter progress or library state. */
export async function removeReadingHistoryEntries(
  db: LocalDataHandle,
  ids: readonly string[],
): Promise<DeleteReadingHistoryResult> {
  const { deleteReadingHistoryEntries } = await import('@/data/library-repository');
  return deleteReadingHistoryEntries(db, ids);
}

/** Clears reading history for a chosen period without altering chapter progress or library state. */
export async function clearReadingHistoryRange(
  db: LocalDataHandle,
  input: ClearReadingHistoryInput,
): Promise<DeleteReadingHistoryResult> {
  const { clearReadingHistory } = await import('@/data/library-repository');
  return clearReadingHistory(db, input);
}
