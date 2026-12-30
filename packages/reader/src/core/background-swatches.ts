export type ReaderBackgroundSwatch = 'black' | 'stage' | 'graphite' | 'paper' | 'white';

/**
 * The background colours offered by name. They match the `data-reader-swatch` fills in the
 * design-system stylesheet, so the swatches paint from static CSS while the saved value stays the
 * hex string.
 */
export const READER_BACKGROUND_SWATCHES: readonly (readonly [ReaderBackgroundSwatch, string])[] = [
  ['black', '#000000'],
  ['stage', '#0c0b0a'],
  ['graphite', '#2a2a2c'],
  ['paper', '#efe9dd'],
  ['white', '#ffffff'],
];

/** The swatch a saved colour matches, or `custom`. */
export function readerBackgroundSwatch(color: string): ReaderBackgroundSwatch | 'custom' {
  const normalized = color.trim().toLowerCase();
  return READER_BACKGROUND_SWATCHES.find(([, hex]) => hex === normalized)?.[0] ?? 'custom';
}
