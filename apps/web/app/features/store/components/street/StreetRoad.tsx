import { Card, CardContent, cn } from '@app/design-system';
import { useMemo, type KeyboardEvent, type Ref } from 'react';

import { isQuickLookToggleKey } from '@/features/quick-look/grid-keyboard.js';
import { createLongPress, type LongPress } from '@/lib/long-press.js';

import type { StoreSource } from '../../model/store-source.js';
import type { StorePlace } from '../../model/streets.js';
import { Shop } from '../shop/Shop.js';
import { useShopCopy } from '../shop/use-shop-copy.js';
import { usePlaceNames } from '../use-place-names.js';
import { shopForKey, type DrawnShops } from './street-walk.js';

/** The width a shop has on the street, for the loading twin too. */
export const SHOP_WIDTH = 'w-64 shrink-0 desktop:w-72';

interface StreetRoadProps {
  readonly ref: Ref<HTMLDivElement>;
  readonly places: readonly StorePlace[];
  readonly count: number;
  readonly selected: number;
  readonly drawn: DrawnShops;
  readonly onWalk: (index: number) => void;
  readonly onWalkWithFocus: (index: number) => void;
  readonly onOpen: (sourceId: string) => void;
  readonly onQuickLook: (source: StoreSource) => void;
}

/**
 * The shops, on native scrolling. All of them are buttons in one tab stop, so a screen reader
 * and the keyboard reach every source; only the shops near the reader are drawn.
 */
export function StreetRoad({
  ref,
  places,
  count,
  selected,
  drawn,
  onWalk,
  onWalkWithFocus,
  onOpen,
  onQuickLook,
}: StreetRoadProps) {
  const names = usePlaceNames();
  const longPress = useMemo(() => createLongPress(), []);
  const onKey = (event: KeyboardEvent, source: StoreSource) => {
    if (isQuickLookToggleKey(event)) {
      event.preventDefault();
      onQuickLook(source);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const next = shopForKey(selected, event.key, count);
    if (next === null) return;
    event.preventDefault();
    onWalkWithFocus(next);
  };
  return (
    <div
      ref={ref}
      data-testid="street-road"
      className="absolute inset-0 flex snap-x snap-mandatory items-end overflow-x-auto overflow-y-hidden overscroll-x-contain pb-5 scrollbar-none tablet:snap-none"
    >
      {places.map((place) => {
        const street = names.street(place.language);
        const kind = place.kind === null ? null : names.kind(place.kind);
        return (
          <div key={place.key} className="flex shrink-0 items-end">
            <Arch title={kind ?? street} street={kind === null ? null : street} />
            <ul
              aria-label={kind === null ? street : `${street} · ${kind}`}
              className="flex shrink-0 items-end"
            >
              {place.sources.map((source, offset) => {
                const index = place.first + offset;
                return (
                  <li key={source.id} className="flex shrink-0 items-end">
                    <StreetShop
                      source={source}
                      isSelected={index === selected}
                      isDrawn={index >= drawn.from && index <= drawn.to}
                      longPress={longPress}
                      onOpen={() => {
                        onWalk(index);
                        onOpen(source.id);
                      }}
                      onHold={() => onQuickLook(source)}
                      onKey={(event) => onKey(event, source)}
                      onReach={() => {
                        if (index !== selected) onWalk(index);
                      }}
                    />
                    <Lamp />
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {/* Room for the last shop to stand in the middle of a phone. */}
      <span aria-hidden="true" className="w-1/3 shrink-0 tablet:w-4" />
    </div>
  );
}

function StreetShop({
  source,
  isSelected,
  isDrawn,
  longPress,
  onOpen,
  onHold,
  onKey,
  onReach,
}: {
  readonly source: StoreSource;
  readonly isSelected: boolean;
  readonly isDrawn: boolean;
  readonly longPress: LongPress;
  readonly onOpen: () => void;
  readonly onHold: () => void;
  readonly onKey: (event: KeyboardEvent) => void;
  readonly onReach: () => void;
}) {
  return (
    <div data-stop="" className={cn(SHOP_WIDTH, 'group relative snap-center')}>
      {isDrawn ? <ShopSign source={source} /> : null}
      <div className={cn('street-shop origin-bottom', !isSelected && 'scale-95')}>
        <Shop
          source={source}
          drawn={isDrawn}
          className="touch-hold"
          tabIndex={isSelected ? 0 : -1}
          aria-current={isSelected ? 'true' : undefined}
          onClick={(event) => {
            if (!longPress.swallowsClick(event)) onOpen();
          }}
          onKeyDown={onKey}
          onFocus={(event) => {
            // A pointer is already at the shop; moving it away would lose the click.
            if (event.currentTarget.matches(':focus-visible')) onReach();
          }}
          onPointerDown={(event) => longPress.onPointerDown(event, onHold)}
          onPointerMove={longPress.onPointerMove}
          onPointerUp={longPress.onPointerEnd}
          onPointerCancel={longPress.onPointerEnd}
          onPointerLeave={longPress.onPointerEnd}
          onContextMenu={(event) => longPress.onContextMenu(event, onHold)}
        />
      </div>
    </div>
  );
}

/** What a shop sells, over its roof while a mouse or the focus is on it. The dock says it too. */
function ShopSign({ source }: { readonly source: StoreSource }) {
  const copy = useShopCopy(source);
  if (source.pitch === null) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-4 bottom-full street-sign hidden translate-y-2 opacity-0 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100 desktop:block"
    >
      <Card>
        <CardContent className="flex flex-col gap-0.5 px-3 py-2">
          <p className="type-meta line-clamp-2 font-semibold">{source.pitch}</p>
          <p className="type-meta truncate text-muted-foreground">
            {[copy.kind, copy.languages].filter((part) => part !== null).join(' · ')}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

/** The gate of a street, or of one type in a long street. The list has the same name. */
function Arch({ title, street }: { readonly title: string; readonly street: string | null }) {
  return (
    <div aria-hidden="true" className="relative mx-3 h-60 w-36 shrink-0">
      <span className="absolute inset-x-4 inset-y-0 border-x-6 border-edge" />
      <span className="edge absolute inset-x-0 top-0 flex flex-col rounded-control bg-primary px-2 py-2 text-center text-primary-foreground">
        {street === null ? null : <span className="type-meta truncate">{street}</span>}
        <span className="type-label line-clamp-2 font-bold wrap-anywhere">{title}</span>
      </span>
    </div>
  );
}

function Lamp() {
  return (
    <span aria-hidden="true" className="flex w-8 shrink-0 flex-col items-center">
      <span className="size-5 rounded-full border-2 border-edge bg-primary" />
      <span className="h-32 w-1 bg-edge" />
    </span>
  );
}
