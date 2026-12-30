import { compareLibraryCategories, type LibraryCategory } from '@app/shared';
import { activeLocale } from './runtime.js';

function createFormatters(locale: string) {
  return {
    date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }),
    /** Where the year does not fit and is clear anyway. */
    day: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'long' }),
    month: new Intl.DateTimeFormat(locale, { month: 'long' }),
    year: new Intl.DateTimeFormat(locale, { year: 'numeric' }),
    /** A day the server counted in UTC, without moving it to the day before. */
    dayOfYear: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }),
    timestamp: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    time: new Intl.DateTimeFormat(locale, { timeStyle: 'short' }),
    number: new Intl.NumberFormat(locale),
    /** "98.7K": a count whose exact value says nothing more. */
    compact: new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }),
    hours: new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'short' }),
    days: new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'short' }),
    score: new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
    relative: new Intl.RelativeTimeFormat(locale),
    /** "2 hr. ago", "now": for a line that must fit a phone. `narrow` reads "-2 h" in French. */
    relativeShort: new Intl.RelativeTimeFormat(locale, { style: 'short', numeric: 'auto' }),
    list: new Intl.ListFormat(locale),
    collator: new Intl.Collator(locale, { numeric: true }),
    plural: new Intl.PluralRules(locale),
  };
}

const cache = new Map<string, ReturnType<typeof createFormatters>>();

export function formatters(locale = activeLocale()) {
  const cached = cache.get(locale);
  if (cached) return cached;
  const next = createFormatters(locale);
  cache.set(locale, next);
  return next;
}

// The data host sorts deterministically. Apply the window's locale after IPC.
export function compareCategories(a: LibraryCategory, b: LibraryCategory) {
  return compareLibraryCategories(a, b, formatters().collator);
}
