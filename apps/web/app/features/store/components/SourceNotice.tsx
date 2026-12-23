import { Alert, AlertDescription, AlertTitle } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';

import type { StoreSource } from '../model/store-source.js';
import { useShopCopy } from './shop/use-shop-copy.js';

/** Why a source cannot be used now, or needs a look first. Nothing for one that just works. */
export function SourceNotice({ source }: { readonly source: StoreSource }) {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  const { state } = source;

  const body = (): string | null => {
    if (source.notRespondingSince !== null) {
      const kept = t({
        id: 'store.notice.kept',
        message: 'Your downloaded chapters and your progress are still here.',
      });
      return copy.detail === null ? kept : `${copy.detail}. ${kept}`;
    }
    switch (state.kind) {
      case 'paused':
        return (
          state.reason ??
          t({
            id: 'store.notice.paused',
            message: 'MangaVerse paused this source. Your downloaded chapters still open.',
          })
        );
      case 'desktop-only':
        return t({
          id: 'store.notice.desktopOnly',
          message: 'This source works only in the desktop app.',
        });
      case 'needs-refresh':
        return t({
          id: 'store.notice.needsRefresh',
          message: 'The saved list is too old to use this source here. Refresh it to go on.',
        });
      case 'needs-app-update': {
        const version = state.minVersion;
        return t({
          id: 'store.notice.needsAppUpdate',
          message: `This source needs MangaVerse ${version} or newer.`,
        });
      }
      case 'stopped':
        if (state.reason === 'revoked') {
          return t({
            id: 'store.notice.revoked',
            message: 'This version was withdrawn for safety, so the app does not use it.',
          });
        }
        return state.reason === 'held'
          ? t({
              id: 'store.notice.held',
              message: 'The app does not use this source until you allow it in its settings.',
            })
          : t({
              id: 'store.notice.disabled',
              message: 'You turned this source off. Turn it on again in its settings.',
            });
      case 'update':
        return state.needsReview
          ? t({
              id: 'store.notice.review',
              message: 'The new version asks for something more, so you review it first.',
            })
          : null;
      default:
        return null;
    }
  };

  const text = body();
  if (text === null) return null;
  return (
    <Alert density="compact">
      <AlertTitle>{copy.sign ?? copy.install}</AlertTitle>
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}
