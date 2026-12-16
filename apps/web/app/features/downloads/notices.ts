import { msg } from '@lingui/core/macro';
import { notify } from '@app/design-system';
import { i18n } from '@/i18n/runtime';

/**
 * A download stopped because the device is full. This is the app's normal background
 * failure notice, with storage management as its action instead of a retry that would
 * only hit the same wall (#222, spec 06 O6).
 */
export function notifyDownloadStorageFull(
  download: { readonly chapterId: string },
  chapterTitle: string | undefined,
  openStorage: () => void,
): void {
  notify.failure({
    key: 'download-storage-full',
    message: i18n._(
      msg({
        id: 'downloads.storageFull',
        message: `The device is out of storage, so “${chapterTitle ?? download.chapterId}” stopped downloading. Pages already saved were kept.`,
      }),
    ),
    action: {
      label: i18n._(msg({ id: 'downloads.manageStorage', message: 'Manage storage' })),
      onClick: openStorage,
    },
  });
}
