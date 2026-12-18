import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type {
  MigrationVerificationItem,
  MigrationVerifyMode,
  MigrationVerifyStatus,
} from '@/data/migration-repository';

export type VerificationLineStatus = 'ok' | 'warning' | 'error' | 'info';

export interface VerificationLine {
  readonly key: string;
  readonly status: VerificationLineStatus;
  readonly text: string;
}

const STATUS_LABELS: Readonly<Record<MigrationVerifyStatus, MessageDescriptor>> = {
  passed: msg({ id: 'migration.verify.status.passed', message: 'passed' }),
  warning: msg({ id: 'migration.verify.status.warning', message: 'warning' }),
  failed: msg({ id: 'migration.verify.status.failed', message: 'failed' }),
};

export function verificationStatusLabel(status: MigrationVerifyStatus, i18n: I18n): string {
  return i18n._(STATUS_LABELS[status]);
}

const LINE_STATUS_LABELS: Readonly<Record<VerificationLineStatus, MessageDescriptor>> = {
  ok: msg({ id: 'migration.verify.line.ok', message: 'OK' }),
  warning: msg({ id: 'migration.verify.line.warning', message: 'Warning' }),
  error: msg({ id: 'migration.verify.line.error', message: 'Error' }),
  info: msg({ id: 'migration.verify.line.info', message: 'Info' }),
};

export function verificationLineStatusLabel(status: VerificationLineStatus, i18n: I18n): string {
  return i18n._(LINE_STATUS_LABELS[status]);
}

function mappingLines(
  item: MigrationVerificationItem,
  mode: MigrationVerifyMode,
  i18n: I18n,
): VerificationLine[] {
  const lines: VerificationLine[] = [];
  if (!item.sourceMappingPresent) {
    lines.push({
      key: 'source-mapping-missing',
      status: 'error',
      text: i18n._(
        msg({ id: 'migration.verify.sourceMissing', message: 'Source mapping is missing.' }),
      ),
    });
  }
  if (!item.targetMappingPresent) {
    lines.push({
      key: 'target-mapping-missing',
      status: mode === 'applied' ? 'error' : 'warning',
      text:
        mode === 'applied'
          ? i18n._(
              msg({
                id: 'migration.verify.mapping.missing',
                message: 'Target mapping is missing.',
              }),
            )
          : i18n._(
              msg({
                id: 'migration.verify.rollback.targetMissing',
                message: 'Target mapping is no longer present.',
              }),
            ),
    });
  } else {
    lines.push({
      key: 'target-mapping-present',
      status: 'ok',
      text:
        mode === 'applied'
          ? i18n._(
              msg({
                id: 'migration.verify.mapping.ok',
                message: 'Target mapping is present.',
              }),
            )
          : i18n._(
              msg({
                id: 'migration.verify.rollback.targetKept',
                message: 'Target mappings remain available.',
              }),
            ),
    });
  }
  if (mode === 'applied') {
    if (item.defaultPointerOk && item.activePointerOk) {
      lines.push({
        key: 'pointers-ok',
        status: 'ok',
        text: i18n._(
          msg({
            id: 'migration.verify.pointers.ok',
            message: 'Default and active providers point to the target.',
          }),
        ),
      });
    } else {
      if (!item.defaultPointerOk) {
        lines.push({
          key: 'default-pointer-mismatch',
          status: 'error',
          text: i18n._(
            msg({
              id: 'migration.verify.pointers.defaultMismatch',
              message: 'The default provider does not point to the target.',
            }),
          ),
        });
      }
      if (!item.activePointerOk) {
        lines.push({
          key: 'active-pointer-mismatch',
          status: 'error',
          text: i18n._(
            msg({
              id: 'migration.verify.pointers.activeMismatch',
              message: 'The active provider does not point to the target.',
            }),
          ),
        });
      }
    }
  } else if (item.defaultPointerOk && item.activePointerOk) {
    lines.push({
      key: 'rollback-pointers-ok',
      status: 'ok',
      text: i18n._(
        msg({
          id: 'migration.verify.rollback.pointers.ok',
          message: 'Previous provider mappings are restored.',
        }),
      ),
    });
  } else {
    lines.push({
      key: 'rollback-pointers-mismatch',
      status: 'error',
      text: i18n._(
        msg({
          id: 'migration.verify.rollback.pointers.mismatch',
          message: 'Provider mappings were not restored to their previous state.',
        }),
      ),
    });
  }
  return lines;
}

function chapterLines(
  item: MigrationVerificationItem,
  mode: MigrationVerifyMode,
  i18n: I18n,
): VerificationLine[] {
  const lines: VerificationLine[] = [];
  const expectedSource = item.expectedSourceChapterCount;
  const expectedTarget = item.expectedTargetChapterCount;
  const sourceLost =
    item.sourceMappingPresent &&
    expectedSource !== null &&
    item.sourceChapterCount < expectedSource;
  const targetLost = expectedTarget !== null && item.targetChapterCount < expectedTarget;
  if (sourceLost) {
    const actual = item.sourceChapterCount;
    const expected = expectedSource ?? 0;
    lines.push({
      key: 'chapters-source-lost',
      status: 'error',
      text: i18n._(
        msg({
          id: 'migration.verify.chapters.lostSource',
          message: `Source chapters are missing (found ${actual}, expected ${expected}).`,
        }),
      ),
    });
  }
  if (targetLost) {
    const actual = item.targetChapterCount;
    const expected = expectedTarget ?? 0;
    lines.push({
      key: 'chapters-target-lost',
      status: 'error',
      text: i18n._(
        msg({
          id: 'migration.verify.chapters.lostTarget',
          message: `Target chapters are missing (found ${actual}, expected ${expected}).`,
        }),
      ),
    });
  }
  if (!sourceLost && !targetLost && item.sourceMappingPresent) {
    const sourceCount = item.sourceChapterCount;
    const targetCount = item.targetChapterCount;
    lines.push({
      key: 'chapters-kept',
      status: 'ok',
      text: i18n._(
        msg({
          id: 'migration.verify.chapters.ok',
          message: `Source chapters kept: ${sourceCount}. Target chapters: ${targetCount}.`,
        }),
      ),
    });
  }
  if (mode === 'applied' && item.targetChapterCount === 0) {
    lines.push({
      key: 'chapters-target-empty',
      status: 'info',
      text: i18n._(
        msg({
          id: 'migration.verify.chapters.targetEmpty',
          message:
            'Target has no chapters yet; they load from the new source when the title opens.',
        }),
      ),
    });
  }
  return lines;
}

function libraryLines(item: MigrationVerificationItem, i18n: I18n): VerificationLine[] {
  const lines: VerificationLine[] = [];
  if (item.libraryEntryExpected && !item.libraryEntryPresent) {
    lines.push({
      key: 'library-missing',
      status: 'error',
      text: i18n._(
        msg({ id: 'migration.verify.library.missing', message: 'Library entry is missing.' }),
      ),
    });
    return lines;
  }
  if (!item.libraryEntryPresent) return lines;
  if (item.lastReadResolves === false) {
    lines.push({
      key: 'last-read-missing',
      status: 'error',
      text: i18n._(
        msg({
          id: 'migration.verify.library.lastReadMissing',
          message: 'The last-read chapter no longer exists.',
        }),
      ),
    });
    return lines;
  }
  lines.push({
    key: 'library-continue',
    status: item.continueResolves ? 'ok' : 'warning',
    text: item.continueResolves
      ? i18n._(
          msg({
            id: 'migration.verify.library.continue',
            message: 'Library entry is readable; continue resolves.',
          }),
        )
      : i18n._(
          msg({
            id: 'migration.verify.library.continueUnresolved',
            message: 'Continue chapter could not be resolved.',
          }),
        ),
  });
  return lines;
}

function readLines(item: MigrationVerificationItem, i18n: I18n): VerificationLine[] {
  const lines: VerificationLine[] = [];
  switch (item.readStateStatus) {
    case 'preserved': {
      const hasChapter =
        item.lastReadChapterIndex !== undefined &&
        item.lastReadPercent !== undefined &&
        item.lastReadPercent !== null;
      if (hasChapter) {
        const index = item.lastReadChapterIndex ?? 0;
        const percent = Math.round(item.lastReadPercent ?? 0);
        lines.push({
          key: 'read-preserved',
          status: 'ok',
          text: i18n._(
            msg({
              id: 'migration.verify.read.preserved',
              message: `Reading progress stays on the old source (Ch. ${index}, ${percent}%).`,
            }),
          ),
        });
      } else {
        lines.push({
          key: 'read-preserved-generic',
          status: 'ok',
          text: i18n._(
            msg({
              id: 'migration.verify.read.preservedGeneric',
              message: 'Reading progress stays on the old source.',
            }),
          ),
        });
      }
      break;
    }
    case 'changed':
      lines.push({
        key: 'read-changed',
        status: 'warning',
        text: i18n._(
          msg({
            id: 'migration.verify.read.changed',
            message: 'Reading progress changed since preflight.',
          }),
        ),
      });
      break;
    case 'lost':
      lines.push({
        key: 'read-lost',
        status: 'error',
        text: i18n._(
          msg({
            id: 'migration.verify.read.lost',
            message: 'Reading progress expected from preflight is missing.',
          }),
        ),
      });
      break;
    case 'none': {
      if (item.sourceReadStateCount > 0) {
        const count = item.sourceReadStateCount;
        lines.push({
          key: 'read-observed',
          status: 'info',
          text: i18n._(
            msg({
              id: 'migration.verify.read.observed',
              message: `${count} reading progress record(s) stay on the old source; progress is not copied to the target.`,
            }),
          ),
        });
      } else {
        lines.push({
          key: 'read-none',
          status: 'info',
          text: i18n._(
            msg({
              id: 'migration.verify.read.none',
              message: 'No reading progress to compare; existing progress stays on the old source.',
            }),
          ),
        });
      }
      break;
    }
  }
  if (item.lastReadChanged) {
    lines.push({
      key: 'last-read-changed',
      status: 'warning',
      text: i18n._(
        msg({
          id: 'migration.verify.read.lastReadChanged',
          message: 'The last-read chapter changed since preflight.',
        }),
      ),
    });
  }
  if (item.targetReadStateUnchanged === false) {
    lines.push({
      key: 'target-read-changed',
      status: 'warning',
      text: i18n._(
        msg({
          id: 'migration.verify.read.targetChanged',
          message: "The target chapter's existing progress changed since preflight.",
        }),
      ),
    });
  }
  return lines;
}

function downloadLines(item: MigrationVerificationItem, i18n: I18n): VerificationLine[] {
  const lines: VerificationLine[] = [];
  switch (item.downloadsStatus) {
    case 'retained':
      if (item.downloadCount > 0) {
        const count = item.downloadCount;
        const offline = item.offlineDownloadCount;
        lines.push({
          key: 'downloads-retained',
          status: 'ok',
          text: i18n._(
            msg({
              id: 'migration.verify.downloads.retained',
              message: `Downloads kept on the old source: ${count} (${offline} offline).`,
            }),
          ),
        });
      } else {
        lines.push({
          key: 'downloads-none',
          status: 'info',
          text: i18n._(
            msg({
              id: 'migration.verify.downloads.none',
              message: 'No downloads on the old source; nothing to retain.',
            }),
          ),
        });
      }
      break;
    case 'changed': {
      const actual = item.downloadCount;
      const expected = item.expectedDownloadCount ?? 0;
      lines.push({
        key: 'downloads-changed',
        status: 'warning',
        text: i18n._(
          msg({
            id: 'migration.verify.downloads.changed',
            message: `Downloads on the old source changed since preflight (now ${actual}, expected ${expected}).`,
          }),
        ),
      });
      break;
    }
    case 'lost': {
      const actual = item.downloadCount;
      const expected = item.expectedDownloadCount ?? 0;
      lines.push({
        key: 'downloads-lost',
        status: 'error',
        text: i18n._(
          msg({
            id: 'migration.verify.downloads.lost',
            message: `Downloads on the old source are missing (found ${actual}, expected ${expected}).`,
          }),
        ),
      });
      break;
    }
    case 'none':
      lines.push({
        key: 'downloads-none',
        status: 'info',
        text: i18n._(
          msg({
            id: 'migration.verify.downloads.none',
            message: 'No downloads on the old source; nothing to retain.',
          }),
        ),
      });
      break;
  }
  if (item.orphanDownloadCount > 0) {
    lines.push({
      key: 'downloads-orphaned',
      status: 'error',
      text: i18n._(
        msg({
          id: 'migration.verify.downloads.orphan',
          message: 'Downloads are missing their chapters.',
        }),
      ),
    });
  }
  return lines;
}

/** Localized verification detail lines for one title, ordered grouping first failures last. */
export function verificationItemLines(
  item: MigrationVerificationItem,
  mode: MigrationVerifyMode,
  i18n: I18n,
): VerificationLine[] {
  const lines = [
    ...mappingLines(item, mode, i18n),
    ...chapterLines(item, mode, i18n),
    ...libraryLines(item, i18n),
    ...readLines(item, i18n),
    ...downloadLines(item, i18n),
  ];
  return [...lines].sort((a, b) => linePriority(a.status) - linePriority(b.status));
}

function linePriority(status: VerificationLineStatus): number {
  if (status === 'error') return 0;
  if (status === 'warning') return 1;
  if (status === 'info') return 2;
  return 3;
}
