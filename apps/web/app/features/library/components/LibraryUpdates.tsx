import { useLingui } from '@lingui/react/macro';
import type { RefObject } from 'react';
import {
  Button,
  Sheet,
  SheetBody,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Tooltip,
} from '@app/design-system';
import { ClipboardList, RotateCw, TriangleAlert } from '@app/design-system/icons';
import { SheetContent } from '@/components/LocalizedChrome';
import { checkedLabel, problemLabel, progressLabel } from '../update-labels.js';
import {
  DigestBody,
  type LibraryUpdatesControl,
  type UpdateDigestProps,
} from './LibrarySections.js';

interface UpdateActionProps {
  readonly updates: LibraryUpdatesControl;
  readonly disabled: boolean;
  readonly onReview: () => void;
}

/**
 * The check as an icon beside Search and Filters, from the tablet class up; a phone pulls. It always
 * checks, and carries a dot when the last check left problems; while one runs it turns and opens the
 * progress instead.
 */
export function UpdateCheckButton({ updates, disabled, onReview }: UpdateActionProps) {
  const { t, i18n } = useLingui();
  const { report, status, onCheck } = updates;
  const running = status === 'running';
  const problem = running ? undefined : problemLabel(report, i18n);
  const check = t({ id: 'library.updates.check', message: 'Check for updates' });
  const review = t({ id: 'library.updates.review', message: 'Review' });
  const state = running ? progressLabel(report, i18n) : problem;
  return (
    <div className="max-tablet:hidden">
      <Tooltip content={state ?? checkedLabel(report, false, i18n, true) ?? check} side="bottom">
        <Button
          type="button"
          variant="ghost"
          size="title"
          className="relative"
          aria-label={
            running ? `${state}. ${review}` : state === undefined ? check : `${check}. ${state}`
          }
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (disabled) return;
            if (running) onReview();
            else onCheck();
          }}
        >
          <RotateCw aria-hidden className={running ? 'motion-safe:animate-spin' : undefined} />
          {problem === undefined ? null : (
            <span aria-hidden className="absolute end-2 top-2 size-2 rounded-badge bg-primary" />
          )}
        </Button>
      </Tooltip>
    </div>
  );
}

/** The filter sheet's own: when titles were checked, what went wrong, and a phone's check without a pull. */
export function SheetUpdateActions({ updates, disabled, onReview }: UpdateActionProps) {
  const { t, i18n } = useLingui();
  const { report, status, onCheck } = updates;
  const running = status === 'running';
  const problem = running ? undefined : problemLabel(report, i18n);
  const checked = checkedLabel(report, running, i18n, true);
  const review = t({ id: 'library.updates.review', message: 'Review' });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="tablet:hidden"
        disabled={running || disabled}
        onClick={onCheck}
      >
        <RotateCw aria-hidden />
        {t({ id: 'library.updates.check', message: 'Check for updates' })}
      </Button>
      {running || problem !== undefined ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`${running ? progressLabel(report, i18n) : problem}. ${review}`}
          onClick={onReview}
        >
          {running ? (
            <ClipboardList aria-hidden />
          ) : (
            <TriangleAlert aria-hidden className="text-destructive" />
          )}
          {running ? progressLabel(report, i18n) : problem}
        </Button>
      ) : null}
      {checked === undefined ? null : (
        <span className="type-meta text-muted-foreground">{checked}</span>
      )}
    </div>
  );
}

/** What a pull uncovers above the page: how to refresh, then how far the check is. */
export function PullIndicator({
  updates,
  indicatorRef,
}: {
  readonly updates: LibraryUpdatesControl;
  readonly indicatorRef: RefObject<HTMLDivElement | null>;
}) {
  const { t, i18n } = useLingui();
  const running = updates.status === 'running';
  return (
    <div
      ref={indicatorRef}
      data-pull-indicator
      aria-hidden
      className="group pointer-events-none absolute inset-x-0 -top-14 flex h-14 items-center justify-center gap-2 type-meta text-muted-foreground opacity-0"
    >
      <RotateCw
        className={
          running
            ? 'size-4 motion-safe:animate-spin'
            : 'size-4 transition-transform group-data-armed:rotate-180 motion-reduce:transition-none'
        }
      />
      {/* One cell for every label, so the icon keeps its place when they swap. */}
      <span className="grid">
        <span
          className={
            running
              ? 'invisible col-start-1 row-start-1'
              : 'col-start-1 row-start-1 group-data-armed:invisible'
          }
        >
          {t({ id: 'library.pull.idle', message: 'Pull to refresh' })}
        </span>
        <span
          className={
            running
              ? 'invisible col-start-1 row-start-1'
              : 'col-start-1 row-start-1 invisible group-data-armed:visible'
          }
        >
          {t({ id: 'library.pull.armed', message: 'Release to refresh' })}
        </span>
        {running ? (
          <span className="col-start-1 row-start-1">{progressLabel(updates.report, i18n)}</span>
        ) : null}
      </span>
    </div>
  );
}

/** The last or running check in full, over the page. */
export function UpdateReviewSheet({
  digest,
  open,
  onOpenChange,
}: {
  readonly digest: UpdateDigestProps;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <output aria-live="polite" className="sr-only">
        {digest.updates.status === 'running' && !open
          ? t({ id: 'palette.updatesRunning', message: 'Checking for updates…' })
          : null}
      </output>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" layout="fixed">
          <SheetHeader>
            <SheetTitle>{t({ id: 'library.updates.title', message: 'Updates' })}</SheetTitle>
            <SheetDescription>
              {t({
                id: 'library.updates.hint',
                message: 'Check your shops for new chapters.',
              })}
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <div className="flex flex-col gap-4 pb-4">
              <DigestBody {...digest} />
            </div>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </>
  );
}
