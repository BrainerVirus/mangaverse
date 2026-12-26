import type { ThemePetId } from '@app/shared';

/**
 * The few values the first paint needs from the saved theme, kept in localStorage so a
 * blocking script in the document head (`public/theme-boot.js`) can paint them before the
 * first frame instead of waiting for SQLite. It is a hint, not a source of truth: `applyThemeToRoot` repaints
 * the full palette and overwrites it on every apply.
 *
 * Stored as one flat `appearance|background|foreground|edgeWidth` string (older snapshots
 * have three fields and keep working). A format that needs no `JSON.parse` cannot throw on
 * corrupt data. The boot script validates every field before applying any, and handles
 * denied access without deferring the canvas write. The edge width is what keeps bordered
 * controls, cards and badges the same size on the first frame as after hydration.
 * `paint-snapshot.test.ts` pins the script and this serializer to the same key and format.
 */
export interface ThemePaintSnapshot {
  readonly appearance: 'light' | 'dark';
  readonly background: string;
  readonly foreground: string;
  readonly edgeWidth?: string | undefined;
}

export interface ThemeBrandSnapshot {
  readonly pet: ThemePetId;
  readonly tile: string;
  readonly ink: string;
  readonly paper: string;
  readonly radius: string;
}

export const THEME_PAINT_SNAPSHOT_KEY = 'mangaverse.theme.paint';
export const THEME_BRAND_SNAPSHOT_KEY = 'mangaverse.theme.brand';

export function serializeThemePaintSnapshot(snapshot: ThemePaintSnapshot): string {
  const fields = [snapshot.appearance, snapshot.background, snapshot.foreground];
  if (snapshot.edgeWidth !== undefined) fields.push(snapshot.edgeWidth);
  return fields.join('|');
}

export function serializeThemeBrandSnapshot(snapshot: ThemeBrandSnapshot): string {
  return [snapshot.pet, snapshot.tile, snapshot.ink, snapshot.paper, snapshot.radius].join('|');
}

/**
 * Persists the snapshot without blocking the apply and without throwing: private mode
 * and quota failures resolve silently, so the next boot just uses the default.
 */
export function writeThemePaintSnapshot(snapshot: ThemePaintSnapshot): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.resolve();
  }
  return Promise.resolve()
    .then(() =>
      window.localStorage.setItem(THEME_PAINT_SNAPSHOT_KEY, serializeThemePaintSnapshot(snapshot)),
    )
    .catch(() => undefined);
}

/**
 * Persists the active logo pet and brand colours for `public/theme-boot.js` so the
 * prerendered landing logo paints with the saved theme before hydration (#800).
 */
export function writeThemeBrandSnapshot(snapshot: ThemeBrandSnapshot): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.resolve();
  }
  return Promise.resolve()
    .then(() =>
      window.localStorage.setItem(THEME_BRAND_SNAPSHOT_KEY, serializeThemeBrandSnapshot(snapshot)),
    )
    .catch(() => undefined);
}
