/** The id `public/theme-boot.js` gives the meta it creates; `theme-color.test.ts` pins the two. */
export const THEME_COLOR_META_ID = 'app-theme-color';

/**
 * Colours the browser and status bars of an installed app with the applied theme's canvas.
 * Browsers use the first `theme-color` meta, so this one is prepended and the root route's
 * static default stays untouched: React matches head tags by content while it hydrates.
 */
export function applyThemeColorMeta(document: Document, color: string): void {
  const existing = document.getElementById(THEME_COLOR_META_ID);
  if (existing !== null) {
    existing.setAttribute('content', color);
    return;
  }
  const meta = document.createElement('meta');
  meta.id = THEME_COLOR_META_ID;
  meta.name = 'theme-color';
  meta.content = color;
  document.head.prepend(meta);
}
