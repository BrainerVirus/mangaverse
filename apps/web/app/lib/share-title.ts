import { msg } from '@lingui/core/macro';
import { notify } from '@app/design-system';
import { i18n } from '@/i18n/runtime';

export interface ShareTitleInput {
  readonly title: string;
  readonly url: string;
}

function reportFailure(): void {
  notify.failure({
    key: 'share-title',
    message: i18n._(msg({ id: 'detail.share.error', message: 'Could not share this title.' })),
  });
}

/** Opens the system's share sheet; where there is none (most desktops), copies the link. */
export function shareTitle({ title, url }: ShareTitleInput): void {
  if (typeof navigator.share === 'function') {
    navigator.share({ title, url }).catch((error: unknown) => {
      // Closing the share sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      reportFailure();
    });
    return;
  }
  // Undefined on an insecure origin, whatever the DOM types say.
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (clipboard === undefined) {
    reportFailure();
    return;
  }
  clipboard
    .writeText(url)
    .then(
      () => notify.success(i18n._(msg({ id: 'detail.share.copied', message: 'Link copied' }))),
      reportFailure,
    );
}
