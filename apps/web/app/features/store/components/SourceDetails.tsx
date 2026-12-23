import {
  Badge,
  Button,
  cn,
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
import { SourceContentFlags, SourceFactsList } from './SourceFactsList.js';
import { SourceNotice } from './SourceNotice.js';
import { SourceActionButton } from './SourceRow.js';
import { Moon, Pavement } from './street/StreetScene.js';
import { ACTION_LABELS } from './store-labels.js';

const MAX_ALTERNATIVES = 3;

export interface SourceDetailsProps {
  readonly open: boolean;
  /** Beside a street that stays usable, instead of over the page. */
  readonly docked: boolean;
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
export function SourceDetails({
  open,
  docked,
  onClose,
  onSettled,
  source,
  ...props
}: SourceDetailsProps) {
  const { t } = useLingui();
  return (
    <Sheet
      open={open}
      modal={!docked}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      onOpenChangeComplete={onSettled}
    >
      <SheetContent
        side="right"
        layout="fixed"
        closeOnArt={source !== null}
        className="w-full max-w-full tablet:max-w-107.5 desktop:max-w-115"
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
          <Loaded {...props} source={source} docked={docked} />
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
  docked,
}: Omit<SourceDetailsProps, 'open' | 'onClose' | 'onSettled' | 'source'> & {
  readonly source: StoreSource;
}) {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  const hasFooter = hasActions(source, offline);
  return (
    <>
      <SheetBody tabIndex={0} className={cn('-mx-6 -mt-6', !hasFooter && '-mb-6')}>
        <Stage source={source} />
        <div className="flex flex-col gap-5 px-6 pt-5 pb-2">
          <SheetHeader>
            {/* From the street another shop takes its place while the focus stays there. */}
            <SheetTitle {...(docked ? { 'aria-live': 'polite' } : {})}>{source.name}</SheetTitle>
            <SheetDescription>
              {[copy.languages, copy.kind].filter((part) => part !== null).join(' · ')}
            </SheetDescription>
          </SheetHeader>
          <Badges source={source} />
          <SourceNotice source={source} />
          <Alternatives sources={alternatives} onOpenSource={onOpenSource} />
          {(source.description ?? source.pitch) === null ? null : (
            <p className="type-body">{source.description ?? source.pitch}</p>
          )}
          {facts === null ? null : <SourceContentFlags facts={facts} />}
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
      {hasFooter ? (
        <Actions source={source} actions={actions} offline={offline} busy={busy} />
      ) : null}
    </>
  );
}

/** The same shop on a piece of the street. */
function Stage({ source }: { readonly source: StoreSource }) {
  return (
    <div
      aria-hidden="true"
      className="@container-size relative flex street-stage-height shrink-0 items-end justify-center overflow-hidden bg-linear-to-b from-background to-muted pb-6.5"
    >
      <Moon />
      <div className="relative street-stage-shop">
        <ShopDrawing source={source} />
      </div>
      <Pavement />
    </div>
  );
}

function Badges({ source }: { readonly source: StoreSource }) {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  const badges = [
    copy.sign ?? (source.installedVersion === null ? null : copy.install),
    copy.plaque,
    source.isNew ? t({ id: 'store.details.new', message: 'New' }) : null,
    source.adult && source.origin !== 'bundled' ? '18+' : null,
  ].filter((badge) => badge !== null);
  if (badges.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {badges.map((badge) => (
        <Badge key={badge} size="meta" variant="soft">
          {badge}
        </Badge>
      ))}
    </div>
  );
}

function Alternatives({
  sources,
  onOpenSource,
}: {
  readonly sources: readonly StoreSource[];
  readonly onOpenSource: (sourceId: string) => void;
}) {
  const { t } = useLingui();
  if (sources.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="type-label">
        {t({ id: 'store.details.alternatives', message: 'Others in the same language' })}
      </h3>
      <ul className="flex flex-wrap gap-2">
        {sources.slice(0, MAX_ALTERNATIVES).map((other) => (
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
  );
}

const canManage = (source: StoreSource) =>
  source.installedVersion !== null && selectMainAction(source, false)?.name !== 'manage';
const hasActions = (source: StoreSource, offline: boolean) =>
  canManage(source) || selectMainAction(source, offline) !== null;

function Actions({
  source,
  actions,
  offline,
  busy,
}: Pick<SourceDetailsProps, 'actions' | 'offline' | 'busy'> & { readonly source: StoreSource }) {
  const { i18n } = useLingui();
  return (
    <SheetFooter>
      {canManage(source) ? (
        <Button type="button" variant="outline" onClick={() => actions.manage(source.id)}>
          {i18n._(ACTION_LABELS.manage)}
        </Button>
      ) : null}
      {selectMainAction(source, offline) !== null ? (
        <div className="flex flex-1 flex-col">
          <SourceActionButton source={source} actions={actions} offline={offline} busy={busy} />
        </div>
      ) : null}
    </SheetFooter>
  );
}
