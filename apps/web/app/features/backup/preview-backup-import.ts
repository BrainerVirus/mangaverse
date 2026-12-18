import type { LocalDataHandle } from '@/data/local-data-handle';
import type { RestorePreviewReport } from '@/data/backup-repository';

import { validateBackupThemeColors } from './validate-backup-themes.js';

export async function previewBackupImport(
  db: LocalDataHandle,
  input: unknown,
): Promise<RestorePreviewReport> {
  const themeIssues = validateBackupThemeColors(input);
  if (themeIssues.length > 0) {
    return {
      backupOk: false,
      backupIssues: themeIssues,
      previewIssues: [],
      schemaVersion: null,
      counts: {
        libraryEntries: 0,
        categories: 0,
        categoryMemberships: 0,
        chapters: 0,
        chapterReadStates: 0,
        readingHistory: 0,
        migrationHistory: 0,
        libraryViews: 0,
        releaseEvents: 0,
        releaseBaselines: 0,
      },
    };
  }
  const { previewBackupRestore } = await import('@/data/backup-repository');
  return previewBackupRestore(db, input);
}
