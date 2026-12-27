import type { ThemePetId } from '@app/shared';

/**
 * The MangaVerse logo, "Peek" (#787): a theme pet peeking over an open book whose top edge
 * draws an M. This is the only copy of the geometry. The app draws it with `BrandMark`, the tab
 * icon with `brandTabIcon`, and `scripts/brand/build.mjs` renders every icon, banner and docs
 * picture from it. Keep the module free of runtime imports so that script can bundle it alone.
 *
 * Everything sits in a 64-unit square. The eyes and the book never move; only the head and the
 * colours change. The brand version (app icon, README, docs) is Sumi on stamp red.
 */
export interface BrandMarkColors {
  /** The head and pupils. */
  readonly head: string;
  readonly book: string;
  readonly eye: string;
  /** The book's spine and page lines. */
  readonly line: string;
  /** What the mark sits on: it separates the book from the head. */
  readonly gap: string;
}

/** Colours of the mark on its own solid tile. */
export interface BrandTileColors {
  readonly tile: string;
  readonly ink: string;
  readonly paper: string;
}

const HEADS: Readonly<Record<ThemePetId, (fill: string) => string>> = {
  sumi: (k) => `<path d="M32 2C28 13 12 20 12 37a20 20 0 0 0 40 0C52 20 36 13 32 2z" fill="${k}"/>`,
  pon: (k) =>
    `<ellipse cx="32" cy="7.5" rx="9" ry="5.5" fill="${k}"/><rect x="28" y="9" width="8" height="9" fill="${k}"/><rect x="12" y="15" width="40" height="38" rx="9" fill="${k}"/>`,
  kiri: (k) =>
    `<circle cx="32" cy="33" r="20.5" fill="${k}"/><circle cx="50" cy="11.5" r="4.5" fill="${k}"/><circle cx="57" cy="4.5" r="2.5" fill="${k}"/>`,
  onimaru: (k) =>
    `<path d="M14 24L15 3l11 14zM50 24L46.5 9.5l-3 1.5L38 17z" fill="${k}" stroke="${k}" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 24Q20 14 32 14.5 44 14 52 24q3 12-1 24H13q-4-12-1-24z" fill="${k}"/>`,
  momo: (k) =>
    `<ellipse cx="22" cy="11.5" rx="5.8" ry="12" transform="rotate(-9 22 11)" fill="${k}"/><ellipse cx="42" cy="11.5" rx="5.8" ry="12" transform="rotate(9 42 11)" fill="${k}"/><circle cx="32" cy="35" r="19.5" fill="${k}"/>`,
  kon: (k) =>
    `<path d="M13 30L11 5l17 12zM51 30L53 5 36 17z" fill="${k}" stroke="${k}" stroke-width="2" stroke-linejoin="round"/><ellipse cx="32" cy="34" rx="21.5" ry="19" fill="${k}"/>`,
  kiko: (k) =>
    `<path d="M32 16V6" stroke="${k}" stroke-width="3"/><circle cx="32" cy="5" r="3.8" fill="${k}"/><rect x="11" y="14" width="42" height="38" rx="7" fill="${k}"/>`,
};

const BOOK =
  'M32 46.5C26 40 14 38.5 4 41.5V60.5C14 57.5 26 58.5 32 63 38 58.5 50 57.5 60 60.5V41.5C50 38.5 38 40 32 46.5z';

function eye(x: number, look: number, colors: BrandMarkColors): string {
  return `<g class="brand-eye"><ellipse cx="${x}" cy="31" rx="5.6" ry="6.8" fill="${colors.eye}"/><circle cx="${x + look}" cy="33.6" r="3" fill="${colors.head}"/><circle cx="${x - 1}" cy="31.6" r="1.1" fill="${colors.eye}"/></g>`;
}

export type BrandPet = ThemePetId | 'auto';

const HEAD_IDS = ['pon', 'sumi', 'kiri', 'onimaru', 'momo', 'kon', 'kiko'] as const;

function renderHead(pet: BrandPet, fill: string): string {
  if (pet !== 'auto') return HEADS[pet](fill);
  return HEAD_IDS.map((id) => `<g data-brand-head="${id}">${HEADS[id](fill)}</g>`).join('');
}

/** The free-standing mark. `small` (16-32px icon files) drops the pupils and page lines. */
export function brandMark(colors: BrandMarkColors, pet: BrandPet = 'sumi', small = false): string {
  const eyes = small
    ? [23.5, 40.5]
        .map((x) => `<ellipse cx="${x}" cy="31" rx="5.6" ry="7" fill="${colors.eye}"/>`)
        .join('')
    : eye(23.5, 1.2, colors) + eye(40.5, -1.2, colors);
  const pages = small
    ? ''
    : `<path d="M10 47.3Q19 45.8 26 49M54 47.3Q45 45.8 38 49" fill="none" stroke="${colors.line}" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>`;
  return `${renderHead(pet, colors.head)}${eyes}<path d="${BOOK}" fill="${colors.book}" stroke="${colors.gap}" stroke-width="${small ? 3.5 : 2.6}" stroke-linejoin="round" paint-order="stroke"/><path d="M32 47.5V62" stroke="${colors.line}" stroke-width="${small ? 3 : 2}"/>${pages}`;
}

/**
 * The tile layouts. `icon` is the rounded app icon, `bleed` fills the square for platforms that
 * crop it (maskable, Apple touch), `tab` is the 16-32px icon and `app` the logo inside the app.
 */
const TILES = {
  icon: { radius: 14, scale: 0.78, dy: 1, small: false },
  bleed: { radius: 0, scale: 0.59, dy: 1, small: false },
  tab: { radius: 13, scale: 0.97, dy: 0, small: true },
  app: { radius: 14, scale: 0.84, dy: 1, small: false },
} as const;

/** The mark on its solid tile. */
export function brandTile(
  { tile, ink, paper }: BrandTileColors,
  layout: keyof typeof TILES,
  pet: BrandPet = 'sumi',
): string {
  const { radius, scale, dy, small } = TILES[layout];
  const x = Number((32 - 32 * scale).toFixed(2));
  const mark = brandMark({ head: ink, book: paper, eye: paper, line: ink, gap: tile }, pet, small);
  const art = `<rect class="brand-tile" width="64" height="64" rx="${radius}" fill="${tile}"/><g transform="translate(${x} ${x + dy}) scale(${scale})">${mark}</g>`;
  // The tab layout is so tight that the book's outline would poke out of the rounded corners. It
  // is only ever a file of its own, so the id cannot clash.
  return layout === 'tab'
    ? `<clipPath id="tile"><rect width="64" height="64" rx="${radius}"/></clipPath><g clip-path="url(#tile)">${art}</g>`
    : art;
}

export function brandSvg(inner: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inner}</svg>`;
}

/** The browser tab icon as a `data:` URL: always Sumi, only the colours follow the theme. */
export function brandTabIcon(colors: BrandTileColors): string {
  return `data:image/svg+xml,${encodeURIComponent(brandSvg(brandTile(colors, 'tab')))}`;
}
