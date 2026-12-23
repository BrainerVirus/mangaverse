import { Button, Kbd, Skeleton } from '@app/design-system';
import type { ContentSelection } from '@app/shared';
import { useLingui } from '@lingui/react/macro';

import type { StoreActions } from '../../model/store-actions.js';
import type { StoreSource } from '../../model/store-source.js';
import { selectPlaces, selectStreets, type StorePlace } from '../../model/streets.js';
import { ShopPlaceholder } from '../shop/ShopPlaceholder.js';
import { usePlaceNames } from '../use-place-names.js';
import { StreetDock, StreetDockPlaceholder } from './StreetDock.js';
import { SHOP_WIDTH, StreetRoad } from './StreetRoad.js';
import { StreetScene } from './StreetScene.js';
import { useStreetWalk } from './use-street-walk.js';

const JUMPS = '-m-1 flex gap-2 overflow-x-auto overscroll-x-contain p-1 scrollbar-none';

export interface StreetViewProps {
  /** At least MangaDex, which comes with the app. */
  readonly sources: readonly StoreSource[];
  readonly contentLanguages: ContentSelection;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly isBusy: (sourceId: string) => boolean;
  /** The source whose details are open. */
  readonly openId: string | undefined;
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
  return (
    <section
      aria-label={t({ id: 'store.street.label', message: 'Street of sources' })}
      className="flex flex-col gap-4"
      data-testid="store-street"
    >
      <StreetScene farLayer={farLayer} nearLayer={nearLayer}>
        <StreetRoad
          ref={road}
          places={places}
          count={shops.length}
          selected={selected}
          drawn={drawn}
          onWalk={walkTo}
          onWalkWithFocus={walkWithFocus}
          onOpen={onOpen}
          onQuickLook={onQuickLook}
        />
      </StreetScene>
      <StreetDock
        source={source}
        actions={actions}
        offline={offline}
        busy={isBusy(source.id)}
        hasPrevious={selected > 0}
        hasNext={selected < shops.length - 1}
        onStep={(step) => walkTo(selected + step)}
        onOpen={() => onOpen(source.id)}
      />
      <StreetJumps places={places} current={placeAt(selected)} onJump={walkTo} />
      <StreetKeys />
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
          const isCurrent = place.key === current?.key;
          const street = names.street(place.language);
          return (
            <li key={place.key} className="shrink-0">
              <Button
                type="button"
                size="sm"
                variant={isCurrent ? 'secondary' : 'outline'}
                aria-current={isCurrent ? 'location' : undefined}
                onClick={() => onJump(place.first)}
              >
                {place.kind === null ? street : `${street} · ${names.kind(place.kind)}`}
                {/* The space keeps the count apart when it is read out. */}{' '}
                <span className="tabular-nums">{place.sources.length}</span>
              </Button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function StreetKeys() {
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
    <div className="flex flex-col gap-4" data-testid="store-loading">
      <output className="sr-only">
        {t({ id: 'store.loading', message: 'Loading the store' })}
      </output>
      <StreetScene>
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-end justify-center gap-8 overflow-hidden pb-5 tablet:justify-start tablet:pl-42"
        >
          {['a', 'b', 'c', 'd', 'e'].map((key) => (
            <div key={key} className={SHOP_WIDTH}>
              <ShopPlaceholder />
            </div>
          ))}
        </div>
      </StreetScene>
      <StreetDockPlaceholder />
      <div aria-hidden="true" className="flex gap-2">
        <Skeleton className="h-9 w-24 pointer-coarse:h-11" />
        <Skeleton className="h-9 w-24 pointer-coarse:h-11" />
      </div>
      <span aria-hidden="true" className="hidden h-5 desktop:pointer-fine:block" />
    </div>
  );
}
