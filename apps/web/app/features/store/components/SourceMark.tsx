import type { StoreSource } from '../model/store-source.js';
import { inkOn, shopPalette } from './shop/shop-palette.js';

/** A source's awning and initial in its own colours, for a list row. Decorative. */
export function SourceMark({ source }: { readonly source: StoreSource }) {
  const palette = shopPalette(source);
  const initial = /[\p{L}\p{N}]/u.exec(source.name)?.[0].toLocaleUpperCase() ?? '';
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="size-12 shrink-0">
      <rect x="4" y="8" width="40" height="38" rx="3" fill={palette.sky} />
      <path d="M8 2h32l6 12H2z" fill={palette.mid} />
      <path d="M2 14h11v3a5.5 5.5 0 0 1-11 0zM24 14h11v3a5.5 5.5 0 0 1-11 0z" fill={palette.glow} />
      <path
        d="M13 14h11v3a5.5 5.5 0 0 1-11 0zM35 14h11v3a5.5 5.5 0 0 1-11 0z"
        fill={palette.light}
      />
      <text
        x="24"
        y="41"
        textAnchor="middle"
        fontSize="18"
        fontWeight="700"
        fill={inkOn(palette.sky, palette)}
      >
        {initial}
      </text>
    </svg>
  );
}
