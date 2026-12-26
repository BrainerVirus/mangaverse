import { describe, expect, it } from 'vitest';
import { toChapterId, toMangaId, toProviderId } from '@app/shared';
import type { ReleaseEventListItem } from './release-events.js';
import type { LibraryUpdateItem } from './update-queue.js';
import {
  formatReleaseEventTime,
  groupReleaseEventsByDay,
  groupUpdateFailures,
  localCivilDateKey,
  selectNextNewEvent,
} from './updates-grouping.js';

function event(overrides: Partial<ReleaseEventListItem> = {}): ReleaseEventListItem {
  return {
    id: 'event-1',
    mangaId: toMangaId('manga-1'),
    chapterId: toChapterId('chapter-1'),
    providerId: toProviderId('prov-a'),
    detectedAt: '2026-12-17T12:00:00.000Z',
    mangaTitle: 'Title One',
    chapterTitle: 'Chapter 1',
    chapterIndex: 1,
    ...overrides,
  };
}

describe('release event day grouping', () => {
  it('groups by local civil date in the supplied time zone, newest day first', () => {
    const events = [
      event({ id: 'today-late', detectedAt: '2026-12-17T23:00:00.000Z' }),
      event({ id: 'today-early', detectedAt: '2026-12-17T01:00:00.000Z' }),
      event({ id: 'yesterday', detectedAt: '2026-12-16T20:00:00.000Z' }),
      event({ id: 'older', detectedAt: '2026-12-15T10:00:00.000Z' }),
    ];
    const groups = groupReleaseEventsByDay(events, {
      now: '2026-12-17T15:00:00.000Z',
      timeZone: 'UTC',
      locale: 'en',
    });
    expect(
      groups.map((group) => [group.key, group.kind, group.events.map((item) => item.id)]),
    ).toEqual([
      ['2026-12-17', 'today', ['today-late', 'today-early']],
      ['2026-12-16', 'yesterday', ['yesterday']],
      ['2026-12-15', 'date', ['older']],
    ]);
    expect(groups[2]?.dateLabel).toBe(
      new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(
        new Date('2026-12-15T10:00:00.000Z'),
      ),
    );
  });

  it('uses the local calendar date, not the UTC date, near midnight in another zone', () => {
    // 02:00Z on the 17th is still the 16th in Los Angeles (PST, UTC-8).
    expect(localCivilDateKey('2026-12-17T02:00:00.000Z', 'America/Los_Angeles')).toBe('2026-12-16');
    // ...and already the 17th in Tokyo (JST, UTC+9).
    expect(localCivilDateKey('2026-12-16T16:00:00.000Z', 'Asia/Tokyo')).toBe('2026-12-17');

    const events = [
      event({ id: 'la-evening', detectedAt: '2026-12-17T02:00:00.000Z' }),
      event({ id: 'la-morning', detectedAt: '2026-12-16T18:00:00.000Z' }),
      event({ id: 'la-yesterday', detectedAt: '2026-12-16T02:00:00.000Z' }),
    ];
    const groups = groupReleaseEventsByDay(events, {
      now: '2026-12-17T04:00:00.000Z',
      timeZone: 'America/Los_Angeles',
      locale: 'en',
    });
    expect(groups.map((group) => [group.key, group.kind])).toEqual([
      ['2026-12-16', 'today'],
      ['2026-12-15', 'yesterday'],
    ]);
    expect(groups[0]?.events.map((item) => item.id)).toEqual(['la-evening', 'la-morning']);
  });

  it('handles yesterday across a month and year boundary', () => {
    const groups = groupReleaseEventsByDay(
      [event({ id: 'nye', detectedAt: '2025-12-31T23:30:00.000Z' })],
      { now: '2026-01-01T12:00:00.000Z', timeZone: 'UTC' },
    );
    expect(groups[0]).toMatchObject({ key: '2025-12-31', kind: 'yesterday' });
  });

  it('formats row times in the grouping zone and locale', () => {
    expect(
      formatReleaseEventTime('2026-12-17T15:05:00.000Z', {
        timeZone: 'UTC',
        locale: 'en',
      }),
    ).toBe(
      new Intl.DateTimeFormat('en', { timeStyle: 'short', timeZone: 'UTC' }).format(
        new Date('2026-12-17T15:05:00.000Z'),
      ),
    );
    expect(formatReleaseEventTime('bad', { timeZone: 'UTC' })).toBe('bad');
  });
});

describe('selectNextNewEvent', () => {
  it('picks the earliest-detected unseen active event, breaking ties by lowest chapter index', () => {
    const events = [
      event({
        id: 'seen-early',
        detectedAt: '2026-12-15T00:00:00.000Z',
        seenAt: '2026-12-15T01:00:00.000Z',
      }),
      event({ id: 'later', detectedAt: '2026-12-16T00:00:00.000Z', chapterIndex: 1 }),
      event({ id: 'same-check-ch3', detectedAt: '2026-12-15T00:00:00.000Z', chapterIndex: 3 }),
      event({ id: 'same-check-ch2', detectedAt: '2026-12-15T00:00:00.000Z', chapterIndex: 2 }),
    ];
    expect(selectNextNewEvent(events)?.id).toBe('same-check-ch2');
  });

  it('picks between translations of the same chapter by language preference rather than event id', () => {
    const events = [
      event({
        id: 'event-a',
        detectedAt: '2026-12-15T00:00:00.000Z',
        chapterIndex: 2,
        chapterLanguage: 'fr',
      }),
      event({
        id: 'event-b',
        detectedAt: '2026-12-15T00:00:00.000Z',
        chapterIndex: 2,
        chapterLanguage: 'es',
      }),
      event({
        id: 'event-c',
        detectedAt: '2026-12-15T00:00:00.000Z',
        chapterIndex: 2,
        chapterLanguage: 'en',
      }),
    ];
    // Without language preference, event-a wins alphabetically; with preference ['es', 'en'],
    // the Spanish translation wins despite sorting after event-a by id.
    expect(selectNextNewEvent(events, ['es', 'en'])?.id).toBe('event-b');
    expect(selectNextNewEvent(events, ['ja', 'en'])?.id).toBe('event-c');
    // When two events share the same preferred language, event id breaks the tie deterministically.
    expect(
      selectNextNewEvent(
        [
          event({ id: 'event-z', chapterIndex: 2, chapterLanguage: 'es' }),
          event({ id: 'event-a', chapterIndex: 2, chapterLanguage: 'es' }),
        ],
        ['es'],
      )?.id,
    ).toBe('event-a');
  });

  it('returns undefined when only seen or dismissed events remain, and ignores dismissed ones', () => {
    expect(
      selectNextNewEvent([
        event({ id: 'seen', seenAt: '2026-12-17T01:00:00.000Z' }),
        event({ id: 'dismissed', dismissedAt: '2026-12-17T01:00:00.000Z' }),
      ]),
    ).toBeUndefined();
  });
});

describe('groupUpdateFailures', () => {
  const item = (overrides: Partial<LibraryUpdateItem>): LibraryUpdateItem => ({
    entryId: 'entry-1' as LibraryUpdateItem['entryId'],
    mangaId: 'manga-1' as LibraryUpdateItem['mangaId'],
    title: 'Title One',
    status: 'failed',
    newChapterCount: 0,
    updatedChapterCount: 0,
    unreadCount: 0,
    ...overrides,
  });

  it('groups failed and skipped items per provider and ignores completed titles', () => {
    const groups = groupUpdateFailures([
      item({
        entryId: 'e1' as LibraryUpdateItem['entryId'],
        providerId: 'prov-b' as never,
        title: 'Beta',
      }),
      item({
        entryId: 'e2' as LibraryUpdateItem['entryId'],
        providerId: 'prov-a' as never,
        title: 'Alpha',
        reason: 'Timeout',
      }),
      item({
        entryId: 'e3' as LibraryUpdateItem['entryId'],
        providerId: 'prov-a' as never,
        title: 'Alpha 2',
        status: 'skipped',
        reason: 'Provider unavailable',
      }),
      item({
        entryId: 'e4' as LibraryUpdateItem['entryId'],
        providerId: 'prov-a' as never,
        status: 'done',
      }),
      item({ entryId: 'e5' as LibraryUpdateItem['entryId'], title: 'No source' }),
    ]);
    expect(
      groups.map((group) => [group.providerId, group.items.map((entry) => entry.title)]),
    ).toEqual([
      ['prov-a', ['Alpha', 'Alpha 2']],
      ['prov-b', ['Beta']],
      [undefined, ['No source']],
    ]);
  });
});
