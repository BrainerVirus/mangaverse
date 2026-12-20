// The latin file of each built-in theme's display face, by theme id. The saved theme's file is
// preloaded from the head by `public/theme-boot.js`, so it downloads beside the app bundle and not
// after the lazy face CSS parses. Vite emits these as local hashed assets in the web and Electron
// builds alike; no remote URL is involved and `font-src 'self'` covers them. The weights match each
// preset's `font.weight` (`features/theme/presets.ts`); the CJK subsets stay on demand.
import anton from '@fontsource/anton/files/anton-latin-400-normal.woff2?url';
import chakraPetch from '@fontsource/chakra-petch/files/chakra-petch-latin-700-normal.woff2?url';
import cormorantGaramond from '@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-normal.woff2?url';
import jetbrainsMono from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url';
import delaGothicOne from '@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2?url';
import shipporiMincho from '@fontsource/shippori-mincho/files/shippori-mincho-latin-600-normal.woff2?url';
import zenMaruGothic from '@fontsource/zen-maru-gothic/files/zen-maru-gothic-latin-700-normal.woff2?url';

import { resolveThemeDisplayFont } from '../features/theme/presets.js';

const files = {
  'hanko-pop': delaGothicOne,
  'sumi-tone': shipporiMincho,
  'sumi-glass': cormorantGaramond,
  gekiga: anton,
  'shojo-bloom': zenMaruGothic,
  'neon-yatai': chakraPetch,
  'mecha-draft': jetbrainsMono,
};

// Keep the first paint's metrics in lockstep with applyThemeToRoot, including optical scale.
export const DISPLAY_FONT_PRELOADS = Object.fromEntries(
  Object.entries(files).map(([theme, href]) => {
    const { id, family, weight, tracking, scale = 1 } = resolveThemeDisplayFont(theme);
    return [theme, { href, id, family, weight, tracking, scale }];
  }),
);

/** The element id `theme-boot.js` reads the map from. */
export const DISPLAY_FONT_PRELOADS_ID = 'display-font-preloads';
