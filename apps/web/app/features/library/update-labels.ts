import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { notify } from '@app/design-system';
import { formatters } from '@/i18n/formatters';
import type { LibraryUpdateItem, LibraryUpdateReport } from './update-queue.js';

function updateStatusCount(
  i18n: I18n,
  status: 'queued' | 'running' | 'done' | 'failed' | 'skipped' | 'cancelled',
  count: number,
): string {
  switch (status) {
    case 'queued':
      return i18n._(msg({ id: 'library.updates.count.queued', message: `${count} queued` }));
    case 'running':
      return i18n._(msg({ id: 'library.updates.count.running', message: `${count} running` }));
    case 'done':
      return i18n._(
        msg({
          id: 'library.updates.count.done',
          message: plural(count, { one: '# done', other: '# done' }),
        }),
      );
    case 'failed':
      return i18n._(
        msg({
          id: 'library.updates.count.failed',
          message: plural(count, { one: '# failed', other: '# failed' }),
        }),
      );
    case 'skipped':
      return i18n._(
        msg({
          id: 'library.updates.count.skipped',
          message: plural(count, { one: '# skipped', other: '# skipped' }),
        }),
      );
    case 'cancelled':
      return i18n._(
        msg({
          id: 'library.updates.count.cancelled',
          message: plural(count, { one: '# cancelled', other: '# cancelled' }),
        }),
      );
  }
}

export function isProblem(item: LibraryUpdateItem): boolean {
  return item.status === 'failed' || item.status === 'skipped';
}

export function summarize(
  report: LibraryUpdateReport | undefined,
  running: boolean,
  i18n: I18n,
): string {
  if (running) {
    const items = report?.items ?? [];
    const counts = ['queued', 'running', 'done', 'failed', 'skipped', 'cancelled'] as const;
    const parts = counts
      .map((status) => ({
        status,
        count: items.filter((item) => item.status === status).length,
      }))
      .filter((entry) => entry.count > 0)
      .map((entry) => updateStatusCount(i18n, entry.status, entry.count));
    const summary =
      parts.length === 0
        ? i18n._(msg({ id: 'library.updates.starting', message: 'starting' }))
        : parts.join(' · ');
    return i18n._(
      msg({ id: 'library.updates.checking', message: `Checking for updates… ${summary}.` }),
    );
  }
  if (report === undefined) {
    return i18n._(
      msg({
        id: 'library.updates.hint',
        message: 'Check your providers for new chapters.',
      }),
    );
  }

  const checked = report.items.filter((item) => item.status === 'done').length;
  const newChapters = report.items.reduce((sum, item) => sum + item.newChapterCount, 0);
  const updatedChapters = report.items.reduce((sum, item) => sum + item.updatedChapterCount, 0);
  const failed = report.items.filter((item) => item.status === 'failed').length;
  const skipped = report.items.filter((item) => item.status === 'skipped').length;
  const parts = [
    i18n._(
      msg({
        id: 'library.updates.checked',
        message: plural(checked, { one: '# checked', other: '# checked' }),
      }),
    ),
    i18n._(
      msg({
        id: 'library.updates.newChapters',
        message: plural(newChapters, { one: '# new chapter', other: '# new chapters' }),
      }),
    ),
  ];
  if (updatedChapters > 0) {
    parts.push(
      i18n._(
        msg({
          id: 'library.updates.updatedChapters',
          message: plural(updatedChapters, {
            one: '# updated chapter',
            other: '# updated chapters',
          }),
        }),
      ),
    );
  }
  if (failed > 0) {
    parts.push(
      i18n._(
        msg({
          id: 'library.updates.failedCount',
          message: plural(failed, { one: '# failed', other: '# failed' }),
        }),
      ),
    );
  }
  if (skipped > 0) {
    parts.push(
      i18n._(
        msg({
          id: 'library.updates.skippedCount',
          message: plural(skipped, { one: '# skipped', other: '# skipped' }),
        }),
      ),
    );
  }
  const summary = parts.join(' · ');
  return report.status === 'cancelled'
    ? `${i18n._(msg({ id: 'library.updates.cancelledLabel', message: 'Cancelled' }))} · ${summary}`
    : summary;
}

/** "checked 2 hours ago" from the report's finish time; absent on a running or dateless report. */
export function checkedLabel(
  report: LibraryUpdateReport | undefined,
  running: boolean,
  i18n: I18n,
  short = false,
): string | undefined {
  if (running || report?.finishedAt === undefined) return undefined;
  const finished = new Date(report.finishedAt);
  if (Number.isNaN(finished.getTime())) return undefined;
  const diffMinutes = Math.round((finished.getTime() - Date.now()) / 60_000);
  const relative = short ? formatters().relativeShort : formatters().relative;
  const formatted =
    diffMinutes <= -1440
      ? relative.format(Math.round(diffMinutes / 1440), 'day')
      : diffMinutes <= -60
        ? relative.format(Math.round(diffMinutes / 60), 'hour')
        : short && diffMinutes > -1
          ? relative.format(0, 'second')
          : relative.format(diffMinutes, 'minute');
  return i18n._(msg({ id: 'library.updates.checkedLabel', message: `Checked ${formatted}` }));
}

/** "Checking 3 of 10", from the report a run keeps rewriting. */
export function progressLabel(report: LibraryUpdateReport | undefined, i18n: I18n): string {
  const items = report?.items ?? [];
  const total = items.length;
  const done = items.filter((item) => item.status !== 'queued' && item.status !== 'running').length;
  return i18n._(
    msg({
      id: 'library.updates.progress',
      comment: 'Update check progress; titles checked, then all titles.',
      message: `Checking ${done} of ${total}`,
    }),
  );
}

/** "1 failed" (or skipped) when the last check left something to fix. */
export function problemLabel(
  report: LibraryUpdateReport | undefined,
  i18n: I18n,
): string | undefined {
  const problems = (report?.items ?? []).filter(isProblem);
  if (problems.length === 0) return undefined;
  const failed = problems.filter((item) => item.status === 'failed').length;
  const skipped = problems.length;
  return failed > 0
    ? i18n._(
        msg({
          id: 'library.updates.failedCount',
          message: plural(failed, { one: '# failed', other: '# failed' }),
        }),
      )
    : i18n._(
        msg({
          id: 'library.updates.skippedCount',
          message: plural(skipped, { one: '# skipped', other: '# skipped' }),
        }),
      );
}

/** Says how a check the reader asked for ended. A failure leads to the page that can fix it. */
export function announceUpdateResult(
  report: LibraryUpdateReport | undefined,
  i18n: I18n,
  onOpenUpdates: () => void,
): void {
  if (report === undefined || report.status === 'cancelled') return;
  const summary = summarize(report, false, i18n);
  if (report.items.some(isProblem)) {
    notify.failure({
      key: 'library.updates',
      message: summary,
      action: {
        label: i18n._(msg({ id: 'library.updates.review', message: 'Review' })),
        onClick: onOpenUpdates,
      },
    });
    return;
  }
  const quiet = report.items.every(
    (item) => item.newChapterCount === 0 && item.updatedChapterCount === 0,
  );
  notify.success(
    quiet
      ? i18n._(
          msg({
            id: 'library.updates.upToDate',
            comment: 'Toast after a library check that found no new chapters.',
            message: 'Up to date',
          }),
        )
      : summary,
  );
}
