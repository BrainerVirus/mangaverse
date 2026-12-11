import { createFileRoute, redirect } from '@tanstack/react-router';
import type { PlatformCapabilities } from '@app/platform';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { AppEntryPage } from '../features/landing/AppEntryPage.js';
import { safeInternalPath } from '../features/landing/paths.js';

export interface IndexSearch {
  readonly signIn?: true | undefined;
  /** Where the gate sent this visitor from, kept across the sign-in round trip. */
  readonly redirect?: string | undefined;
}

export const Route = createFileRoute('/')({
  validateSearch: (search: Record<string, unknown>): IndexSearch => {
    const next: { signIn?: true; redirect?: string } = {};
    if (search.signIn === true) next.signIn = true;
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
