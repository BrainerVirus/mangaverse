// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { MigrationPreviewReport } from '@/data/migration-repository';

import { buildMigrationExpectations } from './verify-migration.js';

describe('buildMigrationExpectations', () => {
  it('keeps the preflight baseline for unblocked titles only', () => {
    const preview: MigrationPreviewReport = {
      sourceProviderId: 'source',
      targetProviderId: 'target',
      downloadPolicy: 'keep_on_source',
      canApply: true,
      items: [
        {
          mangaId: 'm1' as never,
          canonicalTitle: 'Solo Leveling',
          sourceProviderId: 'source',
          sourceProviderMangaId: 'source-1',
          targetProviderId: 'target',
          targetProviderMangaId: 'target-1',
          willAddMapping: true,
          willUpdateDefault: true,
          willUpdateActive: true,
          libraryEntryPresent: true,
          libraryLastReadChapterId: 'ch12',
          sourceChapterCount: 12,
          targetChapterCount: 2,
          downloads: {
            policy: 'keep_on_source',
            totalCount: 4,
            offlineCount: 3,
            pendingCount: 1,
            failedCount: 0,
            chapterIds: ['ch1', 'ch2', 'ch3', 'ch4'],
          },
          lastRead: {
            status: 'comparable',
            source: {
              chapterId: 'ch12',
              index: 12,
              title: 'Ch 12',
              readPercent: 64,
              completed: false,
            },
            target: {
              chapterId: 'tch12',
              index: 12,
              title: 'Ch 12',
              readPercent: null,
              completed: false,
            },
            sourceChapterCount: 12,
            targetChapterCount: 2,
            sourceReadStateCount: 5,
            transfersReadState: false,
          },
          blocked: false,
          issues: [],
        },
        {
          mangaId: 'm2' as never,
          canonicalTitle: 'Blocked',
          sourceProviderId: 'source',
          sourceProviderMangaId: 'source-2',
          targetProviderId: 'target',
          targetProviderMangaId: 'target-2',
          willAddMapping: false,
          willUpdateDefault: false,
          willUpdateActive: false,
          libraryEntryPresent: true,
          sourceChapterCount: 1,
          targetChapterCount: 0,
          downloads: {
            policy: 'keep_on_source',
            totalCount: 0,
            offlineCount: 0,
            pendingCount: 0,
            failedCount: 0,
            chapterIds: [],
          },
          lastRead: {
            status: 'no_source_progress',
            source: null,
            target: null,
            sourceChapterCount: 1,
            targetChapterCount: 0,
            sourceReadStateCount: 0,
            transfersReadState: false,
          },
          blocked: true,
          issues: [{ code: 'migration.target_collision', message: 'Collision', severity: 'error' }],
        },
      ],
    };

    expect(buildMigrationExpectations(preview)).toEqual([
      {
        mangaId: 'm1',
        libraryEntryExpected: true,
        sourceChapterCount: 12,
        targetChapterCount: 2,
        downloadCount: 4,
        offlineDownloadCount: 3,
        downloadChapterIds: ['ch1', 'ch2', 'ch3', 'ch4'],
        sourceReadStateCount: 5,
        lastReadStatus: 'comparable',
        lastReadChapterId: 'ch12',
        lastReadSourceChapterId: 'ch12',
        lastReadSourceReadPercent: 64,
        lastReadSourceCompleted: false,
        lastReadTargetChapterId: 'tch12',
        lastReadTargetReadPercent: null,
        lastReadTargetCompleted: false,
      },
    ]);
  });

  it('defaults optional preview fields safely for old fixtures', () => {
    const preview = {
      sourceProviderId: 'source',
      targetProviderId: 'target',
      canApply: true,
      items: [{ mangaId: 'm1', blocked: false }],
    } as unknown as MigrationPreviewReport;
    expect(buildMigrationExpectations(preview)).toEqual([
      {
        mangaId: 'm1',
        libraryEntryExpected: true,
        sourceChapterCount: 0,
        targetChapterCount: 0,
        downloadCount: 0,
        offlineDownloadCount: 0,
        downloadChapterIds: [],
        sourceReadStateCount: 0,
        lastReadStatus: 'no_source_progress',
        lastReadChapterId: null,
      },
    ]);
  });
});
