import { Card, CardContent, cn } from '@app/design-system';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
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
export const SHOP_WIDTH = 'street-shop-width shrink-0';

interface StreetRoadProps {
  readonly ref: Ref<HTMLDivElement>;
  readonly places: readonly StorePlace[];
  readonly count: number;
  readonly selected: number;
  readonly drawn: DrawnShops;
  /** The details lie over the right side, so the street ends where they start. */
  readonly covered?: boolean;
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
  covered = false,
  onWalk,
  onWalkWithFocus,
  onOpen,
  onQuickLook,
}: StreetRoadProps) {
  const { t } = useLingui();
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
      className={cn(
        'absolute inset-y-0 left-0 flex snap-x snap-mandatory items-end overflow-x-auto overflow-y-hidden overscroll-x-contain pb-6.5 scrollbar-none touch-pan-x touch-pan-y tablet:snap-none tablet:pl-4 desktop:pl-6',
        covered ? 'right-115' : 'right-0',
      )}
    >
      {/* Room for the first and the last shop to stand in the middle of a phone. */}
      <span aria-hidden="true" className="w-1/2 shrink-0 tablet:hidden" />
      {places.map((place) => {
        const street = names.street(place.language);
        const name = place.kind === null ? street : `${street} · ${names.kind(place.kind)}`;
        const count = place.sources.length;
        return (
          <div key={place.key} className="flex h-full shrink-0 flex-col not-first-of-type:ml-6">
            <PlaceSign
              name={place.kind === null ? street : names.kind(place.kind)}
              street={place.kind === null ? null : street}
              count={t({
                id: 'store.summary.shops',
                comment: 'A source is drawn as a shop on a street.',
                message: plural(count, { one: '# shop', other: '# shops' }),
              })}
            />
            {/* The card over a hovered roof goes before the signs. Not `relative`: the walk reads where
                each shop is from the street. */}
            <ul
              aria-label={name}
              className="mt-auto flex shrink-0 items-end desktop:focus-within:z-20 desktop:hover:z-20"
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
      <span aria-hidden="true" className="w-1/2 shrink-0 tablet:w-4" />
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
      <div
        className={cn(
          'street-shop origin-bottom',
          !isSelected && 'scale-93 group-focus-within:scale-100 desktop:group-hover:scale-100',
        )}
      >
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
      className="pointer-events-none absolute bottom-full left-1/2 street-sign hidden w-52 -translate-x-1/2 translate-y-2 opacity-0 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100 desktop:block"
    >
      <Card>
        <CardContent className="flex flex-col gap-0.5 px-3 py-2">
          <p className="type-meta line-clamp-3 font-semibold">{source.pitch}</p>
          <p className="type-meta truncate text-muted-foreground">
            {[copy.codes, copy.kind].filter((part) => part !== null).join(' · ')}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * The sign of a street, or of one type in a long street. It hangs over the first shop and stays at
 * the left edge while its shops pass; the end of the street takes it away and the next sign comes.
 * Only the browser moves it. The list has the full name.
 *
 * It takes no height, so on a very short street it hangs before the roof and the shops stay on the
 * pavement. What does not fit in its one line goes to a second one that is cut off: first the
 * number, then the language of a type.
 */
function PlaceSign({
  name,
  street,
  count,
}: {
  readonly name: string;
  readonly street: string | null;
  readonly count: string;
}) {
  return (
    <div
      aria-hidden="true"
      data-testid="street-place-sign"
      className="pointer-events-none sticky left-4 z-10 -mb-14.5 flex street-place-sign flex-col self-start tablet:left-6"
    >
      <span className="mx-auto h-4 w-3/5 border-x-3 border-edge" />
      <span className="edge flex rounded-control bg-primary px-2.5 py-1.5 text-primary-foreground tablet:px-3.5">
        <span className="flex h-6 min-w-0 flex-wrap items-baseline justify-center gap-x-2 overflow-hidden">
          <span className="max-w-full truncate type-heading">{name}</span>
          {street === null ? null : (
            <span className="max-w-full truncate type-label">{street}</span>
          )}
          <span className="max-w-full truncate type-meta">{count}</span>
        </span>
      </span>
    </div>
  );
}

function Lamp() {
  return (
    <span aria-hidden="true" className="flex w-5 shrink-0 flex-col items-center">
      <span className="h-6 w-5.5 shrink-0 rounded-full border-2 border-edge bg-primary" />
      <span className="street-lamp-height w-1.25 bg-edge" />
    </span>
  );
}
