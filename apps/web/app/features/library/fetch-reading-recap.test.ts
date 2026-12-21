// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '@/data/testing';
import { fetchReadingRecap } from './fetch-reading-recap.js';

describe('fetchReadingRecap', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the period stats through the local library port', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T12:00:00.000Z'));

    const { db, raw } = await createSqlJsHarness();
    raw.run(
      `INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
       VALUES ('m-1', 'Recap Title', 'ongoing', 'safe', 0, 'map-1')`,
    );
    raw.run(
      `INSERT INTO reading_history (id, manga_id, chapter_id, read_at, provider_mapping_id)
       VALUES ('h-1', 'm-1', 'ch-1', '2026-12-15T10:00:00.000Z', NULL),
              ('h-2', 'm-1', 'ch-1', '2026-12-15T10:01:00.000Z', NULL),
              ('h-3', 'm-1', 'ch-2', '2026-12-16T10:00:00.000Z', NULL)`,
    );

    const recap = await fetchReadingRecap(db, { period: 'week', timeZone: 'UTC' });
    expect(recap).toMatchObject({
      period: 'week',
      timeZone: 'UTC',
      chaptersRead: 2,
      seriesRead: 1,
      newTitles: 0,
    });
    raw.close();
  });
});
