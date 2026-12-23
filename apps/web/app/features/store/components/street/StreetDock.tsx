import { Button, Skeleton } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { selectMainAction, type StoreActions } from '../../model/store-actions.js';
import type { StoreSource } from '../../model/store-source.js';
import { useShopCopy } from '../shop/use-shop-copy.js';
import { SourceActionButton } from '../SourceRow.js';
import { useSourceNotice } from '../use-source-notice.js';

/** One box for every shop: each line has its place, so walking moves nothing. */
const DOCK = 'flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:gap-6';
/** On a phone the facts and the text have the whole width; wider, the steps lead both lines. */
const WORDS =
  'flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 tablet:relative tablet:block';
const NAME = 'type-heading flex h-12 min-w-0 flex-1 items-center tablet:h-6 tablet:pl-28';
const STEPS = 'flex shrink-0 gap-2 tablet:absolute tablet:top-0 tablet:left-0';
const FACTS =
  'type-meta line-clamp-2 h-9 w-full text-muted-foreground tablet:line-clamp-1 tablet:h-5 tablet:pl-28';
const TEXT = 'type-body line-clamp-2 h-11 w-full tablet:mt-1';
const MAIN = 'flex min-w-0 flex-1 flex-col tablet:w-44 tablet:flex-none';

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
  const facts = [
    copy.sign ?? copy.install,
    source.isNew ? t({ id: 'store.details.new', message: 'New' }) : null,
    copy.plaque,
    copy.kind,
    copy.languages,
    source.adult && source.origin !== 'bundled' ? '18+' : null,
  ].filter((fact) => fact !== null);
  const hasMain = selectMainAction(source, offline) !== null;
  return (
    <section
      aria-label={t({ id: 'store.dock.label', message: 'The shop you are at' })}
      data-testid="street-dock"
      className={DOCK}
    >
      <div className={WORDS}>
        <h2 className={NAME}>
          <span className="line-clamp-2 tablet:line-clamp-1">{source.name}</span>
        </h2>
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
        <p className={FACTS}>{facts.join(' · ')}</p>
        <p className={TEXT}>{notice ?? source.pitch ?? source.description}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className={hasMain ? undefined : 'flex-1 tablet:flex-none'}
          onClick={onOpen}
        >
          {t({ id: 'store.action.details', message: 'Details' })}
        </Button>
        {hasMain ? (
          <div className={MAIN}>
            <SourceActionButton source={source} actions={actions} offline={offline} busy={busy} />
          </div>
        ) : (
          <span aria-hidden="true" className="hidden w-44 tablet:block" />
        )}
      </div>
    </section>
  );
}

export function StreetDockPlaceholder() {
  return (
    <div aria-hidden="true" className={DOCK}>
      <div className={WORDS}>
        <div className={NAME}>
          <Skeleton className="h-5 w-40 max-w-full" />
        </div>
        <div className={STEPS}>
          <Skeleton className="size-10 pointer-coarse:size-11" />
          <Skeleton className="size-10 pointer-coarse:size-11" />
        </div>
        <div className={FACTS}>
          <Skeleton className="h-3 w-56 max-w-full" />
        </div>
        <div className={TEXT}>
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <Skeleton className="h-10 w-24 pointer-coarse:h-11" />
        <Skeleton className="h-10 flex-1 pointer-coarse:h-11 tablet:w-44 tablet:flex-none" />
      </div>
    </div>
  );
}
