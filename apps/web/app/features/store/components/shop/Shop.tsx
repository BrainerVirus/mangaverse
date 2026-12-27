import type { ComponentProps } from 'react';

import { cn } from '@app/design-system';

import type { StoreSource } from '../../model/store-source.js';
import {
  AdultBadge,
  AdultCurtain,
  DoorSign,
  LanguageSign,
  Parcel,
  PlatformSign,
  Plaque,
  Scaffolding,
  SHOP_VIEW_BOX,
  ShopAwning,
  ShopDoor,
  ShopFacade,
  ShopSilhouette,
  ShopWindow,
  Shutter,
  Workbench,
} from './ShopArt.js';
import { selectShopLook } from './shop-look.js';
import { shopPalette, shopSeed } from './shop-palette.js';
import { ShopPlaceholder } from './ShopPlaceholder.js';
import { useShopCopy } from './use-shop-copy.js';

interface ShopProps extends Omit<ComponentProps<'button'>, 'children' | 'type'> {
  readonly source: StoreSource;
  /** A shop far down the street keeps its button, name and box without the drawing. */
  readonly drawn?: boolean;
}

/** The drawing alone, for a place that already names the source. Hidden from screen readers. */
export function ShopDrawing({ source }: { readonly source: StoreSource }) {
  const look = selectShopLook(source);
  const copy = useShopCopy(source);
  const palette = shopPalette(source);
  const seed = shopSeed(source.id);
  return (
    <svg aria-hidden="true" viewBox={SHOP_VIEW_BOX} className="block h-auto w-full">
      <ShopSilhouette seed={seed} />
      <ShopFacade
        seed={seed}
        palette={palette}
        name={source.name}
        open={look.open}
        dark={look.shuttered}
      />
      <ShopWindow seed={seed} palette={palette} kind={source.kind} />
      {look.curtain ? <AdultCurtain palette={palette} /> : null}
      <ShopDoor palette={palette} open={look.open} />
      {look.shuttered && copy.sign !== null ? (
        <Shutter title={copy.sign} detail={copy.detail} tall={look.sign === 'paused'} />
      ) : null}
      <ShopAwning palette={palette} />
      {look.plaque === 'draft' ? <Scaffolding palette={palette} /> : null}
      <LanguageSign palette={palette} languages={source.languages} />
      {look.plaque === 'local' ? <Workbench palette={palette} /> : null}
      {copy.plaque === null ? null : <Plaque title={copy.plaque} />}
      {look.curtain ? <AdultBadge shuttered={look.shuttered} /> : null}
      {copy.sign === null || look.shuttered ? null : <DoorSign title={copy.sign} />}
      {copy.platform === null || look.parcel !== null ? null : (
        <PlatformSign title={copy.platform} />
      )}
      {look.parcel === null ? null : <Parcel {...look.parcel} />}
    </svg>
  );
}

/**
 * One source as a shop on the street (DESIGN.md §7.3.1). The button carries the whole meaning in
 * its name and the drawing is hidden from screen readers. It fills the width it is given at a
 * fixed ratio, so no state, language or late font changes its box.
 */
export function Shop({ source, drawn = true, className, ...props }: ShopProps) {
  const { label } = useShopCopy(source);
  return (
    <button
      {...props}
      type="button"
      className={cn(
        'press-poster relative block w-full cursor-pointer rounded-box focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none',
        className,
      )}
    >
      <span className="sr-only">{label}</span>
      {drawn ? <ShopDrawing source={source} /> : <ShopPlaceholder still />}
    </button>
  );
}
