import { brandTabIcon } from '@app/design-system/brand';

import { resolveTabIconColors } from './brand-colors.js';
import { DEFAULT_THEME_ID } from './presets.js';

/** The id `public/theme-boot.js` gives the link it creates; `tab-icon.test.ts` pins the two. */
export const TAB_ICON_LINK_ID = 'app-tab-icon';
/** The last themed icon, so the boot script can set it while the page loads (Safari reads it once). */
export const TAB_ICON_KEY = 'mangaverse.theme.tab-icon';
const BRAND_ICON = '/favicon.svg';

/**
 * Recolours the browser tab icon for the applied theme. It runs only when a theme is applied and
 * writes only when the icon changes. Browsers use the last matching icon link, so this one is
 * appended and the root route's own tag stays untouched: React matches head tags by content.
 */
export function applyTabIcon(document: Document, themeId: string): void {
  const icon = brandTabIcon(resolveTabIconColors(themeId));
  const branded = icon === brandTabIcon(resolveTabIconColors(DEFAULT_THEME_ID));
  const href = branded ? BRAND_ICON : icon;
  const existing = document.getElementById(TAB_ICON_LINK_ID);
  if ((existing?.getAttribute('href') ?? BRAND_ICON) !== href) {
    const link = existing ?? document.createElement('link');
    link.setAttribute('href', href);
    if (existing === null) {
      link.id = TAB_ICON_LINK_ID;
      link.setAttribute('rel', 'icon');
      link.setAttribute('type', 'image/svg+xml');
      document.head.append(link);
    }
  }
  void rememberTabIcon(branded ? null : icon);
}

/** Never throws: without storage the next load starts from the brand icon. */
function rememberTabIcon(icon: string | null): Promise<void> {
  return Promise.resolve()
    .then(() => {
      if (icon === null) window.localStorage.removeItem(TAB_ICON_KEY);
      else window.localStorage.setItem(TAB_ICON_KEY, icon);
    })
    .catch(() => undefined);
}
