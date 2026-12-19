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

/**
 * The CSS family and weight each id paints with (the theme preset's `font.weight`). Loading the
 * CSS only declares the faces; the browser fetches a face when text first uses it, which is
 * after the page has painted in the fallback stack. Requesting the face here starts the fetch
 * with the CSS, so the swap lands before the shell's first heading rather than under it.
 */
const DISPLAY_FONT_FACES: Readonly<
  Record<DisplayFontId, readonly { readonly family: string; readonly weight: number }[]>
> = {
  inter: [],
  'dela-gothic-one': [{ family: 'Dela Gothic One', weight: 400 }],
  'shippori-mincho': [{ family: 'Shippori Mincho', weight: 600 }],
  'cormorant-garamond': [{ family: 'Cormorant Garamond Variable', weight: 500 }],
  anton: [{ family: 'Anton', weight: 400 }],
  'zen-maru-gothic': [{ family: 'Zen Maru Gothic', weight: 700 }],
  'chakra-petch': [{ family: 'Chakra Petch', weight: 700 }],
  'jetbrains-mono': [{ family: 'JetBrains Mono', weight: 700 }],
};

/** Upper bound on waiting for a face: a slow or failed fetch must never hold the app. */
const FACE_WAIT_MS = 2500;

async function requestFaces(id: DisplayFontId): Promise<void> {
  // jsdom and old engines have no FontFaceSet.
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  const requests = DISPLAY_FONT_FACES[id].map((face) =>
    // `load` resolves with the matching faces (an empty list when none match) and rejects on
    // a failed fetch; a failure keeps the fallback stack, so it is swallowed.
    document.fonts.load(`${face.weight} 1em "${face.family}"`).catch(() => []),
  );
  await Promise.race([
    Promise.all(requests),
    new Promise<void>((resolve) => setTimeout(resolve, FACE_WAIT_MS)),
  ]);
}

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
 * Loads the active theme's display face CSS and requests its face, resolving once the face is
 * ready (or after a short cap). Safe to call on every theme change: the
 * import is cached and a failed load resolves quietly so the fallback stack stays usable.
 */
export function loadDisplayFont(id: DisplayFontId): Promise<void> {
  let pending = loads.get(id);
  if (pending === undefined) {
    pending = importDisplayFont(id)
      .then(() => requestFaces(id))
      .catch(() => undefined);
    loads.set(id, pending);
  }
  return pending;
}
