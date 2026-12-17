import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { ActionMenuEntry } from '@app/design-system';
import { Check, Download, Heart, Tags, Trash2 } from 'lucide-react';
import type { LibraryEntry, LibraryStatus } from '@app/shared';
import { LIBRARY_STATUS_ENTRIES } from '@/features/library/status-labels.js';

/** Action values shared by every card quick-actions menu and its handler. */
export const CARD_ACTION = {
  open: 'open',
  quickLook: 'quick-look',
  addToLibrary: 'add-to-library',
  toggleFavorite: 'toggle-favorite',
  categories: 'categories',
  downloadNextUnread: 'download-next-unread',
  openSource: 'open-source',
  removeFromLibrary: 'remove-from-library',
} as const;

const STATUS_ACTION_PREFIX = 'status:';

/** The library status encoded in a `status:<value>` menu action, if any. */
export function statusFromCardAction(action: string): LibraryStatus | undefined {
  if (!action.startsWith(STATUS_ACTION_PREFIX)) return undefined;
  const value = action.slice(STATUS_ACTION_PREFIX.length);
  return LIBRARY_STATUS_ENTRIES.find((option) => option.value === value)?.value;
}

export interface CardMenuInput {
  /** The library entry when the title is in the library; absent for a provider-only result. */
  readonly entry?: LibraryEntry | undefined;
  /** Membership known only by id (no entry loaded yet): keep the disabled "In library" stop. */
  readonly inLibrary?: boolean | undefined;
}

function notInLibraryItems(i18n: I18n): ActionMenuEntry[] {
  return [
    {
      value: CARD_ACTION.open,
      label: i18n._(msg({ id: 'mangaCard.openTitle', message: 'Open title' })),
    },
    {
      value: CARD_ACTION.quickLook,
      label: i18n._(msg({ id: 'quickLook.title', message: 'Quick look' })),
    },
    { type: 'separator' },
    {
      value: CARD_ACTION.addToLibrary,
      label: i18n._(msg({ id: 'discover.addToLibrary', message: 'Add to library' })),
    },
    {
      value: CARD_ACTION.openSource,
      label: i18n._(msg({ id: 'mangaCard.openSource', message: 'Open source' })),
    },
  ];
}

/** The full per-state card menu: in-library (favorite, status, categories, download, remove) or not. */
export function buildCardMenuItems(i18n: I18n, input: CardMenuInput): readonly ActionMenuEntry[] {
  const entry = input.entry;
  if (entry === undefined) {
    if (input.inLibrary === true) {
      return [
        {
          value: CARD_ACTION.open,
          label: i18n._(msg({ id: 'mangaCard.openTitle', message: 'Open title' })),
        },
        {
          value: CARD_ACTION.quickLook,
          label: i18n._(msg({ id: 'quickLook.title', message: 'Quick look' })),
        },
        { type: 'separator' },
        {
          value: 'in-library',
          label: i18n._(msg({ id: 'discover.inLibrary', message: 'In library' })),
          icon: <Check aria-hidden="true" className="size-4" />,
          disabled: true,
        },
        {
          value: CARD_ACTION.openSource,
          label: i18n._(msg({ id: 'mangaCard.openSource', message: 'Open source' })),
        },
      ];
    }
    return notInLibraryItems(i18n);
  }

  const statusLabel = i18n._(msg({ id: 'library.statusLabel', message: 'Status' }));
  const statusItems: ActionMenuEntry[] = LIBRARY_STATUS_ENTRIES.map((option) => {
    const current = option.value === entry.status;
    const name = i18n._(option.label);
    return {
      value: `${STATUS_ACTION_PREFIX}${option.value}`,
      label: current
        ? i18n._(
            msg({
              id: 'mangaCard.statusCurrent',
              comment:
                'Current reading status in the card menu; the label and status name are interpolated.',
              message: `${statusLabel}: ${name} (current)`,
            }),
          )
        : i18n._(
            msg({
              id: 'mangaCard.statusOption',
              comment:
                'Reading status choice in the card menu; the label and status name are interpolated.',
              message: `${statusLabel}: ${name}`,
            }),
          ),
      ...(current ? { icon: <Check aria-hidden="true" className="size-4" /> } : {}),
    };
  });
  const canDownloadNextUnread = entry.unreadCount > 0;

  return [
    {
      value: CARD_ACTION.open,
      label: i18n._(msg({ id: 'mangaCard.openTitle', message: 'Open title' })),
    },
    {
      value: CARD_ACTION.quickLook,
      label: i18n._(msg({ id: 'quickLook.title', message: 'Quick look' })),
    },
    { type: 'separator' },
    {
      value: CARD_ACTION.toggleFavorite,
      label: entry.favorite
        ? i18n._(msg({ id: 'detail.removeFavorite', message: 'Remove favorite' }))
        : i18n._(msg({ id: 'library.favorite', message: 'Favorite' })),
      icon: (
        <Heart aria-hidden="true" className={entry.favorite ? 'size-4 fill-current' : 'size-4'} />
      ),
    },
    { type: 'separator' },
    ...statusItems,
    { type: 'separator' },
    {
      value: CARD_ACTION.categories,
      label: i18n._(msg({ id: 'library.categories', message: 'Categories' })),
      icon: <Tags aria-hidden="true" className="size-4" />,
    },
    {
      value: CARD_ACTION.downloadNextUnread,
      label: i18n._(msg({ id: 'mangaCard.downloadNextUnread', message: 'Download next unread' })),
      icon: <Download aria-hidden="true" className="size-4" />,
      disabled: !canDownloadNextUnread,
    },
    { type: 'separator' },
    {
      value: CARD_ACTION.openSource,
      label: i18n._(msg({ id: 'mangaCard.openSource', message: 'Open source' })),
    },
    { type: 'separator' },
    {
      value: CARD_ACTION.removeFromLibrary,
      label: i18n._(msg({ id: 'mangaCard.removeFromLibrary', message: 'Remove from library' })),
      icon: <Trash2 aria-hidden="true" className="size-4" />,
      destructive: true,
    },
  ];
}
