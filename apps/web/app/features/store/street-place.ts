import { createStore } from 'zustand';

/** Where the reader stood on the street, for this session: they come back to the same shop. */
export const streetPlace = createStore<{
  readonly shopId: string | null;
  readonly street: string | null;
}>(() => ({ shopId: null, street: null }));
