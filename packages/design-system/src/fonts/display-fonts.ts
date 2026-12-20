/**
 * Self-hosted display faces (owner decision: "bring the best of each theme").
 * The faces are declared once as Latin @font-face rules in `styles/globals.css` (same
 * fontsource woff2 files; no CDN or remote URL is ever used, and the desktop CSP allows
 * `font-src 'self'` only). `loadDisplayFont` only asks the browser to fetch the active
 * theme's face by name, so no extra full fontsource CSS chunk (CJK subsets, duplicate
 * @font-face rules) is imported at runtime.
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

/** The local fontsource Latin face files each id paints with (documented for tests and preload). */
export const DISPLAY_FONT_SOURCES: Readonly<Record<DisplayFontId, readonly string[]>> = {
  inter: [],
  'dela-gothic-one': ['@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2'],
  'shippori-mincho': ['@fontsource/shippori-mincho/files/shippori-mincho-latin-600-normal.woff2'],
  'cormorant-garamond': [
    '@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-normal.woff2',
  ],
  anton: ['@fontsource/anton/files/anton-latin-400-normal.woff2'],
  'zen-maru-gothic': ['@fontsource/zen-maru-gothic/files/zen-maru-gothic-latin-700-normal.woff2'],
  'chakra-petch': ['@fontsource/chakra-petch/files/chakra-petch-latin-700-normal.woff2'],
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

// Only the active face is requested once per session; the module cache lives outside React.
const loads = new Map<DisplayFontId, Promise<void>>();

/**
 * Requests the active theme's display face, resolving once the face is ready (or after a
 * short cap). Safe to call on every theme change: the request is cached and a failed load
 * resolves quietly so the fallback stack stays usable. The Latin @font-face rules live in
 * `styles/globals.css`, so no CSS chunk is imported here.
 */
export function loadDisplayFont(id: DisplayFontId): Promise<void> {
  let pending = loads.get(id);
  if (pending === undefined) {
    pending = requestFaces(id).catch(() => undefined);
    loads.set(id, pending);
  }
  return pending;
}
