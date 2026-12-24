import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  buttonSizes,
  buttonVariants,
  cn,
} from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { Link } from '@tanstack/react-router';

import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import { ThemedStatusPage } from '@/components/StatusPage.js';

import type { StorePageState } from '../model/store-page.js';

/**
 * What the page says when it is not the whole store. It follows the sources that already work,
 * so its arrival moves none of them.
 */
export function StoreStatus({
  state,
  canSignIn,
  onRetry,
}: {
  readonly state: Exclude<StorePageState, 'loading' | 'open' | 'needs-app-update'>;
  readonly canSignIn: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useLingui();
  switch (state) {
    case 'signed-out':
      return (
        <ThemedStatusPage
          size="compact"
          scene="empty"
          headingLevel={2}
          title={t({ id: 'store.signedOut.title', message: 'Sign in with your account' })}
          description={t({
            id: 'store.signedOut.body',
            message: 'More sources come with your account.',
          })}
          actions={
            canSignIn ? (
              <Link
                // The desktop app has no landing page; its sign-in is in the settings.
                {...(hasDesktopBridge()
                  ? { to: '/settings/app' }
                  : { to: '/', search: { signIn: true, redirect: '/extensions' } })}
                className={cn(buttonVariants.default, buttonSizes.default)}
              >
                {t({ id: 'store.signedOut.action', message: 'Sign in' })}
              </Link>
            ) : undefined
          }
        />
      );
    case 'offline':
      return (
        <ThemedStatusPage
          size="compact"
          scene="empty"
          headingLevel={2}
          title={t({ id: 'store.offline.title', message: 'You are offline' })}
          description={t({
            id: 'store.offline.body',
            message: 'The store opens here when you are connected again.',
          })}
        />
      );
    case 'empty':
      return (
        <ThemedStatusPage
          size="compact"
          scene="empty"
          headingLevel={2}
          title={t({ id: 'store.empty.title', message: 'No more sources yet' })}
          description={t({ id: 'store.empty.body', message: 'New ones will show up here.' })}
        />
      );
    case 'failed':
      return (
        <ThemedStatusPage
          size="compact"
          scene="error"
          headingLevel={2}
          title={t({ id: 'store.failed.title', message: 'The store did not open' })}
          description={t({
            id: 'store.failed.body',
            message: 'What you have installed keeps working. Try again in a moment.',
          })}
          actions={
            <Button type="button" onClick={onRetry}>
              {t({ id: 'store.review.retry', message: 'Try again' })}
            </Button>
          }
        />
      );
  }
}

/** The published list needs a newer app; an earlier one may still be on screen. */
export function StoreTooNew({ onUpdate }: { readonly onUpdate: () => void }) {
  const { t } = useLingui();
  return (
    <Alert>
      <AlertTitle>
        {t({ id: 'store.tooNew.title', message: 'The store needs a newer MangaVerse' })}
      </AlertTitle>
      <AlertDescription>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>
            {t({
              id: 'store.tooNew.body',
              message: 'Update the app to see the latest sources. Yours keep working.',
            })}
          </p>
          <Button type="button" size="sm" onClick={onUpdate}>
            {t({ id: 'store.action.updateApp', message: 'Update the app' })}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
