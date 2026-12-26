import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { ActionMenuEntry } from '@app/design-system';
import {
  ArrowUpToLine,
  BookOpen,
  Check,
  CheckSquare,
  Download,
  ExternalLink,
  Eye,
  Heart,
  Play,
  Star,
  Tags,
  Trash2,
} from 'lucide-react';
import type { LibraryEntry, LibraryStatus } from '@app/shared';
import { LIBRARY_STATUS_ENTRIES } from '@/features/library/status-labels.js';

/** Action values shared by every card quick-actions menu and its handler. */
export const CARD_ACTION = {
  open: 'open',
  continueReading: 'continue-reading',
  quickLook: 'quick-look',
  /** Starts selecting titles with this one; only the library's own grid runs it. */
  select: 'select',
  addToLibrary: 'add-to-library',
  /** The filled heart: removes at once and offers Undo, unlike the menu row, which asks first. */
  unheart: 'unheart',
  toggleFavorite: 'toggle-favorite',
  categories: 'categories',
  downloadNextUnread: 'download-next-unread',
  markAsRead: 'mark-as-read',
  share: 'share',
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
  /** Offers "Select titles" (the library's grid, where a held cover can start a selection). */
  readonly selectable?: boolean | undefined;
}

function openItem(i18n: I18n): ActionMenuEntry {
  return {
    value: CARD_ACTION.open,
    label: i18n._(msg({ id: 'mangaCard.openTitle', message: 'Open title' })),
    quickLabel: i18n._(msg({ id: 'discover.open', message: 'Open' })),
    icon: <BookOpen aria-hidden="true" className="size-4" />,
  };
}

function quickLookItem(i18n: I18n, { tile = false } = {}): ActionMenuEntry {
  const label = i18n._(msg({ id: 'quickLook.title', message: 'Quick look' }));
  return {
    value: CARD_ACTION.quickLook,
    label,
    ...(tile ? { quickLabel: label } : {}),
    icon: <Eye aria-hidden="true" className="size-4" />,
  };
}

function openSourceItem(i18n: I18n): ActionMenuEntry {
  return {
    value: CARD_ACTION.openSource,
    label: i18n._(msg({ id: 'mangaCard.openSource', message: 'Open source' })),
    quickLabel: i18n._(msg({ id: 'detail.fact.source', message: 'Source' })),
    icon: <ExternalLink aria-hidden="true" className="size-4" />,
  };
}

function notInLibraryItems(i18n: I18n): ActionMenuEntry[] {
  return [
    openItem(i18n),
    quickLookItem(i18n, { tile: true }),
    { type: 'separator' },
    {
      value: CARD_ACTION.addToLibrary,
      label: i18n._(msg({ id: 'discover.addToLibrary', message: 'Add to library' })),
      quickLabel: i18n._(
        msg({
          id: 'mangaCard.quick.save',
          comment: 'Short tile label under a heart icon; saves the title to the library.',
          message: 'Save',
        }),
      ),
      icon: <Heart aria-hidden="true" className="size-4" />,
    },
    openSourceItem(i18n),
  ];
}

/** The full per-state card menu: in-library (favorite, status, categories, download, remove) or not. */
export function buildCardMenuItems(i18n: I18n, input: CardMenuInput): readonly ActionMenuEntry[] {
  const entry = input.entry;
  if (entry === undefined) {
    if (input.inLibrary === true) {
      return [
        openItem(i18n),
        quickLookItem(i18n),
        { type: 'separator' },
        {
          value: 'in-library',
          label: i18n._(msg({ id: 'discover.inLibrary', message: 'In library' })),
          icon: <Check aria-hidden="true" className="size-4" />,
          disabled: true,
        },
        openSourceItem(i18n),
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
    openItem(i18n),
    quickLookItem(i18n),
    ...(input.selectable === true
      ? [
          {
            value: CARD_ACTION.select,
            label: i18n._(msg({ id: 'library.selectTitles', message: 'Select titles' })),
            icon: <CheckSquare aria-hidden="true" className="size-4" />,
          },
        ]
      : []),
    { type: 'separator' },
    {
      value: CARD_ACTION.toggleFavorite,
      label: entry.favorite
        ? i18n._(msg({ id: 'detail.removeFavorite', message: 'Remove favorite' }))
        : i18n._(msg({ id: 'library.favorite', message: 'Favorite' })),
      quickLabel: i18n._(msg({ id: 'library.favorite', message: 'Favorite' })),
      icon: (
        <Star aria-hidden="true" className={entry.favorite ? 'size-4 fill-current' : 'size-4'} />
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
      quickLabel: i18n._(
        msg({
          id: 'mangaCard.quick.download',
          comment: 'Short tile label under a download icon; downloads the next unread chapter.',
          message: 'Download',
        }),
      ),
      icon: <Download aria-hidden="true" className="size-4" />,
      disabled: !canDownloadNextUnread,
    },
    { type: 'separator' },
    openSourceItem(i18n),
    { type: 'separator' },
    {
      value: CARD_ACTION.removeFromLibrary,
      label: i18n._(msg({ id: 'mangaCard.removeFromLibrary', message: 'Remove from library' })),
      icon: <Trash2 aria-hidden="true" className="size-4" />,
      destructive: true,
    },
  ];
}

/**
 * Plain five-row held-title sheet for Library (F9): Continue reading, Download, Mark as read,
 * Share, and Remove from library, with no cover header or quick tiles.
 */
export function buildLibrarySheetMenuItems(
  i18n: I18n,
  entry: LibraryEntry,
): readonly ActionMenuEntry[] {
  const hasUnread = entry.unreadCount > 0;
  return [
    {
      value: CARD_ACTION.continueReading,
      label: i18n._(msg({ id: 'library.continueReading', message: 'Continue reading' })),
      icon: <Play aria-hidden="true" className="size-4" />,
    },
    {
      value: CARD_ACTION.downloadNextUnread,
      label: i18n._(
        msg({
          id: 'mangaCard.quick.download',
          comment: 'Short tile label under a download icon; downloads the next unread chapter.',
          message: 'Download',
        }),
      ),
      icon: <Download aria-hidden="true" className="size-4" />,
      disabled: !hasUnread,
    },
    {
      value: CARD_ACTION.markAsRead,
      label: i18n._(msg({ id: 'mangaCard.markAsRead', message: 'Mark as read' })),
      icon: <Check aria-hidden="true" className="size-4" />,
      disabled: !hasUnread,
    },
    {
      value: CARD_ACTION.share,
      label: i18n._(msg({ id: 'mangaCard.share', message: 'Share' })),
      icon: <ArrowUpToLine aria-hidden="true" className="size-4" />,
    },
    {
      value: CARD_ACTION.removeFromLibrary,
      label: i18n._(msg({ id: 'mangaCard.removeFromLibrary', message: 'Remove from library' })),
      icon: <Trash2 aria-hidden="true" className="size-4" />,
      destructive: true,
    },
  ];
}
