import type { LocalDataHandle } from '@/data/local-data-handle';
import { errorMessage } from '@app/shared';
import type {
  ChapterId,
  LibraryEntryId,
  MangaId,
  ProviderId,
  ProviderMappingId,
} from '@app/shared';

/** The last completed update check lives in one app-settings row, not a table. */
export const LIBRARY_UPDATE_REPORT_KEY = 'library.update-report';

/** One provider chapter, structurally compatible with the extension SDK's value. */
export interface LibraryUpdateProviderChapter {
  readonly id: string;
  /** The app chapter id the provider binding assigns (e.g. `dev-md-ch-<uuid>`). */
  readonly appChapterId?: ChapterId;
  readonly releaseId?: string;
  readonly language?: string;
  readonly title: string;
  readonly index: number;
  readonly publishedAt?: string;
}

export interface LibraryUpdateProvider {
  /** Spacing the queue keeps between this provider's calls (rate limit budget). */
  readonly requestIntervalMs?: number;
  listChapters(
    providerMangaId: string,
    options: { readonly signal: AbortSignal },
  ): Promise<readonly LibraryUpdateProviderChapter[]>;
}

export type LibraryUpdateProviderResolution =
  | { readonly status: 'available'; readonly provider: LibraryUpdateProvider }
  | { readonly status: 'unavailable'; readonly reason: string };

/**
 * Resolves a provider the queue may call. The app owns this seam so the library
 * package never imports provider runtime; unavailable covers not installed,
 * disabled, unsupported and missing capabilities, each with a display reason.
 * With a title it also answers for that title's own chapter languages.
 */
export type LibraryUpdateProviderResolver = (
  providerId: ProviderId,
  mangaId?: MangaId,
) => Promise<LibraryUpdateProviderResolution>;

export type LibraryUpdateItemStatus =
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface LibraryUpdateItem {
  readonly entryId: LibraryEntryId;
  readonly mangaId: MangaId;
  readonly title: string;
  readonly providerId?: ProviderId;
  readonly status: LibraryUpdateItemStatus;
  readonly newChapterCount: number;
  readonly updatedChapterCount: number;
  readonly unreadCount: number;
  /** Why a title was skipped or failed; never set for a completed check. */
  readonly reason?: string;
}

export interface LibraryUpdateReport {
  readonly status: 'running' | 'done' | 'cancelled';
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly items: readonly LibraryUpdateItem[];
}

export interface RunLibraryUpdateOptions {
  readonly resolveProvider: LibraryUpdateProviderResolver;
  /** Restrict the run, e.g. to retry one failed title. */
  readonly entryIds?: readonly LibraryEntryId[];
  readonly signal?: AbortSignal;
  /** Bounded fan-out; defaults to 2 so a large library never floods a provider. */
  readonly concurrency?: number;
  readonly onProgress?: (report: LibraryUpdateReport) => void;
  readonly now?: () => string;
}

const DEFAULT_CONCURRENCY = 2;
const ITEM_STATUSES = new Set<LibraryUpdateItemStatus>([
  'queued',
  'running',
  'done',
  'failed',
  'skipped',
  'cancelled',
]);

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Spaces calls per provider. The slot is reserved when the call is scheduled,
 * not when it starts, so two workers cannot both claim the same gap.
 */
function scheduledDelay(
  lastCallAt: Map<ProviderId, number>,
  providerId: ProviderId,
  intervalMs: number,
): number {
  if (intervalMs <= 0) return 0;
  const now = Date.now();
  const start = Math.max(now, (lastCallAt.get(providerId) ?? 0) + intervalMs);
  lastCallAt.set(providerId, start);
  return start - now;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseReport(value: unknown): LibraryUpdateReport | undefined {
  if (!isRecord(value) || !Array.isArray(value['items'])) return undefined;
  if (
    value['status'] !== 'running' &&
    value['status'] !== 'done' &&
    value['status'] !== 'cancelled'
  ) {
    return undefined;
  }
  const items: LibraryUpdateItem[] = [];
  for (const raw of value['items']) {
    if (!isRecord(raw)) return undefined;
    const status = raw['status'];
    if (typeof status !== 'string' || !ITEM_STATUSES.has(status as LibraryUpdateItemStatus)) {
      return undefined;
    }
    if (
      typeof raw['entryId'] !== 'string' ||
      typeof raw['mangaId'] !== 'string' ||
      typeof raw['title'] !== 'string'
    ) {
      return undefined;
    }
    items.push({
      entryId: raw['entryId'] as LibraryEntryId,
      mangaId: raw['mangaId'] as MangaId,
      title: raw['title'],
      ...(typeof raw['providerId'] === 'string'
        ? { providerId: raw['providerId'] as ProviderId }
        : {}),
      status: status as LibraryUpdateItemStatus,
      newChapterCount: typeof raw['newChapterCount'] === 'number' ? raw['newChapterCount'] : 0,
      updatedChapterCount:
        typeof raw['updatedChapterCount'] === 'number' ? raw['updatedChapterCount'] : 0,
      unreadCount: typeof raw['unreadCount'] === 'number' ? raw['unreadCount'] : 0,
      ...(typeof raw['reason'] === 'string' ? { reason: raw['reason'] } : {}),
    });
  }
  const startedAt = typeof value['startedAt'] === 'string' ? value['startedAt'] : '';
  const finishedAt = typeof value['finishedAt'] === 'string' ? value['finishedAt'] : undefined;
  const status = value['status'];
  // A report still "running" was interrupted by a reload: say so instead of
  // leaving a check that never finishes on screen.
  const interrupted = status === 'running';
  return {
    status: interrupted ? 'cancelled' : status,
    startedAt,
    ...(finishedAt === undefined ? {} : { finishedAt }),
    items: interrupted
      ? items.map((item) =>
          item.status === 'queued' || item.status === 'running'
            ? { ...item, status: 'cancelled' as const, reason: 'Interrupted before it finished.' }
            : item,
        )
      : items,
  };
}

/** The last persisted check, normalized so an interrupted run reads as cancelled. */
export async function readLibraryUpdateReport(
  db: LocalDataHandle,
): Promise<LibraryUpdateReport | undefined> {
  const { getAppSetting } = await import('@/data/settings-repository');
  const stored = await getAppSetting(db, LIBRARY_UPDATE_REPORT_KEY);
  return parseReport(stored);
}

async function persistReport(db: LocalDataHandle, report: LibraryUpdateReport): Promise<void> {
  const { upsertAppSetting } = await import('@/data/settings-repository');
  try {
    await upsertAppSetting(db, LIBRARY_UPDATE_REPORT_KEY, report);
  } catch {
    // The in-memory report is still shown; reload keeps the previous one.
  }
}

/** Removes the stored report; a reload then has nothing to show. */
export async function clearLibraryUpdateReport(db: LocalDataHandle): Promise<void> {
  const { deleteAppSetting } = await import('@/data/settings-repository');
  await deleteAppSetting(db, LIBRARY_UPDATE_REPORT_KEY);
}

interface NewChaptersForReleaseRadar {
  readonly mangaId: MangaId;
  readonly chapterIds: readonly ChapterId[];
  readonly providerId: ProviderId;
  readonly detectedAt: string;
}

/**
 * Records durable release events for genuinely new chapters (and prunes the inbox
 * by retention). A storage refusal or host failure must never fail the update
 * check: the check still reports its result and the next run can try again.
 */
async function recordReleaseEventsSafely(
  db: LocalDataHandle,
  input: NewChaptersForReleaseRadar,
): Promise<void> {
  await import('@/data/library-repository')
    .then(({ recordReleaseEvents }) => recordReleaseEvents(db, input))
    .then(
      () => undefined,
      () => undefined,
    );
}

async function pruneReleaseEventsSafely(db: LocalDataHandle, now: string): Promise<void> {
  await import('@/data/library-repository')
    .then(({ pruneReleaseEvents }) => pruneReleaseEvents(db, { now }))
    .then(
      () => undefined,
      () => undefined,
    );
}

/**
 * Seeds or confirms the durable baseline for this mapping. Returns true when
 * this check created the baseline (the first check for the mapping context),
 * which suppresses release events so an initial add or migration never floods
 * the inbox. A storage failure is treated as a first check so events are
 * skipped rather than risking a flood; the next check retries the baseline.
 */
async function establishReleaseBaseline(
  db: LocalDataHandle,
  input: {
    readonly mangaId: MangaId;
    readonly providerMappingId: ProviderMappingId;
    readonly baselinedAt: string;
  },
): Promise<boolean> {
  return import('@/data/library-repository')
    .then(({ ensureReleaseBaseline }) => ensureReleaseBaseline(db, input))
    .then(
      (result) => (result.ok ? result.value.created : true),
      () => true,
    );
}

interface QueueJob {
  readonly entryId: LibraryEntryId;
  readonly title: string;
  readonly mangaId: MangaId;
  readonly providerId: ProviderId;
  readonly providerMangaId: string;
  readonly mappingId: ProviderMappingId;
  readonly provider: LibraryUpdateProvider;
}

/**
 * Checks every selected library title against its active provider mapping.
 * Titles are independent: a provider failure is recorded for that title and the
 * run continues. Chapters are persisted without touching cached pages, and the
 * unread count is recomputed from the new chapter set.
 */
export async function runLibraryUpdateQueue(
  db: LocalDataHandle,
  options: RunLibraryUpdateOptions,
): Promise<LibraryUpdateReport> {
  const { getMangaIdentities, listLibraryEntries } = await import('@/data/library-repository');
  const now = options.now ?? (() => new Date().toISOString());
  const signal = options.signal ?? new AbortController().signal;
  const startedAt = now();

  const wantedIds = options.entryIds === undefined ? undefined : new Set(options.entryIds);
  const entries = (await listLibraryEntries(db)).filter(
    (entry) => wantedIds === undefined || wantedIds.has(entry.id),
  );
  const identities = await getMangaIdentities(
    db,
    entries.map((entry) => entry.mangaId),
  );
  const identityById = new Map(identities.map((identity) => [identity.id, identity]));

  let items: LibraryUpdateItem[] = entries.map((entry) => {
    const manga = identityById.get(entry.mangaId);
    return {
      entryId: entry.id,
      mangaId: entry.mangaId,
      title: manga?.canonicalTitle ?? entry.mangaId,
      status: 'queued',
      newChapterCount: 0,
      updatedChapterCount: 0,
      unreadCount: entry.unreadCount,
    };
  });

  const emit = (report: LibraryUpdateReport) => options.onProgress?.(report);
  const progress = (): LibraryUpdateReport => ({ status: 'running', startedAt, items });

  const setItem = (
    entryId: LibraryEntryId,
    patch: Partial<Omit<LibraryUpdateItem, 'entryId' | 'mangaId' | 'title'>>,
  ) => {
    items = items.map((item) => (item.entryId === entryId ? { ...item, ...patch } : item));
    emit(progress());
  };

  const jobs: QueueJob[] = [];
  const resolutions = new Map<ProviderId, Promise<LibraryUpdateProviderResolution>>();

  for (const entry of entries) {
    const manga = identityById.get(entry.mangaId);
    const mapping =
      manga?.providerMappings.find((candidate) => candidate.id === entry.activeProviderMappingId) ??
      manga?.providerMappings.find(
        (candidate) => candidate.id === manga.defaultProviderMappingId,
      ) ??
      manga?.providerMappings[0];
    if (manga === undefined || mapping === undefined) {
      setItem(entry.id, { status: 'skipped', reason: 'No provider mapping for this title.' });
      continue;
    }

    const providerId = mapping.providerId;
    let resolution = resolutions.get(providerId);
    if (resolution === undefined) {
      resolution = options.resolveProvider(providerId);
      resolutions.set(providerId, resolution);
    }
    let resolved: LibraryUpdateProviderResolution;
    try {
      resolved = await resolution;
    } catch (caught) {
      setItem(entry.id, {
        status: 'skipped',
        providerId,
        reason: errorMessage(caught, 'Provider request failed.'),
      });
      continue;
    }
    if (resolved.status === 'unavailable') {
      setItem(entry.id, { status: 'skipped', providerId, reason: resolved.reason });
      continue;
    }

    jobs.push({
      entryId: entry.id,
      title: manga.canonicalTitle,
      mangaId: entry.mangaId,
      providerId,
      providerMangaId: String(mapping.providerMangaId),
      mappingId: mapping.id,
      provider: resolved.provider,
    });
  }

  const { listChapterHeadersForMapping, recomputeLibraryUnreadCounts, upsertChapterMetadata } =
    await import('@/data/manga-detail-repository');
  const lastCallAt = new Map<ProviderId, number>();

  const execute = async (job: QueueJob): Promise<void> => {
    if (signal.aborted) {
      setItem(job.entryId, { status: 'cancelled' });
      return;
    }
    // A pending job re-resolves availability and content selection at run time,
    // so a selection change after the queue was built never fetches under the
    // old choice (proposal §5: pending refresh jobs follow a content change).
    const resolvedNow = await options.resolveProvider(job.providerId, job.mangaId).then(
      (resolution) => ({ ok: true as const, resolution }),
      (caught: unknown) => ({ ok: false as const, caught }),
    );
    if (!resolvedNow.ok) {
      setItem(job.entryId, {
        status: 'skipped',
        providerId: job.providerId,
        reason: errorMessage(resolvedNow.caught, 'Provider request failed.'),
      });
      return;
    }
    if (resolvedNow.resolution.status === 'unavailable') {
      setItem(job.entryId, {
        status: 'skipped',
        providerId: job.providerId,
        reason: resolvedNow.resolution.reason,
      });
      return;
    }
    const provider = resolvedNow.resolution.provider;
    setItem(job.entryId, { status: 'running', providerId: job.providerId });

    const delay = scheduledDelay(lastCallAt, job.providerId, provider.requestIntervalMs ?? 0);
    await sleep(delay, signal);
    if (signal.aborted) {
      setItem(job.entryId, { status: 'cancelled' });
      return;
    }

    try {
      const chapters = await provider.listChapters(job.providerMangaId, { signal });
      const entry = entries.find((candidate) => candidate.id === job.entryId);
      if (entry === undefined) {
        setItem(job.entryId, { status: 'cancelled' });
        return;
      }

      const existing = await listChapterHeadersForMapping(db, job.mappingId);
      // Diff by stable release, not by number: a translation or group can share
      // a number, and a reordered feed must not count every row as new. An
      // unresolved legacy row (no release yet) is still matched by its number,
      // which is exactly how the upsert adopts it.
      const existingByRelease = new Map(
        existing
          .filter((header) => header.releaseId !== undefined)
          .map((header) => [header.releaseId as string, header] as const),
      );
      const unresolvedByIndex = new Map(
        existing
          .filter((header) => header.releaseId === undefined)
          .map((header) => [header.index, header] as const),
      );
      let newChapterCount = 0;
      let updatedChapterCount = 0;
      const newChapterIds: ChapterId[] = [];

      for (const chapter of chapters) {
        const releaseId = chapter.releaseId ?? chapter.id;
        const before = existingByRelease.get(releaseId) ?? unresolvedByIndex.get(chapter.index);
        const saved = await upsertChapterMetadata(db, {
          mangaId: job.mangaId,
          providerMappingId: job.mappingId,
          providerId: String(job.providerId),
          ...(chapter.appChapterId === undefined ? {} : { chapterId: chapter.appChapterId }),
          providerChapterId: chapter.id,
          releaseId,
          ...(chapter.language === undefined ? {} : { language: chapter.language }),
          title: chapter.title,
          index: chapter.index,
          ...(chapter.publishedAt === undefined ? {} : { publishedAt: chapter.publishedAt }),
        });
        if (!saved.ok) throw new Error(saved.error.message);
        if (before === undefined) {
          newChapterCount += 1;
          newChapterIds.push(saved.value.chapterId);
        } else if (
          before.title !== chapter.title ||
          before.publishedAt !== chapter.publishedAt ||
          before.language !== (chapter.language ?? before.language)
        ) {
          updatedChapterCount += 1;
        }
      }

      // The durable per-mapping baseline makes the first check for a title or a
      // new provider mapping seed silently. Only checks with an existing baseline
      // record release events for chapters absent from the local chapter set.
      const firstCheck = await establishReleaseBaseline(db, {
        mangaId: job.mangaId,
        providerMappingId: job.mappingId,
        baselinedAt: now(),
      });
      if (!firstCheck && newChapterIds.length > 0) {
        await recordReleaseEventsSafely(db, {
          mangaId: job.mangaId,
          chapterIds: newChapterIds,
          providerId: job.providerId,
          detectedAt: now(),
        });
      }

      const unread = await recomputeLibraryUnreadCounts(db, [entry]);
      setItem(job.entryId, {
        status: 'done',
        newChapterCount,
        updatedChapterCount,
        unreadCount: unread.get(entry.id) ?? entry.unreadCount,
      });
    } catch (caught) {
      if (signal.aborted) {
        setItem(job.entryId, { status: 'cancelled' });
        return;
      }
      setItem(job.entryId, {
        status: 'failed',
        reason: errorMessage(caught, 'Provider request failed.'),
      });
    }
  };

  let cursor = 0;
  const workerCount = Math.max(
    1,
    Math.min(options.concurrency ?? DEFAULT_CONCURRENCY, jobs.length),
  );
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < jobs.length) {
        const job = jobs[cursor];
        cursor += 1;
        if (job !== undefined) await execute(job);
      }
    }),
  );

  items = items.map((item) =>
    item.status === 'queued' || item.status === 'running'
      ? { ...item, status: 'cancelled' as const }
      : item,
  );

  // A retry only replaces the retried titles; the rest of the last report stays.
  if (wantedIds !== undefined) {
    const previous = await readLibraryUpdateReport(db);
    if (previous !== undefined) {
      const replaced = new Map(items.map((item) => [item.entryId, item]));
      const merged = previous.items.flatMap((item) => {
        const replacement = replaced.get(item.entryId);
        if (replacement !== undefined) return [replacement];
        // The retried title is gone from the library, so its old row can never
        // run again: drop it instead of leaving an un-retryable entry.
        return wantedIds.has(item.entryId) ? [] : [item];
      });
      items = [
        ...merged,
        ...items.filter((item) => !previous.items.some((old) => old.entryId === item.entryId)),
      ];
    }
  }

  // Retention pruning runs after the user-triggered check, never on a timer.
  await pruneReleaseEventsSafely(db, now());

  const report: LibraryUpdateReport = {
    status: signal.aborted ? 'cancelled' : 'done',
    startedAt,
    finishedAt: now(),
    items,
  };
  await persistReport(db, report);
  emit(report);
  return report;
}
