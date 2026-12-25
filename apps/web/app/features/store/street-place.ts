import { createStore, useStore } from 'zustand';

/** Where the reader stood on the street, for this session: they come back to the same shop. */
export const streetPlace = createStore<{
  readonly shopId: string | null;
  readonly street: string | null;
  /** Another number puts the reader at `shopId` on a street that is already on screen. */
  readonly visit: number;
}>(() => ({ shopId: null, street: null, visit: 0 }));

export const goToShop = (shopId: string) =>
  streetPlace.setState(({ visit }) => ({ shopId, visit: visit + 1 }));

export const useStreetVisits = () => useStore(streetPlace, ({ visit }) => visit);
