import { createFileRoute, redirect } from '@tanstack/react-router';
import { accountGateRequired } from '../lib/account-gate.js';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';

/**
 * An invite link. `ShellProviders` draws the page itself, outside the app shell; a visitor who is
 * signed in already is sent on to the app and the link stays unused.
 */
export const Route = createFileRoute('/invite')({
  beforeLoad: () => {
    if (hasDesktopBridge()) throw redirect({ to: '/discover' });
    if (!accountGateRequired()) throw redirect({ to: '/' });
  },
  component: () => null,
});
