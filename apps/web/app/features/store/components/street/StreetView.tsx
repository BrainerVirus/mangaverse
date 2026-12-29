import { cn, Kbd, Skeleton } from '@app/design-system';
import type { ContentSelection } from '@app/shared';
import { useLingui } from '@lingui/react/macro';
import { Link } from '@tanstack/react-router';
import { List } from 'lucide-react';
import type { ReactNode } from 'react';

import type { StoreActions } from '../../model/store-actions.js';
import type { StoreSource } from '../../model/store-source.js';
import { selectPlaces, selectStreets, type StorePlace } from '../../model/streets.js';
import { ShopPlaceholder } from '../shop/ShopPlaceholder.js';
import { usePlaceNames } from '../use-place-names.js';
import { StreetDock, StreetDockPlaceholder } from './StreetDock.js';
import { SHOP_WIDTH, StreetRoad } from './StreetRoad.js';
import { StreetScene } from './StreetScene.js';
import { useStreetWalk } from './use-street-walk.js';

/** The scene grows in it on a phone. It goes from edge to edge of the page. */
const STREET = '@container flex flex-col max-tablet:grow';
const COUNTER =
  'flex shrink-0 flex-col gap-2.5 border-t bg-surface page-frame pt-3.5 pb-2.5 tablet:gap-4 tablet:py-4';
const JUMPS =
  '-mx-4 -my-1 flex gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain px-4 py-1 scrollbar-none touch-pan-x touch-pan-y tablet:-mx-1 tablet:px-1';
const JUMP =
  'inline-flex h-11 items-center gap-1.5 rounded-full bg-muted px-3.5 type-label whitespace-nowrap hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none desktop:pointer-fine:h-10';

export interface StreetViewProps {
  /** At least MangaDex, which comes with the app. */
  readonly sources: readonly StoreSource[];
  readonly contentLanguages: ContentSelection;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly isBusy: (sourceId: string) => boolean;
  /** The source whose details are open. */
  readonly openId: string | undefined;
  /** The open details lie over the right side of the street and its dock. */
  readonly covered?: boolean;
  /** Floats over the pavement, so it moves nothing when it comes or goes and hides no sign. */
  readonly notice?: ReactNode;
  /** Where the reader was: a shop from this session, else the street of the last visit. */
  readonly startShop: string | null;
  readonly startStreet: string | null;
  readonly onArrive: (sourceId: string, placeKey: string) => void;
  readonly onOpen: (sourceId: string) => void;
  readonly onQuickLook: (source: StoreSource) => void;
}

/** The store as a street: it only draws, the model decides order, streets and actions. */
export function StreetView({
  sources,
  contentLanguages,
  actions,
  offline,
  isBusy,
  openId,
  covered = false,
  notice,
  startShop,
  startStreet,
  onArrive,
  onOpen,
  onQuickLook,
}: StreetViewProps) {
  const { t, i18n } = useLingui();
  const places = selectPlaces(selectStreets(sources, { contentLanguages, locale: i18n.locale }));
  const shops = places.flatMap((place) => place.sources);
  const placeAt = (index: number) =>
    places.find((place) => index < place.first + place.sources.length);
  const known = (id: string | null | undefined) => shops.find((shop) => shop.id === id)?.id;
  const { road, farLayer, nearLayer, selected, drawn, walkTo, walkWithFocus } = useStreetWalk({
    sourceIds: shops.map((shop) => shop.id),
    signs: places.map((place) => `${place.key}:${place.first}`).join('\n'),
    startId:
      known(openId) ??
      known(startShop) ??
      places.find((place) => place.key === startStreet)?.sources[0]?.id ??
      null,
    openId,
    onArrive: (index) => {
      const shop = shops[index];
      const place = placeAt(index);
      if (shop !== undefined && place !== undefined) onArrive(shop.id, place.key);
    },
  });
  const source = shops[selected];
  if (source === undefined) return null;
  /** Open details show the shop the reader steps to. */
  const follow = (index: number) => {
    const next = shops[index];
    if (openId !== undefined && next !== undefined) onOpen(next.id);
  };
  return (
    <section
      aria-label={t({ id: 'store.street.label', message: 'Street of shops' })}
      className={STREET}
      data-testid="store-street"
    >
      <StreetScene farLayer={farLayer} nearLayer={nearLayer}>
        <StreetRoad
          ref={road}
          places={places}
          count={shops.length}
          selected={selected}
          drawn={drawn}
          covered={covered}
          onWalk={walkTo}
          onWalkWithFocus={(index) => {
            walkWithFocus(index);
            follow(index);
          }}
          onOpen={onOpen}
          onQuickLook={onQuickLook}
        />
        <div
          className={cn(
            'pointer-events-none absolute inset-x-4 bottom-1 tablet:inset-x-6 desktop:inset-x-8',
            covered && 'pr-115',
          )}
        >
          {notice}
        </div>
      </StreetScene>
      <div className={COUNTER}>
        <StreetDock
          source={source}
          actions={actions}
          offline={offline}
          busy={isBusy(source.id)}
          covered={covered}
          onOpen={() => onOpen(source.id)}
        />
        <StreetJumps places={places} current={placeAt(selected)} onJump={walkTo} />
      </div>
    </section>
  );
}

/** One tap to each street, or to each type of a long one. */
function StreetJumps({
  places,
  current,
  onJump,
}: {
  readonly places: readonly StorePlace[];
  readonly current: StorePlace | undefined;
  readonly onJump: (index: number) => void;
}) {
  const { t } = useLingui();
  const names = usePlaceNames();
  return (
    <nav aria-label={t({ id: 'store.street.jumps', message: 'Streets' })}>
      <ul className={JUMPS}>
        {places.map((place) => {
          const street = names.chip(place.language);
          return (
            <li key={place.key} className="shrink-0">
              <button
                type="button"
                className={JUMP}
                aria-current={place.key === current?.key ? 'location' : undefined}
                onClick={() => onJump(place.first)}
              >
                {place.kind === null ? street : `${street} · ${names.kind(place.kind)}`}
                {/* The space keeps the count apart when it is read out. */}{' '}
                <span className="type-meta text-muted-foreground tabular-nums">
                  {place.sources.length}
                </span>
              </button>
            </li>
          );
        })}
        <li className="shrink-0">
          <Link to="/extensions" search={{ view: 'list' }} className={JUMP}>
            <List aria-hidden="true" className="size-4" />
            {t({ id: 'store.view.list', message: 'List' })}
          </Link>
        </li>
      </ul>
    </nav>
  );
}

/** The street's keys, at the end of the page. */
export function StreetKeys() {
  const { t } = useLingui();
  const keys = [
    { keys: ['←', '→'], label: t({ id: 'store.keys.walk', message: 'Walk' }) },
    { keys: ['Enter'], label: t({ id: 'store.action.details', message: 'Details' }) },
    {
      keys: [t({ id: 'store.keys.space', comment: 'The space bar key.', message: 'Space' })],
      label: t({ id: 'store.quickLook.title', message: 'Quick look' }),
    },
    { keys: ['/'], label: t({ id: 'store.keys.search', message: 'Search' }) },
  ];
  return (
    <ul className="hidden flex-wrap gap-x-5 gap-y-2 desktop:pointer-fine:flex">
      {keys.map((hint) => (
        <li key={hint.label} className="flex items-center gap-1.5 type-meta text-muted-foreground">
          {hint.keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
          {hint.label}
        </li>
      ))}
    </ul>
  );
}

/** The street's exact boxes while the device or the first request answers. */
export function StreetPlaceholder() {
  const { t } = useLingui();
  return (
    <div className={STREET} data-testid="store-loading">
      <output className="sr-only">
        {t({ id: 'store.loading', message: 'Loading the store' })}
      </output>
      <StreetScene>
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-end justify-center gap-5 overflow-hidden pb-6.5 tablet:justify-start tablet:pl-4 desktop:pl-6"
        >
          {['a', 'b', 'c', 'd', 'e'].map((key) => (
            <div key={key} className={SHOP_WIDTH}>
              <ShopPlaceholder />
            </div>
          ))}
        </div>
      </StreetScene>
      <div className={COUNTER}>
        <StreetDockPlaceholder />
        <div aria-hidden="true" className="flex gap-1.5">
          <Skeleton className="h-11 w-24 desktop:pointer-fine:h-10" />
          <Skeleton className="h-11 w-24 desktop:pointer-fine:h-10" />
        </div>
      </div>
    </div>
  );
}
