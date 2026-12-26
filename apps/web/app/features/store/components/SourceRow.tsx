import { Button, Skeleton } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { Link, useSearch } from '@tanstack/react-router';

import { selectMainAction, type StoreActions } from '../model/store-actions.js';
import type { StoreSource } from '../model/store-source.js';
import { useShopCopy } from './shop/use-shop-copy.js';
import { SourceBadges } from './SourceBadges.js';
import { SourceMark } from './SourceMark.js';
import { ACTION_LABELS } from './store-labels.js';

/** The button for what the source can do now, or nothing. */
export function SourceActionButton({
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
  const { t, i18n } = useLingui();
  const main = selectMainAction(source, offline);
  if (main === null) return null;
  const label = i18n._(ACTION_LABELS[main.name]);
  return (
    <Button
      type="button"
      variant={main.name === 'manage' || main.name === 'check' ? 'outline' : 'default'}
      aria-label={`${label} ${source.name}`}
      aria-busy={busy}
      disabled={!main.enabled || busy}
      onClick={() => actions[main.name](source.id)}
    >
      {main.enabled ? label : t({ id: 'store.action.offline', message: 'No connection' })}
    </Button>
  );
}

/** The name leaves its badge the room it needs; where both do not fit, the badge goes below. */
const ROW = 'relative flex min-h-16 items-center gap-3 border-b border-border py-2';

/** One source in the directory: a plain line that opens its details, which have its actions. */
export function SourceRow({ source }: { readonly source: StoreSource }) {
  const copy = useShopCopy(source);
  // Beside open details another source takes their place, so Back still closes them.
  const isReplacing = useSearch({
    strict: false,
    select: (search) => search.source !== undefined,
  });
  return (
    <li className={ROW} data-source={source.id}>
      <SourceMark source={source} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex max-w-full flex-col gap-0.5">
          <Link
            to="/extensions"
            search={(previous) => ({ view: previous.view, source: source.id })}
            replace={isReplacing}
            state={(previous) =>
              isReplacing ? previous : { ...previous, navigationOpener: 'extensions' }
            }
            resetScroll={false}
            aria-label={copy.label}
            className="truncate type-label font-semibold after:absolute after:inset-0 after:rounded-control hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          >
            {source.name}
          </Link>
          <p aria-hidden="true" className="truncate type-meta text-muted-foreground">
            {[copy.codes, copy.kind].filter((part) => part !== null).join(' · ') || '—'}
          </p>
        </div>
        {/* The link's name says it too. */}
        <span aria-hidden="true" className="flex max-w-full empty:hidden">
          <SourceBadges source={source} single />
        </span>
      </div>
    </li>
  );
}

/** Holds a row's exact box while the list loads. */
export function SourceRowPlaceholder() {
  return (
    <li className={ROW} aria-hidden="true">
      <Skeleton className="size-11 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </li>
  );
}
