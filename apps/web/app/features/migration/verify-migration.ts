import type { LocalDataHandle } from '@/data/local-data-handle';
import type {
  MigrationPreviewReport,
  MigrationVerificationExpectation,
  MigrationVerifyMode,
  MigrationVerifyReport,
} from '@/data/migration-repository';

/** Reads the preflight baseline into the shape verification compares against. */
export function buildMigrationExpectations(
  preview: MigrationPreviewReport,
): MigrationVerificationExpectation[] {
  return preview.items
    .filter((item) => !item.blocked)
    .map((item) => {
      const lastRead = item.lastRead;
      const source = lastRead?.source ?? null;
      const target = lastRead?.target ?? null;
      return {
        mangaId: item.mangaId,
        libraryEntryExpected: item.libraryEntryPresent ?? true,
        sourceChapterCount: item.sourceChapterCount ?? 0,
        targetChapterCount: item.targetChapterCount ?? 0,
        downloadCount: item.downloads?.totalCount ?? 0,
        offlineDownloadCount: item.downloads?.offlineCount ?? 0,
        downloadChapterIds: item.downloads?.chapterIds ?? [],
        sourceReadStateCount: lastRead?.sourceReadStateCount ?? 0,
        lastReadStatus: lastRead?.status ?? 'no_source_progress',
        lastReadChapterId: item.libraryLastReadChapterId ?? null,
        ...(source === null
          ? {}
          : {
              lastReadSourceChapterId: source.chapterId,
              lastReadSourceReadPercent: source.readPercent,
              lastReadSourceCompleted: source.completed,
            }),
        ...(target === null
          ? {}
          : {
              lastReadTargetChapterId: target.chapterId,
              lastReadTargetReadPercent: target.readPercent,
              lastReadTargetCompleted: target.completed,
            }),
      };
    });
}

interface MigrationVerifyOutcome {
  readonly report: MigrationVerifyReport | null;
  readonly error: string | null;
  readonly errorCode: string | null;
}

/** Verification turns any read/write failure into an outcome; apply stays a separate step. */
export async function runVerification(
  db: LocalDataHandle,
  input: {
    readonly batchId: string;
    readonly mode?: MigrationVerifyMode;
    readonly expectations?: readonly MigrationVerificationExpectation[];
  },
  fallbackError: string,
): Promise<MigrationVerifyOutcome> {
  const { verifyProviderMigration } = await import('@/data/migration-repository');
  return verifyProviderMigration(db, input).then(
    (result) =>
      result.ok
        ? { report: result.value, error: null, errorCode: null }
        : {
            report: null,
            error: fallbackError,
            errorCode: result.error.code,
          },
    () => ({
      report: null,
      error: fallbackError,
      errorCode: null,
    }),
  );
}
