import { describe, expect, it } from 'vitest';
import { toChapterId, toMangaId } from '@app/shared';
import { hasLibraryResume, libraryResumeWins, progressOrderingWins } from '../progress-ordering.js';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { chapterReadState, libraryEntries, mangaIdentities } from '../schema.js';
import {
  acceptChapterReadState,
  acceptLibraryResumeMetadata,
  getChapterReadStateOrdering,
  getLibraryResumeOrdering,
} from './progress-ordering.js';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:00:01.000Z';

describe('progressOrderingWins', () => {
  const base = { timestamp: T0, pageIndex: 5, readPercent: 40, completed: false };

  it('a newer timestamp always wins, an older one never does', () => {
    expect(progressOrderingWins({ ...base, timestamp: T1 }, base)).toBe(true);
    expect(progressOrderingWins({ ...base, timestamp: '2025-12-31T23:59:59.000Z' }, base)).toBe(
      false,
    );
    // Even a backwards page move wins when the event is newer.
    expect(
      progressOrderingWins({ ...base, timestamp: T1, pageIndex: 0, readPercent: 0 }, base),
    ).toBe(true);
  });

  it('at equal timestamps the furthest page wins', () => {
    expect(progressOrderingWins({ ...base, pageIndex: 6 }, base)).toBe(true);
    expect(progressOrderingWins({ ...base, pageIndex: 4 }, base)).toBe(false);
  });

  it('at equal timestamps and pages the higher percent wins', () => {
    expect(progressOrderingWins({ ...base, readPercent: 41 }, base)).toBe(true);
    expect(progressOrderingWins({ ...base, readPercent: 39 }, base)).toBe(false);
  });

  it('completion only breaks an otherwise exact tie', () => {
    expect(progressOrderingWins({ ...base, completed: true }, base)).toBe(true);
    expect(progressOrderingWins(base, { ...base, completed: true })).toBe(false);
    expect(progressOrderingWins(base, base)).toBe(false);
    expect(progressOrderingWins({ ...base, completed: true }, { ...base, completed: true })).toBe(
      false,
    );
  });
});

describe('libraryResumeWins', () => {
  it('a missing existing timestamp always accepts the incoming event', () => {
    for (const timestamp of [null, undefined, ''] as const) {
      expect(
        libraryResumeWins({ timestamp: T0, readPercent: 0 }, { timestamp, readPercent: 90 }),
      ).toBe(true);
    }
  });

  it('a newer timestamp wins and an older one loses regardless of percent', () => {
    const existing = { timestamp: T0, readPercent: 90 };
    expect(libraryResumeWins({ timestamp: T1, readPercent: 0 }, existing)).toBe(true);
    expect(
      libraryResumeWins({ timestamp: '2025-01-01T00:00:00.000Z', readPercent: 100 }, existing),
    ).toBe(false);
  });

  it('at equal timestamps only a higher percent wins, with null treated as -1', () => {
    expect(
      libraryResumeWins({ timestamp: T0, readPercent: 50 }, { timestamp: T0, readPercent: 49 }),
    ).toBe(true);
    expect(
      libraryResumeWins({ timestamp: T0, readPercent: 49 }, { timestamp: T0, readPercent: 50 }),
    ).toBe(false);
    expect(
      libraryResumeWins({ timestamp: T0, readPercent: 0 }, { timestamp: T0, readPercent: null }),
    ).toBe(true);
    expect(
      libraryResumeWins(
        { timestamp: T0, readPercent: -1 },
        { timestamp: T0, readPercent: undefined },
      ),
    ).toBe(false);
  });
});

describe('hasLibraryResume', () => {
  it('keys on the presence of a last-read chapter id', () => {
    expect(hasLibraryResume({ lastReadChapterId: 'ch-1' })).toBe(true);
    expect(hasLibraryResume({ lastReadChapterId: null })).toBe(false);
    expect(hasLibraryResume({ lastReadChapterId: undefined })).toBe(false);
  });
});

describe('acceptChapterReadState', () => {
  const incoming = { timestamp: T1, pageIndex: 1, readPercent: 10, completed: false };

  it('accepts when nothing is stored yet, whatever the stored timestamp sentinel', () => {
    expect(acceptChapterReadState(undefined, incoming)).toBe(true);
    for (const updatedAt of [null, undefined, ''] as const) {
      expect(
        acceptChapterReadState(
          { updatedAt, lastPageIndex: 99, readPercent: 99, completed: true },
          incoming,
        ),
      ).toBe(true);
    }
  });

  it('delegates to the ordering policy against the stored row', () => {
    const stored = { updatedAt: T0, lastPageIndex: 5, readPercent: 40, completed: false };
    expect(acceptChapterReadState(stored, incoming)).toBe(true);
    expect(
      acceptChapterReadState(stored, { ...incoming, timestamp: '2025-12-31T00:00:00.000Z' }),
    ).toBe(false);
    // Same millisecond and page: the stale lower percent must not roll progress back.
    expect(
      acceptChapterReadState(stored, {
        timestamp: T0,
        pageIndex: 5,
        readPercent: 39,
        completed: false,
      }),
    ).toBe(false);
  });
});

describe('acceptLibraryResumeMetadata', () => {
  const incoming = { timestamp: T1, readPercent: 10 };

  it('accepts when there is no entry or no resume metadata yet', () => {
    expect(acceptLibraryResumeMetadata(undefined, incoming)).toBe(true);
    // A library mutation timestamp must not reject the first progress write.
    expect(
      acceptLibraryResumeMetadata(
        { updatedAt: '2027-01-01T00:00:00.000Z', lastReadChapterId: null, progressPercent: 99 },
        incoming,
      ),
    ).toBe(true);
    expect(
      acceptLibraryResumeMetadata(
        { updatedAt: T0, lastReadChapterId: undefined, progressPercent: null },
        incoming,
      ),
    ).toBe(true);
  });

  it('once resume metadata exists, the ordering policy decides', () => {
    const stored = { updatedAt: T0, lastReadChapterId: 'ch-1', progressPercent: 80 };
    expect(acceptLibraryResumeMetadata(stored, incoming)).toBe(true);
    expect(
      acceptLibraryResumeMetadata(stored, {
        timestamp: '2025-12-31T00:00:00.000Z',
        readPercent: 100,
      }),
    ).toBe(false);
    expect(acceptLibraryResumeMetadata(stored, { timestamp: T0, readPercent: 81 })).toBe(true);
    expect(acceptLibraryResumeMetadata(stored, { timestamp: T0, readPercent: 79 })).toBe(false);
  });
});

describe('ordering reads over the database', () => {
  it('returns undefined for missing rows and the stored fields for present ones', async () => {
    const { db } = await createSqlJsHarness();
    const mangaId = toMangaId('manga-ordering');
    const chapterId = toChapterId('chapter-ordering');

    expect(await getChapterReadStateOrdering(db, chapterId)).toBeUndefined();
    expect(await getLibraryResumeOrdering(db, mangaId)).toBeUndefined();

    db.insert(mangaIdentities)
      .values({
        id: mangaId,
        canonicalTitle: 'Ordering',
        status: 'ongoing',
        contentRating: 'safe',
        defaultProviderMappingId: 'mapping-1',
      })
      .run();
    db.insert(libraryEntries)
      .values({
        id: 'entry-ordering',
        mangaId,
        status: 'reading',
        lastReadChapterId: chapterId,
        progressPercent: 42,
        updatedAt: T1,
      })
      .run();
    db.insert(chapterReadState)
      .values({
        chapterId,
        mangaId,
        providerMappingId: 'mapping-1',
        readPercent: 42,
        lastPageIndex: 7,
        completed: false,
        startedAt: T0,
        updatedAt: T1,
      })
      .run();

    expect(await getChapterReadStateOrdering(db, chapterId)).toEqual({
      updatedAt: T1,
      startedAt: T0,
      lastPageIndex: 7,
      readPercent: 42,
      completed: false,
    });
    expect(await getLibraryResumeOrdering(db, mangaId)).toEqual({
      updatedAt: T1,
      lastReadChapterId: chapterId,
      progressPercent: 42,
    });
  });
});
