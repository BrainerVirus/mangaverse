function channel(value: number): number {
  const unit = value / 255;
  return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a `#rgb` / `#rrggbb` colour, or null for any other notation. */
function luminance(color: string): number | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  const digits = match?.[1];
  if (digits === undefined) return null;
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : digits;
  const [r, g, b] = [0, 2, 4].map((offset) =>
    channel(Number.parseInt(full.slice(offset, offset + 2), 16)),
  );
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(a: number, b: number): number {
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Whichever of `light` / `dark` reads better on `background`. Theme previews paint a chip in a
 * theme's primary without knowing its on-primary token, so the label picks by contrast.
 */
export function readableOn(background: string, light: string, dark: string): string {
  const bg = luminance(background);
  const lightLum = luminance(light);
  const darkLum = luminance(dark);
  if (bg === null || lightLum === null || darkLum === null) return light;
  return contrast(bg, lightLum) >= contrast(bg, darkLum) ? light : dark;
}
