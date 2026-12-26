import {
  languageRank,
  normalizeChapterLanguage,
  resolveReadingRecapTimeZone,
  type ProviderId,
} from '@app/shared';
import type { ReleaseEventListItem } from './release-events.js';
import type { LibraryUpdateItem } from './update-queue.js';

type ReleaseDayKind = 'today' | 'yesterday' | 'date';

export interface ReleaseDayGroup {
  /** Local civil date key `YYYY-MM-DD` in the grouping time zone. */
  readonly key: string;
  readonly kind: ReleaseDayKind;
  /** Localized medium date for `kind: 'date'`; Today/Yesterday are localized by the page. */
  readonly dateLabel?: string;
  readonly events: readonly ReleaseEventListItem[];
}

interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const MS_PER_DAY = 86_400_000;

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

const zoneFormatterCache = new Map<string, Intl.DateTimeFormat>();
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const timeFormatterCache = new Map<string, Intl.DateTimeFormat>();

function createZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = zoneFormatterCache.get(timeZone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  zoneFormatterCache.set(timeZone, formatter);
  return formatter;
}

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

function zonedCivilDate(
  instant: Date | string,
  formatter: Intl.DateTimeFormat,
): CivilDate | undefined {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (!Number.isFinite(date.getTime())) return undefined;
  let year = 0;
  let month = 0;
  let day = 0;
  for (const part of formatter.formatToParts(date)) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
  }
  return { year, month, day };
}

function civilDateKey(date: CivilDate): string {
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

function previousCivilDateKey(key: string): string {
  const [year, month, day] = key.split('-').map((part) => Number(part));
  if (year === undefined || month === undefined || day === undefined) return '';
  const shifted = new Date(Date.UTC(year, month - 1, day) - MS_PER_DAY);
  return civilDateKey({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  });
}

/** The local civil date key (`YYYY-MM-DD`) of an instant in the given IANA time zone. */
export function localCivilDateKey(instant: Date | string, timeZone: string): string {
  const date = zonedCivilDate(instant, createZoneFormatter(timeZone));
  return date === undefined ? '' : civilDateKey(date);
}

export interface GroupReleaseEventsOptions {
  readonly now?: Date | string | undefined;
  readonly timeZone?: string | undefined;
  readonly locale?: string | undefined;
}

/**
 * Groups active events by local calendar day in `timeZone` (the runtime zone by
 * default), newest day first, preserving the repository's order inside a day.
 * Today and Yesterday are returned as kinds so the page localizes them; other
 * days carry a medium date formatted in `locale` and the same time zone.
 */
export function groupReleaseEventsByDay(
  events: readonly ReleaseEventListItem[],
  options: GroupReleaseEventsOptions = {},
): ReleaseDayGroup[] {
  const timeZone = resolveReadingRecapTimeZone(options.timeZone);
  const locale = options.locale ?? 'en';
  const now = options.now ?? new Date();
  const todayKey = localCivilDateKey(now, timeZone);
  const yesterdayKey = previousCivilDateKey(todayKey);
  const labelFormatter = dateFormatter(locale, timeZone);

  const groups = new Map<string, ReleaseEventListItem[]>();
  for (const event of events) {
    const key = localCivilDateKey(event.detectedAt, timeZone) || 'unknown';
    const existing = groups.get(key);
    if (existing === undefined) groups.set(key, [event]);
    else existing.push(event);
  }

  return [...groups.entries()]
    .sort(([left], [right]) => (left < right ? 1 : left > right ? -1 : 0))
    .map(([key, groupedEvents]) => {
      const first = groupedEvents[0];
      if (key === todayKey) return { key, kind: 'today' as const, events: groupedEvents };
      if (key === yesterdayKey) {
        return { key, kind: 'yesterday' as const, events: groupedEvents };
      }
      const dateLabel =
        first === undefined || key === 'unknown'
          ? key
          : labelFormatter.format(new Date(first.detectedAt));
      return { key, kind: 'date' as const, dateLabel, events: groupedEvents };
    });
}

/** Localized short time of day for an event row, in the grouping time zone. */
export function formatReleaseEventTime(
  instant: string,
  options: { readonly timeZone?: string; readonly locale?: string } = {},
): string {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return instant;
  const timeZone = resolveReadingRecapTimeZone(options.timeZone);
  const locale = options.locale ?? 'en';
  return timeFormatter(locale, timeZone).format(date);
}

/**
 * "Read next new": the earliest-detected unseen active event (FIFO backlog),
 * with same-check ties broken by the lowest chapter index, then language
 * preference (when provided), and finally event id.
 * Returns undefined when no unseen active event remains.
 */
export function selectNextNewEvent(
  events: readonly ReleaseEventListItem[],
  languages: readonly string[] = [],
): ReleaseEventListItem | undefined {
  const candidates = events.filter(
    (event) => event.seenAt === undefined && event.dismissedAt === undefined,
  );
  const rankOf = (event: ReleaseEventListItem) =>
    languageRank(normalizeChapterLanguage(event.chapterLanguage), languages);
  candidates.sort((left, right) => {
    const leftTime = Date.parse(left.detectedAt);
    const rightTime = Date.parse(right.detectedAt);
    if (leftTime !== rightTime) return leftTime - rightTime;
    if (left.chapterIndex !== right.chapterIndex) return left.chapterIndex - right.chapterIndex;
    if (languages.length > 0) {
      const leftRank = rankOf(left);
      const rightRank = rankOf(right);
      if (leftRank !== rightRank) return leftRank - rightRank;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  return candidates[0];
}

export interface ReleaseEventFailureGroup {
  readonly providerId?: ProviderId;
  readonly items: readonly LibraryUpdateItem[];
}

/** Failed and skipped update-check items grouped by provider, failed providers first. */
export function groupUpdateFailures(
  items: readonly LibraryUpdateItem[],
): ReleaseEventFailureGroup[] {
  const groups = new Map<string, { providerId?: ProviderId; items: LibraryUpdateItem[] }>();
  for (const item of items) {
    if (item.status !== 'failed' && item.status !== 'skipped') continue;
    const key = item.providerId ?? '';
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, {
        ...(item.providerId === undefined ? {} : { providerId: item.providerId }),
        items: [item],
      });
    } else {
      existing.items.push(item);
    }
  }
  return [...groups.entries()]
    .sort(([left], [right]) => {
      if (left === right) return 0;
      if (left === '') return 1;
      if (right === '') return -1;
      return left < right ? -1 : 1;
    })
    .map(([, group]) => group);
}
