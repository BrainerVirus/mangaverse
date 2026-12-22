/// <reference types="vite/client" />

import { createRootRoute, HeadContent, Scripts, Outlet, useRouter } from '@tanstack/react-router';
import type { PlatformCapabilities } from '@app/platform';
// Same file globals.css aliases to the "Inter" stack. Preloading it starts the
// face fetch beside the stylesheet instead of after the CSS parses; font-src
// 'self' covers it under the desktop CSP.
import interFontUrl from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import { DISPLAY_FONT_PRELOADS, DISPLAY_FONT_PRELOADS_ID } from '../lib/display-font-preloads.js';
import { ShellProviders } from '../components/ShellProviders.js';
import { RootErrorPage } from '../components/StatusPages.js';
import { loadRootHints } from '../lib/root-hints-loader.js';
import { normalizeRootHints } from '../lib/root-hints.js';
import { cookieLocale, direction } from '../i18n/locale.js';
import '@app/design-system/styles/globals.css';

export const Route = createRootRoute({
  // A routing hint only: the local database still decides after hydration.
  loader: loadRootHints,
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      // The UI ships its own locales; browser auto-translation (Google Translate) rewrites
      // React-managed text nodes and makes the next update throw NotFoundError removeChild.
      { name: 'google', content: 'notranslate' },
      { title: 'MangaVerse' },
      {
        name: 'description',
        content:
          'A calm, local-first reader for manga, comics and webtoons. Your library stays on your device.',
      },
      // Installed app (Home Screen, Android, Dock). `default` keeps the iOS status bar text
      // readable on light themes; `black-translucent` would force it white.
      { name: 'mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
      { name: 'apple-mobile-web-app-title', content: 'MangaVerse' },
      // The default theme's canvas. The saved theme's meta goes in front of this one
      // (`features/theme/theme-color.ts`), so React never sees its own tag change.
      { name: 'theme-color', content: '#fff6e5' },
    ],
    links: [
      {
        rel: 'preload',
        href: interFontUrl,
        as: 'font',
        type: 'font/woff2',
        crossOrigin: 'anonymous',
      },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png', sizes: '180x180' },
      // Its `scope: "/"` keeps every route inside an installed app (#765).
      { rel: 'manifest', href: '/manifest.webmanifest' },
    ],
    // Blocking same-origin classic script (not inline: the desktop CSP refuses inline script)
    // that paints the saved theme's canvas before the first frame and preloads its display face.
    scripts: [
      // Data, not code (the desktop CSP allows it): the boot script reads it to preload the saved
      // theme's display face.
      {
        type: 'application/json',
        id: DISPLAY_FONT_PRELOADS_ID,
        children: JSON.stringify(DISPLAY_FONT_PRELOADS),
      },
      { src: '/theme-boot.js' },
    ],
  }),
  component: RootDocument,
  // The root's own failure takes the shell with it, so its page recovers with a full reload.
  errorComponent: RootErrorPage,
});

function RootDocument() {
  const router = useRouter();
  const detectFn = (router.options.context as { platformDetectFn?: () => PlatformCapabilities })
    ?.platformDetectFn;
  const [initialOnboardingCookie, initialLocale] = normalizeRootHints(Route.useLoaderData());
  const lang = cookieLocale(initialLocale);

  return (
    <html lang={lang} dir={direction(lang)} translate="no" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <ShellProviders
          detectFn={detectFn}
          initialLocale={initialLocale}
          initialOnboardingCookie={initialOnboardingCookie}
        >
          <Outlet />
        </ShellProviders>
        <Scripts />
      </body>
    </html>
  );
}
