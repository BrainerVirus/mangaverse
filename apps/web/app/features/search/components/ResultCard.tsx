import { useLingui } from '@lingui/react/macro';
import { CachedMangaCard } from '@/components/manga/CachedMangaCard.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { MangaCardProps } from '@/components/manga/manga-card.js';
import type { ActionMenuEntry } from '@app/design-system';
import type { LibraryEntry, MangaIdentity } from '@app/shared';
import { buildCardMenuItems } from '@/features/card-actions/card-menu.js';
import { useLibraryEntryForManga } from '@/features/card-actions/library-entries-context.js';

export interface ResultCardProps {
  readonly manga: MangaIdentity;
  readonly sourceLabel?: string;
  readonly inLibrary?: boolean;
  /** The library entry, when known; overrides the page's library-entry context. */
  readonly entry?: LibraryEntry;
  /** Full menu override; omitted builds the standard quick-actions menu. */
  readonly menuItems?: readonly ActionMenuEntry[];
  readonly onOpen: () => void;
  readonly onAction?: (action: string) => void;
  readonly coverSlot?: React.ReactNode;
  readonly density?: 'grid' | 'rail';
  /** Roving-grid state for the card's press area (a grid that owns the tab stop). */
  readonly pressButtonProps?: MangaCardProps['pressButtonProps'];
}

/** Search/discover result presentation: the browse frame plus provider attribution. */
export function ResultCard(props: ResultCardProps) {
  return (
    <LocaleScope>
      <LocalizedResultCard {...props} />
    </LocaleScope>
  );
}

function LocalizedResultCard({
  manga,
  sourceLabel,
  inLibrary = false,
  entry,
  menuItems,
  onOpen,
  onAction,
  coverSlot,
  density = 'grid',
  pressButtonProps,
}: ResultCardProps) {
  const { i18n } = useLingui();
  const contextEntry = useLibraryEntryForManga(manga.id);
  const resolvedEntry = entry ?? contextEntry;
  const items =
    menuItems ??
    buildCardMenuItems(i18n, {
      entry: resolvedEntry,
      inLibrary: inLibrary || resolvedEntry !== undefined,
    });
  return (
    <CachedMangaCard
      manga={manga}
      variant={density}
      {...(sourceLabel === undefined ? {} : { sourceLabel })}
      inLibrary={inLibrary || resolvedEntry !== undefined}
      onClick={onOpen}
      {...(pressButtonProps === undefined ? {} : { pressButtonProps })}
      {...(onAction === undefined ? {} : { onAction })}
      menuItems={items}
      {...(coverSlot === undefined ? {} : { coverSlot })}
    />
  );
}
