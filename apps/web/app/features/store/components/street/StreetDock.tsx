import { Button, Skeleton } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';

import { selectMainAction, type StoreActions } from '../../model/store-actions.js';
import type { StoreSource } from '../../model/store-source.js';
import { useShopCopy } from '../shop/use-shop-copy.js';
import { SourceBadges } from '../SourceBadges.js';
import { SourceActionButton } from '../SourceRow.js';
import { useSourceNotice } from '../use-source-notice.js';

/**
 * One box for every shop: each line has its place, so walking moves nothing. It is a row where the
 * street is wide enough.
 */
const DOCK = 'flex flex-col gap-2 @phone:gap-2.5 @xl:flex-row @xl:items-center @xl:gap-6';
/** On the narrowest phones the badges have a line of their own, so a long one never cuts the name. */
const HEAD = 'flex h-18 flex-col overflow-hidden @phone:h-13';
const TITLE = 'flex shrink-0 flex-col gap-x-2 @phone:h-8 @phone:flex-row @phone:items-center';
const NAME = 'type-title min-w-0 truncate pb-0.5';
const BADGES = 'order-1 flex shrink-0 items-center gap-1.5 empty:hidden @phone:order-none';
const FACTS = 'type-meta h-5 shrink-0 truncate text-muted-foreground';
const TEXT = 'type-body line-clamp-2 h-11 @phone:mt-1';
const ACTIONS = 'flex shrink-0 gap-2.5';
const MAIN = 'flex flex-1 flex-col @xl:flex-none';

interface StreetDockProps {
  readonly source: StoreSource;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly busy: boolean;
  /** Its buttons are under the open details, which have the same ones. */
  readonly covered?: boolean;
  readonly onOpen: () => void;
}

/** The shop the reader is at: what it is, how it is, and what can be done, without gestures. */
export function StreetDock({
  source,
  actions,
  offline,
  busy,
  covered = false,
  onOpen,
}: StreetDockProps) {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  const notice = useSourceNotice(source);
  const hasMain = selectMainAction(source, offline) !== null;
  const text = notice ?? source.pitch ?? source.description ?? copy.plaque;
  return (
    <section
      aria-label={t({ id: 'store.dock.label', message: 'The shop you are at' })}
      data-testid="street-dock"
      className={DOCK}
    >
      <div className="min-w-0 flex-1">
        {/* Another shop is another text, not this one moved. */}
        <div key={source.id} className={HEAD}>
          <div className={TITLE}>
            <h2 className={NAME}>{source.name}</h2>
            <div className={BADGES}>
              <SourceBadges source={source} single />
            </div>
          </div>
          <p className={FACTS}>
            {[copy.languages, copy.kind].filter((fact) => fact !== null).join(' · ')}
          </p>
        </div>
        <p className={TEXT}>{text}</p>
      </div>
      <div className={ACTIONS} inert={covered}>
        {hasMain ? (
          <div className={MAIN}>
            <SourceActionButton source={source} actions={actions} offline={offline} busy={busy} />
          </div>
        ) : null}
        <Button
          // Alone it has the whole row, which is another button and not this one moved.
          key={String(hasMain)}
          type="button"
          variant="outline"
          className="flex-1 @xl:flex-none"
          onClick={onOpen}
        >
          {t({
            id: 'store.action.enter',
            comment: 'Button: go into this shop, which opens the details of the source.',
            message: 'Enter',
          })}
        </Button>
      </div>
    </section>
  );
}

export function StreetDockPlaceholder() {
  return (
    <div aria-hidden="true" className={DOCK}>
      <div className="min-w-0 flex-1">
        <div className={HEAD}>
          <div className="flex h-8 shrink-0 items-center">
            <Skeleton className="h-5 w-40 max-w-full" />
          </div>
          <div className="flex h-5 shrink-0 items-center">
            <Skeleton className="h-3 w-56 max-w-full" />
          </div>
        </div>
        <div className={TEXT}>
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
      </div>
      <div className={ACTIONS}>
        <Skeleton className="h-10 flex-1 pointer-coarse:h-11 @xl:w-24 @xl:flex-none" />
        <Skeleton className="h-10 flex-1 pointer-coarse:h-11 @xl:w-24 @xl:flex-none" />
      </div>
    </div>
  );
}
