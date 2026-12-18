/**
 * Lazy self-hosted display faces (owner decision: "bring the best of each theme").
 * Each loader imports only the active theme's fontsource CSS from the local package;
 * no CDN or remote URL is ever used (the desktop CSP allows `font-src 'self'` only).
 * Fontsource emits `font-display: swap` and CJK unicode-range chunks, so the fallback
 * stack renders first and only the glyphs a page uses download.
 */
export const DISPLAY_FONT_IDS = [
  'inter',
  'dela-gothic-one',
  'shippori-mincho',
  'cormorant-garamond',
  'anton',
  'zen-maru-gothic',
  'chakra-petch',
  'jetbrains-mono',
] as const;

export type DisplayFontId = (typeof DISPLAY_FONT_IDS)[number];

/** The local fontsource CSS modules each id loads (documented for tests and preload). */
export const DISPLAY_FONT_SOURCES: Readonly<Record<DisplayFontId, readonly string[]>> = {
  inter: [],
  'dela-gothic-one': ['@fontsource/dela-gothic-one/400.css'],
  'shippori-mincho': ['@fontsource/shippori-mincho/600.css', '@fontsource/shippori-mincho/800.css'],
  'cormorant-garamond': ['@fontsource-variable/cormorant-garamond'],
  anton: ['@fontsource/anton/400.css'],
  'zen-maru-gothic': ['@fontsource/zen-maru-gothic/500.css', '@fontsource/zen-maru-gothic/700.css'],
  'chakra-petch': ['@fontsource/chakra-petch/600.css', '@fontsource/chakra-petch/700.css'],
  // Already imported by globals.css; kept as an id so every preset names a face.
  'jetbrains-mono': [],
};

// Only the active face is imported, once per session; the module cache lives outside React.
const loads = new Map<DisplayFontId, Promise<void>>();

async function importDisplayFont(id: DisplayFontId): Promise<void> {
  switch (id) {
    case 'inter':
    case 'jetbrains-mono':
      return;
    case 'dela-gothic-one':
      await import('@fontsource/dela-gothic-one/400.css');
      return;
    case 'shippori-mincho':
      await Promise.all([
        import('@fontsource/shippori-mincho/600.css'),
        import('@fontsource/shippori-mincho/800.css'),
      ]);
      return;
    case 'cormorant-garamond':
      await import('@fontsource-variable/cormorant-garamond');
      return;
    case 'anton':
      await import('@fontsource/anton/400.css');
      return;
    case 'zen-maru-gothic':
      await Promise.all([
        import('@fontsource/zen-maru-gothic/500.css'),
        import('@fontsource/zen-maru-gothic/700.css'),
      ]);
      return;
    case 'chakra-petch':
      await Promise.all([
        import('@fontsource/chakra-petch/600.css'),
        import('@fontsource/chakra-petch/700.css'),
      ]);
      return;
  }
}

/**
 * Loads the active theme's display face CSS. Safe to call on every theme change: the
 * import is cached and a failed load resolves quietly so the fallback stack stays usable.
 */
export function loadDisplayFont(id: DisplayFontId): Promise<void> {
  let pending = loads.get(id);
  if (pending === undefined) {
    pending = importDisplayFont(id).catch(() => undefined);
    loads.set(id, pending);
  }
  return pending;
}
