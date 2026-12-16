import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { MigrationPreviewReport } from '@/data/migration-repository';
import type { MigrationConfidenceBand } from './types.js';

type PreviewIssue = MigrationPreviewReport['items'][number]['issues'][number];

/**
 * Migration preview copy keyed by the data layer's stable issue `code`; an
 * unknown code keeps the data layer's text so a new issue never goes blank.
 */
const ISSUE_MESSAGES: Readonly<Record<string, MessageDescriptor>> = {
  'migration.same_provider': msg({
    id: 'migration.issue.sameProvider',
    message: 'Source and target providers must be different.',
  }),
  'migration.manga_missing': msg({
    id: 'migration.issue.mangaMissing',
    message: 'Manga identity was not found.',
  }),
  'migration.source_mapping_missing': msg({
    id: 'migration.issue.sourceMappingMissing',
    message: 'This title is not linked to the selected source provider.',
  }),
  'migration.target_collision': msg({
    id: 'migration.issue.targetCollision',
    message: 'Target provider manga id is already linked to a different title.',
  }),
  'migration.target_exists': msg({
    id: 'migration.issue.targetExists',
    message: 'Target provider mapping already exists for this title.',
  }),
  'migration.source_chapters': msg({
    id: 'migration.issue.sourceChapters',
    message:
      'Downloaded or cached chapters from the source provider may not transfer automatically.',
  }),
};

export function migrationIssueText(issue: PreviewIssue, i18n: I18n): string {
  const descriptor = ISSUE_MESSAGES[issue.code];
  return descriptor === undefined ? issue.message : i18n._(descriptor);
}

const SEVERITY_LABELS: Readonly<Record<PreviewIssue['severity'], MessageDescriptor>> = {
  error: msg({ id: 'migration.severity.error', message: 'error' }),
  warning: msg({ id: 'migration.severity.warning', message: 'warning' }),
  info: msg({ id: 'migration.severity.info', message: 'info' }),
};

export function migrationSeverityLabel(severity: PreviewIssue['severity'], i18n: I18n): string {
  return i18n._(SEVERITY_LABELS[severity]);
}

const BAND_LABELS: Readonly<Record<MigrationConfidenceBand, MessageDescriptor>> = {
  exact: msg({ id: 'migration.band.exact', message: 'exact' }),
  high: msg({ id: 'migration.band.high', message: 'high' }),
  medium: msg({ id: 'migration.band.medium', message: 'medium' }),
  low: msg({ id: 'migration.band.low', message: 'low' }),
};

export function migrationBandLabel(band: MigrationConfidenceBand, i18n: I18n): string {
  return i18n._(BAND_LABELS[band]);
}
