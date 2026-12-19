/**
 * Shared SVG building blocks for the status illustrations (Sumi & the Theme Pets, Broken
 * Koma, Hanko-kun Seal). Every colour is a utility class (`f-ink`, `s-edge`, ...) that the
 * stylesheet maps to theme tokens, so the art repaints in every theme, light and dark.
 */

export function defs(u: string): string {
  return `<defs><pattern id="tone${u}" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.3" class="f-ink" opacity=".28"/></pattern><pattern id="toneA${u}" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3.5" cy="3.5" r="1.6" class="f-acc" opacity=".55"/></pattern></defs>`;
}

/**
 * Clip a ray segment from an interior start to the scene viewBox edge. Burst lines keep the
 * book's clipped look without geometry escaping the art box into the page text around it.
 */
function clipRayEnd(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  height: number,
): readonly [number, number] {
  const margin = 3;
  const maxX = Math.max(margin, width - margin);
  const maxY = Math.max(margin, height - margin);
  let t = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx > 0 && x2 > maxX) t = Math.min(t, (maxX - x1) / dx);
  if (dx < 0 && x2 < margin) t = Math.min(t, (margin - x1) / dx);
  if (dy > 0 && y2 > maxY) t = Math.min(t, (maxY - y1) / dy);
  if (dy < 0 && y2 < margin) t = Math.min(t, (margin - y1) / dy);
  const clamped = Math.max(0, Math.min(1, t));
  return [x1 + dx * clamped, y1 + dy * clamped];
}

export function lines(
  cx: number,
  cy: number,
  r1: number,
  r2: number,
  n = 18,
  width = 320,
  height = 240,
): string {
  const rays = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + 0.1;
    const rr = r1 + ((i * 37) % 11);
    const x1 = cx + Math.cos(a) * rr;
    const y1 = cy + Math.sin(a) * rr;
    const [x2, y2] = clipRayEnd(
      x1,
      y1,
      cx + Math.cos(a) * r2,
      cy + Math.sin(a) * r2,
      width,
      height,
    );
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="s-ink" stroke-width="${i % 3 ? 1.5 : 2.5}" stroke-linecap="round" opacity=".5"/>`;
  }).join('');
  return `<g class="il-lines">${rays}</g>`;
}

export function balloon(
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
  tx = 0,
  ty = 1,
  size = 22,
): string {
  return `<g class="il-balloon"><ellipse cx="${x}" cy="${y}" rx="${w / 2}" ry="${h / 2}" class="f-paper s-ink" stroke-width="3"/><path d="M${x + tx * 6 - 8} ${y + h / 2 - 4} L${x + tx * 18} ${y + h / 2 + 16 * ty} L${x + tx * 6 + 6} ${y + h / 2 - 3}" class="f-paper s-ink" stroke-width="3" stroke-linejoin="round"/><rect x="${x + tx * 6 - 10}" y="${y + h / 2 - 7}" width="18" height="6" class="f-paper"/><text x="${x}" y="${y + size * 0.36}" text-anchor="middle" class="f-ink sfx" font-size="${size}">${text}</text></g>`;
}

export function sealS(x: number, y: number, s: number, text: string, rot = -8, fs = 0.42): string {
  return `<g class="il-stamp"><g transform="translate(${x} ${y}) rotate(${rot})"><rect x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" rx="${s * 0.2}" class="f-acc s-edge" stroke-width="3"/><rect x="${-s / 2 + 5}" y="${-s / 2 + 5}" width="${s - 10}" height="${s - 10}" rx="${s * 0.14}" fill="none" class="s-onacc" stroke-width="1.6" opacity=".8"/><text y="${s * fs * 0.36}" text-anchor="middle" class="f-onacc sfx" font-size="${s * fs}">${text}</text></g></g>`;
}

export function drops(pts: readonly (readonly [number, number, number])[]): string {
  return pts
    .map(
      ([x, y, r], i) =>
        `<circle class="il-drop ${i % 2 ? 'f-acc' : 'f-ink'}" style="--i:${i}" cx="${x}" cy="${y}" r="${r}"/>`,
    )
    .join('');
}

export function stars(pts: readonly (readonly [number, number, number])[]): string {
  return pts
    .map(
      ([x, y, r]) =>
        `<path class="il-drop f-acc" style="--i:${r}" d="M${x} ${y - 7} l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2 l5 -2z"/>`,
    )
    .join('');
}
