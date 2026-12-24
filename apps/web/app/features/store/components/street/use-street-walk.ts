import { useStateReducer } from '@app/design-system';
import { useReducedMotion } from '@app/design-system/motion';
import { useGSAP } from '@gsap/react';
import { useRef } from 'react';

import { SHOPS_AHEAD } from './street-walk.js';
import { createStreetWalker, type StreetPosition, type StreetWalker } from './street-walker.js';

/** Shops drawn before the first measure: enough for a desktop street. */
const FIRST_VIEW = 5;
const FAR_LAYER_RATE = 0.08;
const NEAR_LAYER_RATE = 0.18;

interface StreetWalkOptions {
  /** The shops in walking order. */
  readonly sourceIds: readonly string[];
  /** The arches and the shop each stands before; other arches put the shops elsewhere. */
  readonly arches: string;
  /** The shop to start at. */
  readonly startId: string | null;
  /** The source whose details are open; the street stands at its shop. */
  readonly openId: string | undefined;
  readonly onArrive: (index: number) => void;
}

/** The reader's place on the street, by source, so a new order keeps them at the same shop. */
export function useStreetWalk({ sourceIds, arches, startId, openId, onArrive }: StreetWalkOptions) {
  const road = useRef<HTMLDivElement>(null);
  const farLayer = useRef<SVGSVGElement>(null);
  const nearLayer = useRef<SVGSVGElement>(null);
  const walker = useRef<StreetWalker | null>(null);
  const reducedMotion = useReducedMotion();
  const [place, move] = useStateReducer(
    (_previous: StreetPosition & { readonly id: string | undefined }, next: typeof _previous) =>
      next,
    () => {
      const index = Math.max(0, sourceIds.indexOf(startId ?? ''));
      return {
        id: sourceIds[index],
        index,
        drawn: { from: index - SHOPS_AHEAD, to: index + FIRST_VIEW + SHOPS_AHEAD },
      };
    },
  );
  const kept = sourceIds.indexOf(place.id ?? '');
  // A shop that left the store leaves the reader where it was.
  const selected = kept === -1 ? Math.min(place.index, sourceIds.length - 1) : kept;

  useGSAP(
    () => {
      if (road.current === null) return undefined;
      const layers = [
        { element: farLayer.current, rate: FAR_LAYER_RATE },
        { element: nearLayer.current, rate: NEAR_LAYER_RATE },
      ].flatMap(({ element, rate }) => (element === null ? [] : [{ element, rate }]));
      const next = createStreetWalker({
        road: road.current,
        layers,
        start: selected,
        reducedMotion,
        onChange: (position) => {
          move({ ...position, id: sourceIds[position.index] });
          onArrive(position.index);
        },
      });
      walker.current = next;
      return () => {
        next.destroy();
        walker.current = null;
      };
    },
    {
      scope: road,
      dependencies: [sourceIds.join('\n'), arches, reducedMotion],
      revertOnUpdate: true,
    },
  );
  useGSAP(
    () => {
      const index = sourceIds.indexOf(openId ?? '');
      if (index !== -1 && index !== selected) walker.current?.placeAt(index);
    },
    { dependencies: [openId] },
  );

  const walkTo = (index: number) => walker.current?.walkTo(index);
  return {
    road,
    farLayer,
    nearLayer,
    selected,
    drawn: place.drawn,
    walkTo,
    /** Walks there and takes the focus along, without a second scroll of its own. */
    walkWithFocus: (index: number) => {
      walkTo(index);
      road.current
        ?.querySelectorAll<HTMLElement>('[data-stop] button')
        [index]?.focus({ preventScroll: true });
    },
  };
}
