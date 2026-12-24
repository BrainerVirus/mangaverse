import { useReducer, useRef } from 'react';
import { LibraryToolbar, type LibraryToolbarProps } from './LibraryToolbar.js';

/** The toolbar with the Filters button and the open state the page gives it. */
export function ToolbarHarness(props: Omit<LibraryToolbarProps, 'chrome'>) {
  const [filtersOpen, setFiltersOpen] = useReducer((_: boolean, next: boolean) => next, false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <button type="button" onClick={() => setFiltersOpen(true)}>
        Filters
      </button>
      <LibraryToolbar
        {...props}
        chrome={{
          searchOpen: true,
          searchRef,
          filtersOpen,
          onFiltersOpenChange: setFiltersOpen,
          rowsReady: true,
        }}
      />
    </>
  );
}
