import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';

const gate = vi.hoisted(() => ({ account: true }));
vi.mock('../account-gate.js', () => ({ accountGateRequired: () => gate.account }));

import {
  clearSavedResults,
  isMangaIdentityList,
  isResultsPage,
  SAVED_RESULT_MAX_CHARS,
  SAVED_RESULTS_LIMITS,
  SAVED_RESULTS_MAX_AGE_MS,
  savedResults,
  startSavedResults,
  type SavedResultsKind,
} from '../saved-results.js';
import { setAnswerDate } from '../answer-date.js';
import { notifySyncSessionChanged } from '../sync-session-signal.js';
import {
  installFakeIndexedDb,
  removeFakeIndexedDb,
  type FakeIndexedDb,
} from './fake-indexed-db.js';

type Titles = readonly string[];
const isTitles = (data: unknown): data is Titles =>
  Array.isArray(data) && data.every((item) => typeof item === 'string');
const persisterOf = (kind: SavedResultsKind) =>
  savedResults<Titles>({
    kind,
    isUsable: isTitles,
    select: (titles) => (titles.length > 0 ? titles : undefined),
    resultsOf: (titles) => titles,
  });

const STALE_MS = 5 * 60_000;
const KEY = ['discover', 'preview', 'mangadex', 'latest', false, 'scope-es'];
const hash = (key: QueryKey) => JSON.stringify(key);
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

let fake: FakeIndexedDb;
let clients: QueryClient[];
let now: number;

/** A page that has just been (re)loaded: nothing in memory, only what the device kept. */
function open(
  source: () => Promise<Titles>,
  {
    key = KEY,
    kind = 'discover',
    ageMs = 0,
  }: { key?: QueryKey; kind?: SavedResultsKind; ageMs?: number } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const queryFn = vi.fn<() => Promise<Titles>>(async () => {
    const titles = await source();
    setAnswerDate(titles, now - ageMs);
    return titles;
  });
  const observer = new QueryObserver<Titles>(client, {
    queryKey: key,
    queryFn,
    persister: persisterOf(kind),
    staleTime: STALE_MS,
  });
  const seen: (Titles | undefined)[] = [];
  observer.subscribe(({ data }) => {
    if (seen.at(-1) !== data) seen.push(data);
  });
  return { client, observer, queryFn, seen, result: () => observer.getCurrentResult() };
}

const down = () => Promise.reject(new Error('HTTP 429'));

beforeEach(() => {
  fake = installFakeIndexedDb();
  clients = [];
  gate.account = true;
  now = 1_780_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
  for (const client of clients) client.clear();
  removeFakeIndexedDb();
  vi.restoreAllMocks();
});

async function save(titles: Titles = ['One Piece'], options: Parameters<typeof open>[1] = {}) {
  open(() => Promise.resolve(titles), options);
  await flush();
}

describe('saved results on a reload', () => {
  it('Given a copy still fresh, Then it is shown and the source is not asked', async () => {
    await save();
    now += STALE_MS - 1;
    const page = open(down);
    await flush();
    expect(page.result().data).toEqual(['One Piece']);
    expect(page.queryFn).not.toHaveBeenCalled();
  });

  it('Given a stale copy, Then it is shown first and the refresh replaces it on screen and on disk', async () => {
    await save();
    now += STALE_MS + 1;
    const page = open(() => Promise.resolve(['Berserk']));
    await flush();
    expect(page.seen.filter((data) => data !== undefined)).toEqual([['One Piece'], ['Berserk']]);
    expect(page.queryFn).toHaveBeenCalledTimes(1);
    expect(fake.rows.get(hash(KEY))).toMatchObject({ savedAt: now, payload: '["Berserk"]' });
  });

  it('Given the source refuses, Then the copy stays, keeps its real age, and is not renewed', async () => {
    await save();
    const savedAt = now;
    now += SAVED_RESULTS_MAX_AGE_MS - 1;
    const page = open(down);
    await flush();
    expect(page.queryFn).toHaveBeenCalledTimes(1);
    expect(page.result().data).toEqual(['One Piece']);
    expect(page.result().dataUpdatedAt).toBe(savedAt);
    expect(fake.rows.get(hash(KEY))).toMatchObject({ savedAt });
  });

  it('Given a copy 24 hours old, Then it is dropped and the failure is the page’s to handle', async () => {
    await save();
    now += SAVED_RESULTS_MAX_AGE_MS;
    const page = open(down);
    await flush();
    expect(page.result().data).toBeUndefined();
    expect(page.result().isError).toBe(true);
    expect(fake.rows.size).toBe(0);
  });

  it('Given a loader warmed the query before the page mounted, Then mounting refreshes the stale copy once', async () => {
    await save();
    now += STALE_MS + 1;
    const client = new QueryClient();
    clients.push(client);
    const queryFn = vi.fn<() => Promise<Titles>>(() => Promise.resolve(['Berserk']));
    const options = {
      queryKey: KEY,
      queryFn,
      persister: persisterOf('discover'),
      staleTime: STALE_MS,
    };
    expect(await client.ensureQueryData(options)).toEqual(['One Piece']);
    await flush();
    expect(queryFn).not.toHaveBeenCalled();
    new QueryObserver<Titles>(client, options).subscribe(() => undefined);
    await flush();
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(KEY)).toEqual(['Berserk']);
  });
});

describe('an answer the gateway kept', () => {
  it('Given it is as old as the limit, or of unknown age, Then it is shown but not kept', async () => {
    for (const ageMs of [SAVED_RESULTS_MAX_AGE_MS, Number.POSITIVE_INFINITY]) {
      const page = open(() => Promise.resolve(['One Piece']), { ageMs });
      await flush();
      expect(page.result().data).toEqual(['One Piece']);
      expect(fake.rows.size).toBe(0);
    }
  });

  it('Given a newer copy on the device, Then an older or undatable answer does not replace it', async () => {
    await save(['Berserk']);
    const savedAt = now;
    now += STALE_MS + 1;
    for (const ageMs of [2 * STALE_MS, Number.POSITIVE_INFINITY]) {
      open(() => Promise.resolve(['One Piece']), { ageMs });
      await flush();
      expect(fake.rows.get(hash(KEY))).toMatchObject({ savedAt, payload: '["Berserk"]' });
    }
  });
});

describe('damaged or unavailable storage', () => {
  it.each([
    ['broken JSON', { payload: '{"results":[' }],
    ['another shape', { payload: '{"results":1}' }],
    ['another format version', { version: 0 }],
    ['no date', { savedAt: undefined }],
    ['a date in the future', { savedAt: 1_780_000_000_000 + 60_000 }],
  ])('Given %s, Then the row is dropped and the source answers', async (_label, damage) => {
    await save();
    fake.rows.set(hash(KEY), { ...fake.rows.get(hash(KEY))!, ...damage });
    const page = open(() => Promise.resolve([]));
    await flush();
    expect(page.result().data).toEqual([]);
    expect(page.queryFn).toHaveBeenCalledTimes(1);
    expect(fake.rows.size).toBe(0);
  });

  it('Given storage is missing, refused or full, Then results load and nothing throws', async () => {
    fake.full = true;
    const full = open(() => Promise.resolve(['Berserk']));
    await flush();
    expect(full.result().data).toEqual(['Berserk']);
    expect(fake.rows.size).toBe(0);

    fake.mode = 'refuse';
    const refused = open(() => Promise.resolve(['Berserk']));
    await flush();
    expect(refused.result().data).toEqual(['Berserk']);

    removeFakeIndexedDb();
    const missing = open(() => Promise.resolve(['Berserk']));
    await flush();
    expect(missing.result().data).toEqual(['Berserk']);
    await expect(clearSavedResults()).resolves.toBeUndefined();
  });

  it('Given storage never answers, Then the source is asked after a second', async () => {
    fake.mode = 'hang';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const page = open(() => Promise.resolve(['Berserk']));
    await vi.advanceTimersByTimeAsync(999);
    expect(page.queryFn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(page.queryFn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe('what is kept', () => {
  it('Given another provider, section, content gate or language, Then its copy is separate', async () => {
    await save();
    for (const [index, value] of [
      [2, 'other'],
      [3, 'popular'],
      [4, true],
      [5, 'scope-en'],
    ] as const) {
      const key = KEY.with(index, value);
      const page = open(down, { key });
      await flush();
      expect(page.result().data).toBeUndefined();
    }
  });

  it('Given an empty or oversized answer, Then nothing is kept and the older copy goes', async () => {
    for (const titles of [[], ['x'.repeat(SAVED_RESULT_MAX_CHARS)]]) {
      await save();
      expect(fake.rows.size).toBe(1);
      now += STALE_MS + 1;
      await save(titles);
      expect(fake.rows.size).toBe(0);
    }
  });

  it('Given more searches than the allowance, Then the oldest go and Discover is untouched', async () => {
    await save();
    const { entries } = SAVED_RESULTS_LIMITS.search;
    for (let index = 0; index < entries + 5; index += 1) {
      now += 1;
      await save(['Berserk'], { key: ['search', index], kind: 'search' });
    }
    expect(fake.rows.size).toBe(entries + 1);
    expect(fake.rows.has(hash(KEY))).toBe(true);
    expect(fake.rows.has(hash(['search', 4]))).toBe(false);
    expect(fake.rows.has(hash(['search', 5]))).toBe(true);
  });

  it('Given large answers, Then the total size is capped too', async () => {
    const big = ['x'.repeat(SAVED_RESULT_MAX_CHARS - 10)];
    for (let index = 0; index < 6; index += 1) {
      now += 1;
      await save(big, { key: ['search', index], kind: 'search' });
    }
    const total = [...fake.rows.values()].reduce((sum, row) => sum + Number(row['size']), 0);
    expect(total).toBeLessThanOrEqual(SAVED_RESULTS_LIMITS.search.chars);
    expect(fake.rows.has(hash(['search', 5]))).toBe(true);
    expect(fake.rows.has(hash(['search', 0]))).toBe(false);
  });

  it('Given expired rows at start, Then they are swept without being read', async () => {
    await save();
    await save(['Berserk'], { key: ['search', 'berserk'], kind: 'search' });
    now += SAVED_RESULTS_MAX_AGE_MS;
    startSavedResults()();
    await flush();
    expect(fake.rows.size).toBe(0);
  });
});

describe('forgetting', () => {
  it('Given a kind, Then only that kind is cleared', async () => {
    await save();
    await save(['Berserk'], { key: ['search', 'berserk'], kind: 'search' });
    await clearSavedResults('search');
    expect([...fake.rows.keys()]).toEqual([hash(KEY)]);
    await clearSavedResults();
    expect(fake.rows.size).toBe(0);
  });

  it('Given the session changes, Then all copies go, and an answer asked for before it is not kept', async () => {
    const stop = startSavedResults();
    await save();
    let answer: (titles: Titles) => void = () => undefined;
    open(() => new Promise<Titles>((resolve) => (answer = resolve)), { key: ['late'] });
    await flush();
    notifySyncSessionChanged(false);
    answer(['Berserk']);
    await flush();
    expect(fake.rows.size).toBe(0);
    stop();
    await save();
    notifySyncSessionChanged(false);
    await flush();
    expect(fake.rows.size).toBe(1);
  });

  it('Given providers need no account (desktop), Then a sync pass without one keeps the copies', async () => {
    gate.account = false;
    const stop = startSavedResults();
    await save();
    notifySyncSessionChanged(false);
    await flush();
    expect(fake.rows.size).toBe(1);
    stop();
  });
});

describe('stored value checks', () => {
  const title = {
    id: 'manga-1',
    canonicalTitle: 'One Piece',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    providerMappings: [],
  };

  it('accepts titles a card can render and nothing less', () => {
    expect(isMangaIdentityList([title])).toBe(true);
    expect(isMangaIdentityList([{ ...title, tags: undefined }])).toBe(false);
    expect(isMangaIdentityList([null])).toBe(false);
    expect(isMangaIdentityList({ length: 0 })).toBe(false);
    expect(isResultsPage({ results: [title], hasMore: false })).toBe(true);
    expect(isResultsPage({ results: [title] })).toBe(false);
    expect(isResultsPage(null)).toBe(false);
  });
});
