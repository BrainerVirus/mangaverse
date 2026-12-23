/** A shop's colours: the source's own, or a stable set derived from its id. */
import { contrastRatio, oklchToSrgbHexAtHue } from '@/features/theme/color.js';

import type { StoreSource } from '../../model/store-source.js';

export type ShopPalette = NonNullable<StoreSource['palette']>;

const MIN_TEXT_CONTRAST = 4.5;

/** A stable number per source, so a shop keeps its roof, books and colours everywhere. */
export function shopSeed(id: string): number {
  let hash = 7;
  for (const char of id) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash;
}

export function shopPalette({ id, palette }: Pick<StoreSource, 'id' | 'palette'>): ShopPalette {
  if (palette !== null) return palette;
  const seed = shopSeed(id);
  const hue = seed % 360;
  const accent = (hue + 60 + (seed % 7) * 40) % 360;
  return {
    sky: oklchToSrgbHexAtHue(0.32, 0.09, hue),
    glow: oklchToSrgbHexAtHue(0.76, 0.14, accent),
    light: oklchToSrgbHexAtHue(0.95, 0.035, accent),
    mid: oklchToSrgbHexAtHue(0.45, 0.11, hue),
    ink: oklchToSrgbHexAtHue(0.18, 0.04, hue),
  };
}

/** The palette colour that reads on `background`; plain black or white when none does. */
export function inkOn(background: string, { ink, light }: ShopPalette): string {
  const readable = [ink, light].find(
    (color) => (contrastRatio(color, background) ?? 0) >= MIN_TEXT_CONTRAST,
  );
  if (readable !== undefined) return readable;
  const black = contrastRatio('#000000', background) ?? 0;
  return black >= MIN_TEXT_CONTRAST ? '#000000' : '#ffffff';
}
