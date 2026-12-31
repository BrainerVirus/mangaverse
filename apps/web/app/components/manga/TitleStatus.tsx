import { useLingui } from '@lingui/react/macro';
import type { MangaStatus } from '@app/shared';
import { cn } from '@app/design-system';
import { TITLE_STATUSES, titleStatusLabel } from './title-status.js';

/** Whether a title is still being written: a small shape and a word, nothing when nobody says. */
export function TitleStatus({
  status,
  className,
}: {
  readonly status: MangaStatus | undefined;
  readonly className?: string;
}) {
  const { i18n } = useLingui();
  if (status === undefined || status === 'unknown') return null;
  const Icon = TITLE_STATUSES[status].icon;
  return (
    <span data-title-status={status} className={cn('flex min-w-0 items-center gap-1', className)}>
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{titleStatusLabel(status, i18n)}</span>
    </span>
  );
}
