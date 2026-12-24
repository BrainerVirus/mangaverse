import { Button, ListRow, Skeleton } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { Link, useSearch } from '@tanstack/react-router';

import { selectMainAction, type StoreActions } from '../model/store-actions.js';
import type { StoreSource } from '../model/store-source.js';
import { useShopCopy } from './shop/use-shop-copy.js';
import { SourceMark } from './SourceMark.js';
import { ACTION_LABELS } from './store-labels.js';

/**
 * One height for every row, and lines that never wrap, so a state or a late answer moves no
 * other row. The status has the whole width under the button, because translations are long;
 * in a very narrow row the button goes below, so the name has it too.
 */
const ROW = '@container relative';
const ROW_CONTENT = 'flex min-h-28 items-center gap-3 @xs:min-h-22 @sm:min-h-16';
/** Between the two widths only the name is beside the button; the other lines go under both. */
const NAMES = 'flex w-full min-w-0 flex-col gap-0.5 @xs:contents @sm:flex @sm:w-auto @sm:flex-1';

/** The button for what the source can do now, or nothing. */
export function SourceActionButton({
  source,
  actions,
  offline,
  busy,
  size = 'default',
}: {
  readonly source: StoreSource;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly busy: boolean;
  readonly size?: 'default' | 'sm';
}) {
  const { i18n } = useLingui();
  const main = selectMainAction(source, offline);
  if (main === null) return null;
  const label = i18n._(ACTION_LABELS[main.name]);
  // In a row of the list it repeats on every line, so it stays quiet there.
  const isQuiet = main.name === 'manage' || (main.name === 'explore' && size === 'sm');
  return (
    <Button
      type="button"
      size={size}
      variant={isQuiet ? 'outline' : 'default'}
      className="relative z-10 shrink-0"
      aria-label={`${label} ${source.name}`}
      aria-busy={busy}
      disabled={!main.enabled || busy}
      onClick={() => actions[main.name](source.id)}
    >
      {label}
    </Button>
  );
}

/** One source in the directory: the row opens its details, the button does its main action. */
export function SourceRow({
  source,
  actions,
  offline,
  busy,
}: {
  readonly source: StoreSource;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly busy: boolean;
}) {
  const copy = useShopCopy(source);
  // Beside open details another source takes their place, so Back still closes them.
  const isReplacing = useSearch({
    strict: false,
    select: (search) => search.source !== undefined,
  });
  const status = [copy.sign ?? copy.install, copy.plaque].filter((part) => part !== null);
  return (
    <ListRow as="li" tone="card" padding="md" className={ROW} data-source={source.id}>
      <div className={ROW_CONTENT}>
        <SourceMark source={source} />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
          <div className={NAMES}>
            <Link
              to="/extensions"
              search={(previous) => ({ view: previous.view, source: source.id })}
              replace={isReplacing}
              state={(previous) =>
                isReplacing ? previous : { ...previous, navigationOpener: 'extensions' }
              }
              resetScroll={false}
              aria-label={copy.label}
              className="type-label min-w-0 truncate @xs:flex-1 @sm:flex-none after:absolute after:inset-0 after:rounded-control hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {source.name}
            </Link>
            <p
              aria-hidden="true"
              className="type-meta truncate text-muted-foreground @xs:order-1 @xs:w-full @sm:order-none @sm:w-auto"
            >
              {[copy.kind, copy.languages].filter((part) => part !== null).join(' · ') || '—'}
            </p>
          </div>
          <p
            aria-hidden="true"
            className="type-meta w-full truncate pb-1.5 text-muted-foreground @xs:order-1 @xs:pb-0"
          >
            {status.join(' · ')}
          </p>
          <SourceActionButton
            source={source}
            actions={actions}
            offline={offline}
            busy={busy}
            size="sm"
          />
        </div>
      </div>
    </ListRow>
  );
}

/** Holds a row's exact box while the list loads. */
export function SourceRowPlaceholder() {
  return (
    <ListRow as="li" tone="card" padding="md" className={ROW} aria-hidden="true">
      <div className={ROW_CONTENT}>
        <Skeleton className="size-12 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      </div>
    </ListRow>
  );
}
