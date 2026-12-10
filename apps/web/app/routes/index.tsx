import { createFileRoute, redirect } from '@tanstack/react-router';
import type { PlatformCapabilities } from '@app/platform';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { AppEntryPage } from '../features/landing/AppEntryPage.js';

export const Route = createFileRoute('/')({
  validateSearch: (search: Record<string, unknown>): { signIn?: true | undefined } =>
    search.signIn === true ? { signIn: true } : {},
  beforeLoad: ({ context }) => {
    const detect = (context as { platformDetectFn?: () => PlatformCapabilities })?.platformDetectFn;
    if (hasDesktopBridge() || detect?.().runtime === 'electron') {
      throw redirect({ to: '/discover' });
    }
  },
  component: AppEntryPage,
});
