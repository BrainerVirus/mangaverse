import {
  Badge,
  Button,
  Sheet,
  SheetBody,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { Store } from 'lucide-react';

import { SheetContent } from '@/components/LocalizedChrome.js';

import { selectMainAction, type StoreActions } from '../model/store-actions.js';
import type { SourceFacts } from '../model/store-page.js';
import type { StoreSource } from '../model/store-source.js';
import { ShopDrawing } from './shop/Shop.js';
import { useShopCopy } from './shop/use-shop-copy.js';
import { SourceFactsList } from './SourceFactsList.js';
import { SourceNotice } from './SourceNotice.js';
import { SourceActionButton } from './SourceRow.js';
import { ACTION_LABELS } from './store-labels.js';

const MAX_ALTERNATIVES = 3;

export interface SourceDetailsProps {
  readonly open: boolean;
  /** `null` for a link to a source this store does not have. */
  readonly source: StoreSource | null;
  readonly facts: SourceFacts | null;
  /** Other sources to read from while this one does not respond. */
  readonly alternatives: readonly StoreSource[];
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly busy: boolean;
  readonly onOpenSource: (sourceId: string) => void;
  /** Goes to its shop; only from the list, where the street is not on screen. */
  readonly onShowOnStreet?: (() => void) | undefined;
  readonly onClose: () => void;
  /** The panel has finished sliding in (`true`) or out. */
  readonly onSettled: (open: boolean) => void;
}

/** The details of one source: full screen on a phone, a side panel from 600px. */
export function SourceDetails({ open, onClose, onSettled, source, ...props }: SourceDetailsProps) {
  const { t } = useLingui();
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      onOpenChangeComplete={onSettled}
    >
      <SheetContent
        side="right"
        layout="fixed"
        className="w-full max-w-full tablet:max-w-md"
        data-testid="source-details"
      >
        {source === null ? (
          <SheetHeader>
            <SheetTitle>
              {t({ id: 'store.details.missingTitle', message: 'This source is not in the store' })}
            </SheetTitle>
            <SheetDescription>
              {t({
                id: 'store.details.missing',
                message: 'The link may be old, or the source is not offered any more.',
              })}
            </SheetDescription>
          </SheetHeader>
        ) : (
          <Loaded {...props} source={source} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function Loaded({
  source,
  facts,
  alternatives,
  actions,
  offline,
  busy,
  onOpenSource,
  onShowOnStreet,
}: Omit<SourceDetailsProps, 'open' | 'onClose' | 'onSettled' | 'source'> & {
  readonly source: StoreSource;
}) {
  const { t, i18n } = useLingui();
  const copy = useShopCopy(source);
  const canManage =
    source.installedVersion !== null && selectMainAction(source, false)?.name !== 'manage';
  const badges = [
    copy.sign ?? copy.install,
    copy.plaque,
    source.isNew ? t({ id: 'store.details.new', message: 'New' }) : null,
    source.adult && source.origin !== 'bundled' ? '18+' : null,
  ].filter((badge) => badge !== null);
  return (
    <>
      <SheetHeader>
        <SheetTitle>{source.name}</SheetTitle>
        <SheetDescription>
          {[copy.kind, copy.languages].filter((part) => part !== null).join(' · ')}
        </SheetDescription>
      </SheetHeader>
      <SheetBody tabIndex={0}>
        <div className="flex flex-col gap-5 pb-2">
          <div className="mx-auto w-44 max-w-full">
            <ShopDrawing source={source} />
          </div>
          <div className="flex flex-wrap gap-2">
            {badges.map((badge) => (
              <Badge key={badge} size="meta" variant="soft">
                {badge}
              </Badge>
            ))}
          </div>
          <SourceNotice source={source} />
          {alternatives.length === 0 ? null : (
            <section className="flex flex-col gap-2">
              <h3 className="type-label">
                {t({ id: 'store.details.alternatives', message: 'Others in the same language' })}
              </h3>
              <ul className="flex flex-wrap gap-2">
                {alternatives.slice(0, MAX_ALTERNATIVES).map((other) => (
                  <li key={other.id}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenSource(other.id)}
                    >
                      {other.name}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {(source.description ?? source.pitch) === null ? null : (
            <p className="type-body">{source.description ?? source.pitch}</p>
          )}
          {source.releaseNotes === null ? null : (
            <section className="flex flex-col gap-1">
              <h3 className="type-label">
                {t({
                  id: 'store.details.releaseNotes',
                  comment: 'Heading over the notes of a source version, for example "1.2.0".',
                  message: `What is new in ${source.version}`,
                })}
              </h3>
              <p className="type-body text-muted-foreground">{source.releaseNotes}</p>
            </section>
          )}
          {onShowOnStreet === undefined ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={onShowOnStreet}
            >
              <Store aria-hidden="true" />
              {t({ id: 'store.details.onStreet', message: 'See it on the street' })}
            </Button>
          )}
          {facts === null ? null : <SourceFactsList source={source} facts={facts} />}
        </div>
      </SheetBody>
      <SheetFooter>
        {canManage ? (
          <Button type="button" variant="outline" onClick={() => actions.manage(source.id)}>
            {i18n._(ACTION_LABELS.manage)}
          </Button>
        ) : null}
        <SourceActionButton source={source} actions={actions} offline={offline} busy={busy} />
      </SheetFooter>
    </>
  );
}
