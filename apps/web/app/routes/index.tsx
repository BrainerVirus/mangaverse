import { createFileRoute, redirect } from '@tanstack/react-router';
import type { PlatformCapabilities } from '@app/platform';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { AppEntryPage } from '../features/landing/AppEntryPage.js';
import { safeInternalPath } from '../features/landing/paths.js';

interface IndexSearch {
  readonly signIn?: true | undefined;
  /** Where the gate sent this visitor from, kept across the sign-in round trip. */
  readonly redirect?: string | undefined;
  /** An expired invitation link lands on the chromeless entry status page. */
  readonly invite?: 'expired' | undefined;
}

export const Route = createFileRoute('/')({
  validateSearch: (search: Record<string, unknown>): IndexSearch => {
    const next: { signIn?: true; redirect?: string; invite?: 'expired' } = {};
    if (search.signIn === true) next.signIn = true;
    if (search.invite === 'expired') next.invite = 'expired';
    const destination = safeInternalPath(search.redirect);
    if (destination !== null) next.redirect = destination;
    return next;
  },
  beforeLoad: ({ context }) => {
    const detect = (context as { platformDetectFn?: () => PlatformCapabilities })?.platformDetectFn;
    if (hasDesktopBridge() || detect?.().runtime === 'electron') {
      throw redirect({ to: '/discover' });
    }
  },
  component: AppEntryPage,
});
