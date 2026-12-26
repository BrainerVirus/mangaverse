import type { StoreSource } from '../model/store-source.js';
import { inkOn, shopPalette } from './shop/shop-palette.js';

/** A source's initial on its own wall colour, for a list row. Decorative. */
export function SourceMark({ source }: { readonly source: StoreSource }) {
  const palette = shopPalette(source);
  const initial = /[\p{L}\p{N}]/u.exec(source.name)?.[0].toLocaleUpperCase() ?? '';
  return (
    <svg aria-hidden="true" viewBox="0 0 44 44" className="size-11 shrink-0">
      <rect
        x="0.5"
        y="0.5"
        width="43"
        height="43"
        rx="9"
        fill={palette.mid}
        className="stroke-edge"
      />
      <text
        x="22"
        y="29.5"
        textAnchor="middle"
        fontSize="21"
        fontFamily="var(--font-display)"
        fontWeight="var(--font-display-weight)"
        fill={inkOn(palette.mid, palette)}
      >
        {initial}
      </text>
    </svg>
  );
}
