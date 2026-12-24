import { Button, cn, Skeleton } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { Check, ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';

import { selectMainAction, type StoreActions } from '../../model/store-actions.js';
import type { StoreSource } from '../../model/store-source.js';
import { useShopCopy } from '../shop/use-shop-copy.js';
import { SourceActionButton } from '../SourceRow.js';
import { useSourceNotice } from '../use-source-notice.js';

/**
 * One box for every shop: each line has its place, so walking moves nothing. It is a row where the
 * street is wide enough, which it is not beside open details in a small window.
 */
const DOCK = 'relative flex flex-col gap-2.5 @xl:flex-row @xl:items-center @xl:gap-6';
/**
 * The name, then the state and the facts; in a row the state is beside the name. On the narrowest
 * phones the facts have a line of their own, so a long state never cuts them.
 */
const HEAD =
  'flex h-16 flex-wrap content-start items-center gap-x-2 overflow-hidden @phone:h-11 @phone:pr-26 @xl:pr-0';
const NAME = 'type-heading h-6 w-full truncate pr-26 @phone:pr-0 @xl:w-auto @xl:max-w-1/2';
const STAMPS = 'peer flex h-5 w-full gap-x-2 pr-26 empty:hidden @phone:contents';
const FACTS =
  'type-meta h-5 w-full truncate text-muted-foreground peer-empty:pr-26 @phone:w-auto @phone:min-w-0 @phone:flex-1 @phone:peer-empty:pr-0 @xl:w-full @xl:flex-none';
const TEXT = 'type-body mt-1 line-clamp-2 h-11';
/** In a column they take the free corner beside the name; in a row the end, where nothing moves them. */
const STEPS = 'absolute top-0 right-0 flex shrink-0 gap-2 @xl:static';
const ACTIONS = 'flex shrink-0 gap-2.5';
const MAIN = 'flex flex-1 flex-col @xl:flex-none';

interface StreetDockProps {
  readonly source: StoreSource;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly busy: boolean;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  readonly onStep: (step: -1 | 1) => void;
  readonly onOpen: () => void;
}

/** The shop the reader is at: what it is, how it is, and what can be done, without gestures. */
export function StreetDock({
  source,
  actions,
  offline,
  busy,
  hasPrevious,
  hasNext,
  onStep,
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
          <h2 className={NAME}>{source.name}</h2>
          <div className={STAMPS}>
            <StateStamps source={source} />
          </div>
          <p className={FACTS}>
            {[copy.languages, copy.kind].filter((fact) => fact !== null).join(' · ')}
          </p>
        </div>
        <p className={TEXT}>{text}</p>
      </div>
      <div className={ACTIONS}>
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
          {t({ id: 'store.action.details', message: 'Details' })}
        </Button>
      </div>
      <div className={STEPS}>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-disabled={!hasPrevious}
          aria-label={t({ id: 'store.street.previous', message: 'Previous shop' })}
          onClick={() => {
            if (hasPrevious) onStep(-1);
          }}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-disabled={!hasNext}
          aria-label={t({ id: 'store.street.next', message: 'Next shop' })}
          onClick={() => {
            if (hasNext) onStep(1);
          }}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
}

const STAMP =
  'inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 type-meta font-semibold';
const PLAIN = 'bg-foreground text-background';

/** What is special about the shop now. One that can just be installed has none. */
function StateStamps({ source }: { readonly source: StoreSource }) {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  const isUpdate = source.state.kind === 'update';
  const isDown = source.notRespondingSince !== null;
  return (
    <>
      {isDown || copy.sign !== null ? (
        <span className={cn(STAMP, isDown ? 'bg-destructive text-destructive-foreground' : PLAIN)}>
          {isDown ? <TriangleAlert aria-hidden="true" className="size-3" /> : null}
          {copy.sign}
        </span>
      ) : null}
      {copy.sign === null && source.installedVersion !== null ? (
        <span className={cn(STAMP, isUpdate ? 'bg-primary text-primary-foreground' : PLAIN)}>
          {isUpdate ? null : <Check aria-hidden="true" className="size-3" />}
          {copy.install}
        </span>
      ) : null}
      {source.isNew ? (
        <span className={cn(STAMP, PLAIN)}>{t({ id: 'store.details.new', message: 'New' })}</span>
      ) : null}
      {source.adult && source.origin !== 'bundled' ? (
        <span className={cn(STAMP, PLAIN)}>18+</span>
      ) : null}
    </>
  );
}

export function StreetDockPlaceholder() {
  return (
    <div aria-hidden="true" className={DOCK}>
      <div className="min-w-0 flex-1">
        <div className={HEAD}>
          <Skeleton className="h-5 w-40 max-w-full" />
          <Skeleton className="h-3 w-56 max-w-full" />
        </div>
        <div className={TEXT}>
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
      </div>
      <div className={ACTIONS}>
        <Skeleton className="h-10 flex-1 pointer-coarse:h-11 @xl:w-24 @xl:flex-none" />
        <Skeleton className="h-10 flex-1 pointer-coarse:h-11 @xl:w-24 @xl:flex-none" />
      </div>
      <div className={STEPS}>
        <Skeleton className="size-10 pointer-coarse:size-11" />
        <Skeleton className="size-10 pointer-coarse:size-11" />
      </div>
    </div>
  );
}
