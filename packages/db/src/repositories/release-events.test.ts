import { describe, expect, it } from 'vitest';
import { SYNC_COLLECTIONS } from '@app/shared';
import { SYNCED_TABLES } from '../data-host-protocol.js';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import {
  countUnseenReleaseEvents,
  dismissReleaseEvent,
  ensureReleaseBaseline,
  getReleaseBaseline,
  listActiveReleaseEvents,
  listReleaseBaselines,
  listReleaseEvents,
  markReleaseEventsSeen,
  pruneReleaseEvents,
  recordReleaseEvents,
} from './release-events.js';
import { countPendingOutbox } from '../sync/account.js';
import { setSyncSession } from '../sync/local-state.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

function seedTitle(raw: SqlJsHarness['raw'], id: string, title: string): void {
  raw.run(
    `INSERT INTO manga_identities
      (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
     VALUES (?, ?, 'ongoing', 'safe', 0, ?)`,
    [id, title, `map-${id}`],
  );
  raw.run(
    `INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
     VALUES (?, ?, 'prov-a', ?)`,
    [`map-${id}`, id, `remote-${id}`],
  );
}

function seedChapter(
  raw: SqlJsHarness['raw'],
  id: string,
  mangaId: string,
  index: number,
  title = `Chapter ${index}`,
  providerId = 'prov-a',
): void {
  raw.run(
    `INSERT INTO chapters
      (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, release_id, title, chapter_index)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, mangaId, `map-${mangaId}`, providerId, `rel-${id}`, `rel-${id}`, title, index],
  );
}

function seedEvent(
  raw: SqlJsHarness['raw'],
  input: {
    readonly id: string;
    readonly mangaId: string;
    readonly chapterId: string;
    readonly detectedAt: string;
    readonly seenAt?: string;
    readonly dismissedAt?: string;
  },
): void {
  raw.run(
    `INSERT INTO release_events
      (id, manga_id, chapter_id, provider_id, detected_at, seen_at, dismissed_at)
     VALUES (?, ?, ?, 'prov-a', ?, ?, ?)`,
    [
      input.id,
      input.mangaId,
      input.chapterId,
      input.detectedAt,
      input.seenAt ?? null,
      input.dismissedAt ?? null,
    ],
  );
}

async function seedBasic() {
  const harness = await createSqlJsHarness();
  seedTitle(harness.raw, 'manga-a', 'Alpha');
  seedTitle(harness.raw, 'manga-b', 'Beta');
  seedChapter(harness.raw, 'c-a1', 'manga-a', 1, 'Chapter 1');
  seedChapter(harness.raw, 'c-a2', 'manga-a', 2, 'Chapter 2');
  seedChapter(harness.raw, 'c-a3', 'manga-a', 3, 'Chapter 3');
  seedChapter(harness.raw, 'c-b1', 'manga-b', 1, 'Chapter 1');
  return harness;
}

describe('release events repository', () => {
  it('answers empty lists, zero counts and unchanged updates on an empty database', async () => {
    const { db } = await createSqlJsHarness();
    expect(await listReleaseEvents(db)).toEqual([]);
    expect(await listActiveReleaseEvents(db)).toEqual([]);
    expect(await countUnseenReleaseEvents(db)).toBe(0);
    expect(await markReleaseEventsSeen(db, {})).toEqual({ ok: true, value: { updated: 0 } });
    expect(await markReleaseEventsSeen(db, { eventIds: [] })).toEqual({
      ok: true,
      value: { updated: 0 },
    });
    expect(await pruneReleaseEvents(db, { now: '2026-12-17T00:00:00.000Z' })).toEqual({
      pruned: 0,
    });
    expect(await dismissReleaseEvent(db, 'missing')).toMatchObject({
      ok: false,
      error: { code: 'db.release_events.missing' },
    });
  });

  it('records new chapters idempotently and lists active events joined with title and chapter', async () => {
    const { db, raw } = await seedBasic();
    const first = await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-a1', 'c-a2', 'c-a1', 'c-b1'],
      providerId: 'prov-a',
      detectedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(first).toEqual({ ok: true, value: { recorded: 2 } });

    // Re-checking the same releases keeps the original event and timestamps.
    const second = await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-a1', 'c-a2'],
      providerId: 'prov-a',
      detectedAt: '2026-12-17T10:00:00.000Z',
    });
    expect(second).toEqual({ ok: true, value: { recorded: 0 } });

    const active = await listActiveReleaseEvents(db);
    expect(active).toHaveLength(2);
    expect(active.map((event) => event.chapterId)).toEqual(['c-a1', 'c-a2']);
    expect(active[0]).toMatchObject({
      mangaId: 'manga-a',
      mangaTitle: 'Alpha',
      chapterTitle: 'Chapter 1',
      chapterIndex: 1,
      providerId: 'prov-a',
      detectedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(active[0]?.seenAt).toBeUndefined();
    expect(active[0]?.dismissedAt).toBeUndefined();
    expect(await countUnseenReleaseEvents(db)).toBe(2);

    // A chapter from another title is never attached to this manga.
    expect(
      await recordReleaseEvents(db, {
        mangaId: 'manga-a',
        chapterIds: ['c-b1'],
        detectedAt: '2026-12-16T10:00:00.000Z',
      }),
    ).toEqual({ ok: true, value: { recorded: 0 } });

    // Without an explicit provider, the chapter's provider id is used.
    await recordReleaseEvents(db, {
      mangaId: 'manga-b',
      chapterIds: ['c-b1'],
      detectedAt: '2026-12-16T11:00:00.000Z',
    });
    const beta = (await listActiveReleaseEvents(db)).find((event) => event.chapterId === 'c-b1');
    expect(beta).toMatchObject({ mangaTitle: 'Beta', providerId: 'prov-a' });

    expect(
      await recordReleaseEvents(db, {
        mangaId: 'manga-a',
        chapterIds: ['c-a3'],
        detectedAt: 'not-a-date',
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.release_events.invalid_instant' } });
    expect(
      await recordReleaseEvents(db, {
        mangaId: 'manga-a',
        chapterIds: [],
        detectedAt: '2026-12-16T10:00:00.000Z',
      }),
    ).toEqual({ ok: true, value: { recorded: 0 } });
    expect(raw.exec('SELECT COUNT(*) FROM release_events')[0]?.values[0]?.[0]).toBe(3);
  });

  it('marks events seen by id or all active events and keeps dismissed events untouched', async () => {
    const { db, raw } = await seedBasic();
    await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-a1', 'c-a2', 'c-a3'],
      detectedAt: '2026-12-16T10:00:00.000Z',
    });
    const events = await listActiveReleaseEvents(db);
    const [first, second, third] = events.map((event) => event.id);
    if (first === undefined || second === undefined || third === undefined) throw new Error('seed');
    expect(await countUnseenReleaseEvents(db)).toBe(3);

    expect(
      await markReleaseEventsSeen(db, {
        eventIds: [first],
        seenAt: '2026-12-16T12:00:00.000Z',
      }),
    ).toEqual({ ok: true, value: { updated: 1 } });
    expect(await countUnseenReleaseEvents(db)).toBe(2);
    // Repeating on an already-seen event changes nothing.
    expect(
      await markReleaseEventsSeen(db, {
        eventIds: [first],
        seenAt: '2026-12-16T13:00:00.000Z',
      }),
    ).toEqual({ ok: true, value: { updated: 0 } });

    await dismissReleaseEvent(db, third, '2026-12-16T14:00:00.000Z');
    expect(await countUnseenReleaseEvents(db)).toBe(1);
    expect(await markReleaseEventsSeen(db, { seenAt: '2026-12-16T15:00:00.000Z' })).toEqual({
      ok: true,
      value: { updated: 1 },
    });
    expect(await countUnseenReleaseEvents(db)).toBe(0);

    const active = new Map((await listActiveReleaseEvents(db)).map((event) => [event.id, event]));
    expect(active.get(first)?.seenAt).toBe('2026-12-16T12:00:00.000Z');
    expect(active.get(second)?.seenAt).toBe('2026-12-16T15:00:00.000Z');
    expect(active.has(third)).toBe(false);
    const all = await listReleaseEvents(db);
    expect(all.find((event) => event.id === third)?.dismissedAt).toBe('2026-12-16T14:00:00.000Z');
    expect(all.find((event) => event.id === third)?.seenAt).toBeUndefined();
    expect(raw.exec('SELECT COUNT(*) FROM release_events')[0]?.values[0]?.[0]).toBe(3);

    expect(await markReleaseEventsSeen(db, { seenAt: 'not-a-date' })).toMatchObject({
      ok: false,
      error: { code: 'db.release_events.invalid_instant' },
    });
  });

  it('dismisses an event idempotently and keeps the first dismissal time', async () => {
    const { db } = await seedBasic();
    await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-a1'],
      detectedAt: '2026-12-16T10:00:00.000Z',
    });
    const event = (await listActiveReleaseEvents(db))[0];
    if (event === undefined) throw new Error('seed');
    expect(await dismissReleaseEvent(db, event.id, '2026-12-16T12:00:00.000Z')).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await dismissReleaseEvent(db, event.id, '2026-12-17T12:00:00.000Z')).toEqual({
      ok: true,
      value: undefined,
    });
    expect((await listReleaseEvents(db))[0]?.dismissedAt).toBe('2026-12-16T12:00:00.000Z');
    expect(await listActiveReleaseEvents(db)).toEqual([]);
    expect(await dismissReleaseEvent(db, event.id, 'not-a-date')).toMatchObject({
      ok: false,
      error: { code: 'db.release_events.invalid_instant' },
    });
  });

  it('cascades events away with their chapter or title', async () => {
    const { db, raw } = await seedBasic();
    await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-a1', 'c-a2'],
      detectedAt: '2026-12-16T10:00:00.000Z',
    });
    await recordReleaseEvents(db, {
      mangaId: 'manga-b',
      chapterIds: ['c-b1'],
      detectedAt: '2026-12-16T10:00:01.000Z',
    });
    raw.run("DELETE FROM chapters WHERE id = 'c-a1'");
    expect((await listReleaseEvents(db)).map((event) => event.chapterId)).toEqual(['c-a2', 'c-b1']);
    raw.run("DELETE FROM manga_identities WHERE id = 'manga-a'");
    expect((await listReleaseEvents(db)).map((event) => event.chapterId)).toEqual(['c-b1']);
    expect(await countUnseenReleaseEvents(db)).toBe(1);
  });

  it('prunes dismissed, seen and unseen events by retention window with an injected clock', async () => {
    const { db, raw } = await seedBasic();
    seedChapter(raw, 'c-dismissed-old', 'manga-a', 10);
    seedChapter(raw, 'c-dismissed-recent', 'manga-a', 11);
    seedChapter(raw, 'c-seen-old', 'manga-a', 12);
    seedChapter(raw, 'c-seen-recent', 'manga-a', 13);
    seedChapter(raw, 'c-unseen-old', 'manga-a', 14);
    seedChapter(raw, 'c-unseen-recent', 'manga-a', 15);
    const now = '2026-12-17T00:00:00.000Z';
    const daysAgo = (days: number) => new Date(Date.parse(now) - days * 86_400_000).toISOString();

    seedEvent(raw, {
      id: 'dismissed-old',
      mangaId: 'manga-a',
      chapterId: 'c-dismissed-old',
      detectedAt: daysAgo(20),
      seenAt: daysAgo(19),
      dismissedAt: daysAgo(15),
    });
    seedEvent(raw, {
      id: 'dismissed-recent',
      mangaId: 'manga-a',
      chapterId: 'c-dismissed-recent',
      detectedAt: daysAgo(20),
      dismissedAt: daysAgo(13),
    });
    seedEvent(raw, {
      id: 'seen-old',
      mangaId: 'manga-a',
      chapterId: 'c-seen-old',
      detectedAt: daysAgo(35),
      seenAt: daysAgo(31),
    });
    seedEvent(raw, {
      id: 'seen-recent',
      mangaId: 'manga-a',
      chapterId: 'c-seen-recent',
      detectedAt: daysAgo(35),
      seenAt: daysAgo(29),
    });
    seedEvent(raw, {
      id: 'unseen-old',
      mangaId: 'manga-a',
      chapterId: 'c-unseen-old',
      detectedAt: daysAgo(91),
    });
    seedEvent(raw, {
      id: 'unseen-recent',
      mangaId: 'manga-a',
      chapterId: 'c-unseen-recent',
      detectedAt: daysAgo(89),
    });

    expect(await pruneReleaseEvents(db, { now })).toEqual({ pruned: 3 });
    expect(
      (await listReleaseEvents(db)).map((event) => event.id).sort((a, b) => a.localeCompare(b)),
    ).toEqual(['dismissed-recent', 'seen-recent', 'unseen-recent']);
    // Re-running at the same instant removes nothing more.
    expect(await pruneReleaseEvents(db, { now })).toEqual({ pruned: 0 });
    await expect(pruneReleaseEvents(db, { now: 'bad' })).rejects.toThrow(/valid now instant/);
  });

  it('caps the table at 500 events, removing the oldest detections first', async () => {
    const { db, raw } = await seedBasic();
    const base = Date.parse('2026-11-01T00:00:00.000Z');
    for (let index = 0; index < 505; index += 1) {
      const chapterId = `cap-${index}`;
      seedChapter(raw, chapterId, 'manga-a', 100 + index);
      seedEvent(raw, {
        id: `cap-event-${index}`,
        mangaId: 'manga-a',
        chapterId,
        detectedAt: new Date(base + index * 60_000).toISOString(),
      });
    }
    expect(await pruneReleaseEvents(db, { now: '2026-12-17T00:00:00.000Z' })).toEqual({
      pruned: 5,
    });
    const remaining = await listReleaseEvents(db);
    expect(remaining).toHaveLength(500);
    expect(remaining[0]?.id).toBe('cap-event-5');
    expect(remaining.at(-1)?.id).toBe('cap-event-504');
  });

  it('stays local-only: recording, seen and dismiss never write the sync outbox or change capture', async () => {
    const { db, raw } = await seedBasic();
    setSyncSession(db, { accountId: ACCOUNT, deviceId: 'dev', expectedGeneration: 0 });
    const recorded = await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-a1'],
      detectedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(recorded).toEqual({ ok: true, value: { recorded: 1 } });
    const event = (await listActiveReleaseEvents(db))[0];
    if (event === undefined) throw new Error('seed');
    const baseline = await ensureReleaseBaseline(db, {
      mangaId: 'manga-a',
      providerMappingId: 'map-manga-a',
      baselinedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(baseline).toMatchObject({ ok: true, value: { created: true } });
    await markReleaseEventsSeen(db, { eventIds: [event.id] });
    await dismissReleaseEvent(db, event.id);
    await pruneReleaseEvents(db, { now: '2026-12-17T00:00:00.000Z' });
    expect(countPendingOutbox(db, ACCOUNT)).toBe(0);
    expect(raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0]).toBe(0);
    expect(raw.exec('SELECT COUNT(*) FROM sync_pending')[0]?.values[0]?.[0]).toBe(0);
    expect([...SYNC_COLLECTIONS]).not.toContain('release_events');
    expect([...SYNC_COLLECTIONS]).not.toContain('release_baselines');
    expect(Object.keys(SYNCED_TABLES)).not.toContain('release_events');
    expect(Object.keys(SYNCED_TABLES)).not.toContain('release_baselines');
  });

  it('normalizes offset instants to canonical UTC on record, seen, dismiss and retention', async () => {
    const { db, raw } = await seedBasic();
    const recorded = await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-a1'],
      detectedAt: '2026-12-16T12:00:00+02:00',
    });
    expect(recorded).toEqual({ ok: true, value: { recorded: 1 } });
    expect((await listReleaseEvents(db))[0]?.detectedAt).toBe('2026-12-16T10:00:00.000Z');

    const event = (await listActiveReleaseEvents(db))[0];
    if (event === undefined) throw new Error('seed');
    expect(
      await markReleaseEventsSeen(db, {
        eventIds: [event.id],
        seenAt: '2026-12-16T14:00:00+02:00',
      }),
    ).toEqual({ ok: true, value: { updated: 1 } });
    expect((await listReleaseEvents(db))[0]?.seenAt).toBe('2026-12-16T12:00:00.000Z');
    expect(await dismissReleaseEvent(db, event.id, '2026-12-16T15:00:00+02:00')).toEqual({
      ok: true,
      value: undefined,
    });
    expect((await listReleaseEvents(db))[0]?.dismissedAt).toBe('2026-12-16T13:00:00.000Z');

    // 00:30+02:00 is 22:30Z the previous day, inside the 90-day prune window.
    // Stored as written it would sort after the 00:00Z UTC cutoff and survive.
    seedChapter(raw, 'c-offset-old', 'manga-a', 40);
    await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-offset-old'],
      detectedAt: '2026-09-18T00:30:00+02:00',
    });
    const old = (await listReleaseEvents(db)).find((row) => row.chapterId === 'c-offset-old');
    expect(old?.detectedAt).toBe('2026-09-17T22:30:00.000Z');
    expect(await pruneReleaseEvents(db, { now: '2026-12-17T00:00:00.000Z' })).toEqual({
      pruned: 1,
    });
    expect((await listReleaseEvents(db)).map((row) => row.chapterId)).not.toContain('c-offset-old');

    expect(
      await recordReleaseEvents(db, {
        mangaId: 'manga-a',
        chapterIds: ['c-a2'],
        detectedAt: '2026-12-16T10:00:00+25:00',
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.release_events.invalid_instant' } });
  });

  it('seeds one durable baseline per mapping context and normalizes its timestamp', async () => {
    const { db, raw } = await seedBasic();
    expect(
      await getReleaseBaseline(db, { mangaId: 'manga-a', providerMappingId: 'map-manga-a' }),
    ).toBeUndefined();
    expect(await listReleaseBaselines(db)).toEqual([]);

    const first = await ensureReleaseBaseline(db, {
      mangaId: 'manga-a',
      providerMappingId: 'map-manga-a',
      baselinedAt: '2026-12-16T12:00:00+02:00',
    });
    expect(first).toEqual({
      ok: true,
      value: {
        created: true,
        baseline: {
          mangaId: 'manga-a',
          providerMappingId: 'map-manga-a',
          baselinedAt: '2026-12-16T10:00:00.000Z',
        },
      },
    });
    const second = await ensureReleaseBaseline(db, {
      mangaId: 'manga-a',
      providerMappingId: 'map-manga-a',
      baselinedAt: '2026-12-17T00:00:00.000Z',
    });
    expect(second).toEqual({
      ok: true,
      value: {
        created: false,
        baseline: {
          mangaId: 'manga-a',
          providerMappingId: 'map-manga-a',
          baselinedAt: '2026-12-16T10:00:00.000Z',
        },
      },
    });
    expect(
      await getReleaseBaseline(db, { mangaId: 'manga-a', providerMappingId: 'map-manga-a' }),
    ).toEqual({
      mangaId: 'manga-a',
      providerMappingId: 'map-manga-a',
      baselinedAt: '2026-12-16T10:00:00.000Z',
    });

    await ensureReleaseBaseline(db, {
      mangaId: 'manga-b',
      providerMappingId: 'map-manga-b',
      baselinedAt: '2026-12-16T11:00:00.000Z',
    });
    expect(await listReleaseBaselines(db)).toEqual([
      {
        mangaId: 'manga-a',
        providerMappingId: 'map-manga-a',
        baselinedAt: '2026-12-16T10:00:00.000Z',
      },
      {
        mangaId: 'manga-b',
        providerMappingId: 'map-manga-b',
        baselinedAt: '2026-12-16T11:00:00.000Z',
      },
    ]);
    expect(raw.exec('SELECT COUNT(*) FROM release_baselines')[0]?.values[0]?.[0]).toBe(2);
  });

  it('rejects a baseline for a mismatched mapping or invalid instant and re-seeds a moved mapping', async () => {
    const { db, raw } = await seedBasic();
    expect(
      await ensureReleaseBaseline(db, {
        mangaId: 'manga-a',
        providerMappingId: 'map-manga-b',
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.release_baselines.mapping_missing' } });
    expect(
      await ensureReleaseBaseline(db, {
        mangaId: 'manga-a',
        providerMappingId: 'map-manga-a',
        baselinedAt: 'not-a-date',
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.release_baselines.invalid_instant' } });

    // A stale baseline owned by another title (a mapping moved) is re-seeded
    // for the mapping's current title so the new context records zero on first check.
    raw.run(
      `INSERT INTO release_baselines (provider_mapping_id, manga_id, baselined_at)
       VALUES ('map-manga-a', 'manga-b', '2026-12-01T00:00:00.000Z')`,
    );
    expect(
      await ensureReleaseBaseline(db, {
        mangaId: 'manga-a',
        providerMappingId: 'map-manga-a',
        baselinedAt: '2026-12-16T10:00:00.000Z',
      }),
    ).toEqual({
      ok: true,
      value: {
        created: true,
        baseline: {
          mangaId: 'manga-a',
          providerMappingId: 'map-manga-a',
          baselinedAt: '2026-12-16T10:00:00.000Z',
        },
      },
    });
    expect(await listReleaseBaselines(db)).toEqual([
      {
        mangaId: 'manga-a',
        providerMappingId: 'map-manga-a',
        baselinedAt: '2026-12-16T10:00:00.000Z',
      },
    ]);
  });

  it('cascades release baselines with the mapping or title, while chapters alone do not', async () => {
    const { db, raw } = await seedBasic();
    await ensureReleaseBaseline(db, {
      mangaId: 'manga-a',
      providerMappingId: 'map-manga-a',
      baselinedAt: '2026-12-16T10:00:00.000Z',
    });
    await ensureReleaseBaseline(db, {
      mangaId: 'manga-b',
      providerMappingId: 'map-manga-b',
      baselinedAt: '2026-12-16T10:00:00.000Z',
    });
    raw.run("DELETE FROM chapters WHERE id = 'c-a1'");
    expect((await listReleaseBaselines(db)).map((row) => row.providerMappingId)).toEqual([
      'map-manga-a',
      'map-manga-b',
    ]);
    raw.run("DELETE FROM manga_identities WHERE id = 'manga-a'");
    expect((await listReleaseBaselines(db)).map((row) => row.providerMappingId)).toEqual([
      'map-manga-b',
    ]);
    raw.run("DELETE FROM manga_provider_mappings WHERE id = 'map-manga-b'");
    expect(await listReleaseBaselines(db)).toEqual([]);
  });

  it('includes chapterLanguage on active release events when stored on the chapter', async () => {
    const { db, raw } = await seedBasic();
    raw.run("UPDATE chapters SET language = 'es' WHERE id = 'c-a1'");
    await recordReleaseEvents(db, {
      mangaId: 'manga-a',
      chapterIds: ['c-a1', 'c-a2'],
      detectedAt: '2026-12-17T10:00:00.000Z',
    });
    const active = await listActiveReleaseEvents(db);
    expect(active.find((item) => item.chapterId === 'c-a1')?.chapterLanguage).toBe('es');
    expect(active.find((item) => item.chapterId === 'c-a2')?.chapterLanguage).toBe('und');
  });
});
