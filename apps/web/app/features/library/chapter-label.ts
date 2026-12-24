import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { formatters } from '@/i18n/formatters';
import { chapterTitleParts } from './chapter-rows.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Past this a count of days says less than the date. */
const MAX_AGE_DAYS = 30;

/** "Capítulo 12" in the app's language, then the chapter's own name when it has one. */
export function chapterLabel(title: string, i18n: I18n): string {
  const { number, name } = chapterTitleParts(title);
  if (number === undefined) return title;
  const label = i18n._(
    msg({
      id: 'chapters.numbered',
      comment: 'A chapter by its number, in the chapter list and the last read fact.',
      message: `Chapter ${number}`,
    }),
  );
  return name === undefined ? label : `${label} · ${name}`;
}

/** "3 d" while a chapter is recent, then its date. */
export function chapterAgeLabel(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  const age = now - date.getTime();
  if (Number.isNaN(age)) return iso;
  if (age < 0 || age >= MAX_AGE_DAYS * DAY_MS) return formatters().date.format(date);
  return age < DAY_MS
    ? formatters().hours.format(Math.max(1, Math.floor(age / HOUR_MS)))
    : formatters().days.format(Math.floor(age / DAY_MS));
}
