import type { BackupValidationResult } from '@app/shared';
import { createAppError, validateBackupDocument } from '@app/shared';

export type ParsedBackupFileResult = BackupValidationResult & {
  /** The raw JSON object as read, so preview can report refused legacy fields. */
  readonly sourceDocument?: unknown;
};

export function parseBackupFileContent(content: string): ParsedBackupFileResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    const message = 'Backup file is not valid JSON.';
    return {
      ok: false,
      error: createAppError({ code: 'backup.invalid', message }),
      issues: [{ path: '', code: 'backup.invalid', message }],
      refusedSettings: [],
    };
  }

  const result = validateBackupDocument(parsed);
  return result.ok ? { ...result, sourceDocument: parsed } : result;
}
