import { useLingui } from '@lingui/react/macro';
import { CachedMangaCard } from '@/components/manga/CachedMangaCard.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { MangaCardProps } from '@/components/manga/manga-card.js';
import type { MangaIdentity } from '@app/shared';
import { Check } from 'lucide-react';

export interface ResultCardProps {
  readonly manga: MangaIdentity;
  readonly sourceLabel?: string;
  readonly inLibrary?: boolean;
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
  onOpen,
  onAction,
  coverSlot,
  density = 'grid',
  pressButtonProps,
}: ResultCardProps) {
  const { t } = useLingui();
  const menuItems: NonNullable<MangaCardProps['menuItems']> = [
    { value: 'open', label: t({ id: 'mangaCard.openTitle', message: 'Open title' }) },
    { type: 'separator' },
    ...(inLibrary
      ? [
          {
            value: 'in-library',
            label: t({ id: 'discover.inLibrary', message: 'In library' }),
            icon: <Check aria-hidden="true" />,
            disabled: true,
          } as const,
        ]
      : [
          {
            value: 'add-to-library',
            label: t({ id: 'discover.addToLibrary', message: 'Add to library' }),
          } as const,
        ]),
    { value: 'open-source', label: t({ id: 'mangaCard.openSource', message: 'Open source' }) },
  ];
  return (
    <CachedMangaCard
      manga={manga}
      variant={density}
      {...(sourceLabel === undefined ? {} : { sourceLabel })}
      inLibrary={inLibrary}
      onClick={onOpen}
      {...(pressButtonProps === undefined ? {} : { pressButtonProps })}
      {...(onAction === undefined ? {} : { onAction })}
      menuItems={menuItems}
      {...(coverSlot === undefined ? {} : { coverSlot })}
    />
  );
}
