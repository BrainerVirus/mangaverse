import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { RestorePreviewReport } from '@/data/backup-repository';

type PreviewIssue = RestorePreviewReport['previewIssues'][number];
type Severity = PreviewIssue['severity'];

/**
 * Restore preview copy keyed by the data layer's stable issue `code`. The data
 * layer keeps English text for its own tests and logs; the page renders these.
 * An unknown code keeps the data layer's text, so a new issue never goes blank.
 */
const ISSUE_MESSAGES: Readonly<Record<string, MessageDescriptor>> = {
  'restore.duplicate_remote_mapping': msg({
    id: 'backup.issue.duplicateRemoteMapping',
    message: 'Backup contains duplicate provider remote ids.',
  }),
  'restore.duplicate_mapping_id': msg({
    id: 'backup.issue.duplicateMappingId',
    message: 'Backup contains the same provider mapping id more than once.',
  }),
  'restore.remote_collision_with_db': msg({
    id: 'backup.issue.remoteCollision',
    message:
      'A backup provider remote id already exists in the local database under a different manga identity.',
  }),
  'restore.duplicate_category': msg({
    id: 'backup.issue.duplicateCategory',
    message: 'Backup contains the same category id more than once.',
  }),
  'restore.duplicate_chapter': msg({
    id: 'backup.issue.duplicateChapter',
    message: 'Backup contains the same chapter id more than once.',
  }),
  'restore.duplicate_chapter_release': msg({
    id: 'backup.issue.duplicateChapterRelease',
    message: 'Backup contains two chapters for the same provider mapping and release id.',
  }),
  'restore.chapter_missing_identity': msg({
    id: 'backup.issue.chapterMissingIdentity',
    message: 'Chapter references a manga identity missing from the backup document.',
  }),
  'restore.chapter_mapping_missing': msg({
    id: 'backup.issue.chapterMappingMissing',
    message: 'Chapter references a provider mapping missing from the backup document.',
  }),
  'restore.read_state_requires_chapters': msg({
    id: 'backup.issue.readStateRequiresChapters',
    message: 'Chapter progress requires the backup chapter section.',
  }),
  'restore.history_requires_chapters': msg({
    id: 'backup.issue.historyRequiresChapters',
    message: 'Reading history requires the backup chapter section.',
  }),
  'restore.library_duplicates_merged': msg({
    id: 'backup.issue.libraryDuplicatesMerged',
    message:
      'Backup contains more than one library entry for the same manga; they are merged into one on restore.',
  }),
  'restore.library_missing_identity': msg({
    id: 'backup.issue.libraryMissingIdentity',
    message: 'Library entry references a manga identity missing from the backup document.',
  }),
  'restore.library_chapter_missing': msg({
    id: 'backup.issue.libraryChapterMissing',
    message: 'Library entry resume chapter is missing from the backup document.',
  }),
  'restore.library_resume_chapter_dropped': msg({
    id: 'backup.issue.libraryResumeChapterDropped',
    message:
      'Library entry resume chapter is not kept by this older backup; the resume pointer is cleared on restore.',
  }),
  'restore.duplicate_chapter_read_state': msg({
    id: 'backup.issue.duplicateReadState',
    message: 'Backup contains read state for the same chapter more than once.',
  }),
  'restore.read_state_chapter_missing': msg({
    id: 'backup.issue.readStateChapterMissing',
    message: 'Chapter read state points at a chapter missing from the backup document.',
  }),
  'restore.read_state_chapter_mismatch': msg({
    id: 'backup.issue.readStateChapterMismatch',
    message: 'Chapter read state belongs to a different manga identity than its chapter.',
  }),
  'restore.read_state_missing_identity': msg({
    id: 'backup.issue.readStateMissingIdentity',
    message: 'Chapter read state references a manga identity missing from the backup document.',
  }),
  'restore.read_state_mapping_missing': msg({
    id: 'backup.issue.readStateMappingMissing',
    message: 'Chapter read state references a provider mapping missing from the backup document.',
  }),
  'restore.duplicate_reading_history': msg({
    id: 'backup.issue.duplicateReadingHistory',
    message: 'Backup contains the same reading-history id more than once.',
  }),
  'restore.history_chapter_missing': msg({
    id: 'backup.issue.historyChapterMissing',
    message: 'Reading history points at a chapter missing from the backup document.',
  }),
  'restore.history_chapter_mismatch': msg({
    id: 'backup.issue.historyChapterMismatch',
    message: 'Reading history belongs to a different manga identity than its chapter.',
  }),
  'restore.history_missing_identity': msg({
    id: 'backup.issue.historyMissingIdentity',
    message: 'Reading history references a manga identity missing from the backup document.',
  }),
  'restore.history_mapping_missing': msg({
    id: 'backup.issue.historyMappingMissing',
    message: 'Reading history references a provider mapping missing from the backup document.',
  }),
  'restore.duplicate_migration_history': msg({
    id: 'backup.issue.duplicateMigrationHistory',
    message: 'Backup contains the same migration-history id more than once.',
  }),
  'restore.migration_missing_identity': msg({
    id: 'backup.issue.migrationMissingIdentity',
    message: 'Migration history references a manga identity missing from the backup document.',
  }),
  'restore.missing_installed_provider': msg({
    id: 'backup.issue.missingInstalledProvider',
    message: 'Backup references a provider mapping without a matching source reference.',
  }),
  'restore.identity_title_conflict': msg({
    id: 'backup.issue.identityTitleConflict',
    message: 'An identity with the same id already exists with a different canonical title.',
  }),
  'restore.destructive.library_removed': msg({
    id: 'backup.issue.libraryRemoved',
    message: 'A manga currently in the local library is not present in the backup library list.',
  }),
  'restore.destructive.themes_removed': msg({
    id: 'backup.issue.themesRemoved',
    message: 'Restoring this backup would remove every local custom theme.',
  }),
  'restore.legacy_unverified_reference': msg({
    id: 'backup.issue.legacyUnverifiedReference',
    message:
      'This source was an unverified (unsigned) recipe on the exporting device. Restore keeps it as a reference only and never installs or trusts it; reinstall it from a signed source to verify it.',
  }),
  'restore.recipe_not_restored': msg({
    id: 'backup.issue.recipeNotRestored',
    message:
      'A recipe-backed extension in this backup is not restored or executed; install it again through the recipe review flow to run it.',
  }),
  'restore.provider_not_installed': msg({
    id: 'backup.issue.providerNotInstalled',
    message:
      'Backup references a provider that is not installed on this device; reinstall it manually to use it.',
  }),
  'restore.default_mapping_change': msg({
    id: 'backup.issue.defaultMappingChange',
    message: 'Default provider mapping differs between backup and local database.',
  }),
  'restore.destructive.categories_removed': msg({
    id: 'backup.issue.categoriesRemoved',
    message: 'Restoring this backup would remove local categories the backup does not contain.',
  }),
  'restore.destructive.read_state_replaced': msg({
    id: 'backup.issue.readStateReplaced',
    message: 'Restoring this backup would replace local chapter progress with the backup copy.',
  }),
  'restore.destructive.reading_history_replaced': msg({
    id: 'backup.issue.readingHistoryReplaced',
    message: 'Restoring this backup would replace local reading history with the backup copy.',
  }),
  'restore.destructive.migration_history_replaced': msg({
    id: 'backup.issue.migrationHistoryReplaced',
    message: 'Restoring this backup would replace local migration history with the backup copy.',
  }),
  'restore.destructive.chapters_replaced': msg({
    id: 'backup.issue.chaptersReplaced',
    message: 'Restoring this backup would replace local chapter metadata with the backup copy.',
  }),
  'restore.destructive.library_views_replaced': msg({
    id: 'backup.issue.libraryViewsReplaced',
    message: 'Restoring this backup would replace local saved views with the backup copy.',
  }),
  'restore.release_events_require_chapters': msg({
    id: 'backup.issue.releaseEventsRequireChapters',
    message: 'Release events require the backup chapter section.',
  }),
  'restore.release_event_chapter_missing': msg({
    id: 'backup.issue.releaseEventChapterMissing',
    message: 'Release event points at a chapter missing from the backup document.',
  }),
  'restore.release_event_chapter_mismatch': msg({
    id: 'backup.issue.releaseEventChapterMismatch',
    message: 'Release event belongs to a different manga identity than its chapter.',
  }),
  'restore.release_event_missing_identity': msg({
    id: 'backup.issue.releaseEventMissingIdentity',
    message: 'Release event references a manga identity missing from the backup document.',
  }),
  'restore.destructive.release_events_replaced': msg({
    id: 'backup.issue.releaseEventsReplaced',
    message: 'Restoring this backup would replace local release events with the backup copy.',
  }),
  'restore.release_baseline_missing_identity': msg({
    id: 'backup.issue.releaseBaselineMissingIdentity',
    message: 'Release baseline references a manga identity missing from the backup document.',
  }),
  'restore.release_baseline_mapping_missing': msg({
    id: 'backup.issue.releaseBaselineMappingMissing',
    message:
      'Release baseline references a provider mapping missing from its manga identity in the backup document.',
  }),
  'restore.destructive.release_baselines_replaced': msg({
    id: 'backup.issue.releaseBaselinesReplaced',
    message: 'Restoring this backup would replace local release baselines with the backup copy.',
  }),
  'restore.legacy_sections_preserved': msg({
    id: 'backup.issue.legacySectionsPreserved',
    message:
      'This backup predates categories, chapter metadata, chapter progress, reading history and migration history. Local records for those sections are kept.',
  }),
};

function detail(issue: PreviewIssue, key: string): string | undefined {
  const value = issue.details?.[key];
  return typeof value === 'string' ? value : undefined;
}

/** The localized text for one restore preview issue, keyed by code (and severity). */
export function restoreIssueText(issue: PreviewIssue, i18n: I18n): string {
  switch (issue.code) {
    case 'restore.category_missing':
      // One code, two findings: a hard reference error, or an older backup's skipped link.
      return issue.severity === 'error'
        ? i18n._(
            msg({
              id: 'backup.issue.categoryMissing',
              message: 'Library entry references a category missing from the backup document.',
            }),
          )
        : i18n._(
            msg({
              id: 'backup.issue.categoryLinkSkipped',
              message:
                'Library entry references a category that is neither in this older backup nor in the local database; the link is skipped on restore.',
            }),
          );
    case 'restore.setting_field_refused': {
      const path = detail(issue, 'path');
      if (path === undefined) return issue.message;
      return i18n._(
        msg({
          id: 'backup.issue.settingRefused',
          message: `Backup setting ${path} is not eligible for restore and was refused.`,
        }),
      );
    }
    default: {
      const descriptor = ISSUE_MESSAGES[issue.code];
      return descriptor === undefined ? issue.message : i18n._(descriptor);
    }
  }
}

const SEVERITY_LABELS: Readonly<Record<Severity, MessageDescriptor>> = {
  error: msg({ id: 'backup.severity.error', message: 'error' }),
  warning: msg({ id: 'backup.severity.warning', message: 'warning' }),
  info: msg({ id: 'backup.severity.info', message: 'info' }),
};

export function restoreSeverityLabel(severity: Severity, i18n: I18n): string {
  return i18n._(SEVERITY_LABELS[severity]);
}
