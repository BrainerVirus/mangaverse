import {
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
import { Store } from '@app/design-system/icons';

import { SheetContent } from '@/components/LocalizedChrome.js';

import { selectMainAction, type StoreActions } from '../model/store-actions.js';
import type { SourceFacts } from '../model/store-page.js';
import type { StoreSource } from '../model/store-source.js';
import { ShopDrawing } from './shop/Shop.js';
import { useShopCopy } from './shop/use-shop-copy.js';
import { SourceBadges } from './SourceBadges.js';
import { CatalogueFacts, SourceContentFlags, SourceFactsList } from './SourceFactsList.js';
import { SourceNotice } from './SourceNotice.js';
import { SourceActionButton } from './SourceRow.js';
import { Moon, Pavement } from './street/StreetScene.js';
import { ACTION_LABELS } from './store-labels.js';

export interface SourceDetailsProps {
  readonly open: boolean;
  /** Beside a street that stays usable, instead of over the page. */
  readonly docked: boolean;
  /** `null` for a link to a source this store does not have. */
  readonly source: StoreSource | null;
  readonly facts: SourceFacts | null;
  /** Goes to other sources in the same language, while this one does not respond. */
  readonly others?: { readonly language: string; readonly onSee: () => void } | undefined;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly busy: boolean;
  /** Goes to its shop; only from the list, where the street is not on screen. */
  readonly onShowOnStreet?: (() => void) | undefined;
  readonly onClose: () => void;
  /** The panel has finished sliding in (`true`) or out. */
  readonly onSettled: (open: boolean) => void;
}

/** The details of one source: an iOS-style bottom sheet on a phone, a side panel from 600px. */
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
        side={docked ? 'right' : 'auto'}
        layout="fixed"
        closeOnArt={source === null ? false : docked ? 'start' : true}
        className={cn(
          docked
            ? 'w-full max-w-full tablet:max-w-107.5 desktop:max-w-115'
            : 'tablet:max-w-107.5 desktop:max-w-115',
        )}
        data-testid="source-details"
      >
        {source === null ? (
          <SheetHeader>
            <SheetTitle>
              {t({ id: 'store.details.missingTitle', message: 'This shop is not in the store' })}
            </SheetTitle>
            <SheetDescription>
              {t({
                id: 'store.details.missing',
                message: 'The link may be old, or the shop is not offered any more.',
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
  others,
  actions,
  offline,
  busy,
  onShowOnStreet,
  docked,
}: Omit<SourceDetailsProps, 'open' | 'onClose' | 'onSettled' | 'source'> & {
  readonly source: StoreSource;
}) {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  const hasFooter = hasActions(source, offline) || others !== undefined;
  return (
    <>
      <SheetBody
        tabIndex={0}
        className={cn(
          docked ? '-mx-6 -mt-6' : '-mx-4 tablet:-mx-6 tablet:-mt-6',
          !hasFooter && (docked ? '-mb-6' : '-mb-5 tablet:-mb-6'),
        )}
      >
        <div key={source.id} className="animate-tab-panel-in motion-reduce:animate-none">
          <Stage source={source} />
          <div className="flex flex-col gap-5 px-6 pt-5 pb-2">
            <SheetHeader>
              {/* From the street another shop takes its place while the focus stays there. */}
              <SheetTitle {...(docked ? { 'aria-live': 'polite' } : {})}>{source.name}</SheetTitle>
              <SheetDescription>
                {[copy.languages, copy.kind].filter((part) => part !== null).join(' · ')}
              </SheetDescription>
            </SheetHeader>
            <div className="-mt-2 flex flex-wrap gap-1.5 empty:hidden">
              <SourceBadges source={source} verified={facts?.verified === true} />
            </div>
            <SourceNotice source={source} />
            {(source.description ?? source.pitch) === null ? null : (
              <p className="type-body">{source.description ?? source.pitch}</p>
            )}
            {facts === null ? null : <SourceContentFlags facts={facts} />}
            {source.releaseNotes === null ? null : (
              <section className="flex flex-col gap-1">
                <h3 className="type-label font-semibold">
                  {t({
                    id: 'store.details.news',
                    comment: 'Heading over the notes of a source version, for example "1.2.0".',
                    message: `What is new · v${source.version}`,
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
            {facts === null ? null : (
              <section className="flex flex-col gap-3">
                <h3 className="type-label font-semibold">
                  {t({ id: 'store.facts.title', message: 'About the shop' })}
                </h3>
                <SourceFactsList source={source} facts={facts}>
                  <CatalogueFacts source={source} facts={facts} />
                </SourceFactsList>
              </section>
            )}
          </div>
        </div>
      </SheetBody>
      {hasFooter ? (
        <Actions source={source} actions={actions} offline={offline} busy={busy} others={others} />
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
      <div className="relative street-stage-shop">
        <ShopDrawing source={source} />
      </div>
      {/* In front, as in the drawing: here the shop is what the reader came to see up close. */}
      <Moon />
      <Pavement />
    </div>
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
  others,
}: Pick<SourceDetailsProps, 'actions' | 'offline' | 'busy' | 'others'> & {
  readonly source: StoreSource;
}) {
  const { t, i18n } = useLingui();
  const language = others?.language;
  return (
    <SheetFooter className="flex-row flex-wrap">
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
      {others === undefined ? null : (
        <Button type="button" variant="outline" className="flex-1" onClick={others.onSee}>
          {t({
            id: 'store.details.others',
            comment: '{language} is a language inside a sentence, such as "Spanish".',
            message: `See others in ${language ?? ''}`,
          })}
        </Button>
      )}
    </SheetFooter>
  );
}
