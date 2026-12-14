import type {
  CategoryId,
  Chapter,
  ChapterId,
  ChapterReadState,
  LibraryCategory,
  LibraryEntry,
  LibraryEntryId,
  LibraryStatus,
  LibraryViewState,
  MangaIdentity,
  ProviderId,
} from '@app/shared';

export interface LibraryItem {
  readonly entry: LibraryEntry;
  readonly manga: MangaIdentity;
}

export interface LibraryPageData {
  /** The loaded page; the rest of the view is fetched on demand. */
  readonly items: readonly LibraryItem[];
  /** Every title matching the view's filter, loaded or not. */
  readonly total: number;
  readonly categories: readonly LibraryCategory[];
  /** Providers present in the library, independent of the active filter. */
  readonly providers?: readonly ProviderId[];
  readonly viewState: LibraryViewState;
}

export interface MangaDetailData {
  readonly manga: MangaIdentity;
  readonly chapters: readonly Chapter[];
  readonly libraryEntry: LibraryEntry | undefined;
  readonly continueChapterId: ChapterId | undefined;
  readonly categories?: readonly LibraryCategory[];
  /** One row per chapter the user has started or finished. */
  readonly readStates?: readonly ChapterReadState[];
}

/** The live windowed chapter list resolved for the active mapping and content selection. */
export interface ChapterWindowProps {
  readonly chapters: readonly Chapter[];
  readonly isLoading?: boolean;
  readonly error?: string;
  /** Typed no-match: the explicit choice has no overlap with the source's declared languages. */
  readonly noMatch?: { readonly available: readonly string[] };
  /** Declared options from the resolution, for the empty-filter surface. */
  readonly availableLanguages?: readonly string[];
  /** True when an explicit `only` selection is filtering this window. */
  readonly filteredByLanguage?: boolean;
}

/** Every write the library page can trigger, applied by `applyLibraryOrganizationAction`. */
export type LibraryOrganizationAction =
  | { readonly type: 'create_category'; readonly name: string; readonly color?: string }
  | {
      readonly type: 'rename_category';
      readonly categoryId: CategoryId;
      readonly name: string;
      readonly color?: string;
    }
  | { readonly type: 'delete_category'; readonly categoryId: CategoryId }
  | {
      readonly type: 'set_category_pinned';
      readonly categoryId: CategoryId;
      readonly pinned: boolean;
    }
  | { readonly type: 'reorder_categories'; readonly categoryIds: readonly CategoryId[] }
  | {
      readonly type: 'set_entry_categories';
      readonly entryIds: readonly LibraryEntryId[];
      readonly categoryIds: readonly CategoryId[];
    }
  | {
      readonly type: 'add_entry_categories';
      readonly entryIds: readonly LibraryEntryId[];
      readonly categoryIds: readonly CategoryId[];
    }
  | {
      readonly type: 'remove_entry_categories';
      readonly entryIds: readonly LibraryEntryId[];
      readonly categoryIds: readonly CategoryId[];
    }
  | {
      readonly type: 'set_entries_status';
      readonly entryIds: readonly LibraryEntryId[];
      readonly status: LibraryStatus;
    }
  | {
      readonly type: 'set_entries_favorite';
      readonly entryIds: readonly LibraryEntryId[];
      readonly favorite: boolean;
    };
