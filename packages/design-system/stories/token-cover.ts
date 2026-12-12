/**
 * A stand-in cover image painted from the current theme tokens, as a data URL: the cover glow
 * stories need a real `<img>` source, and drawing it from `--primary`, `--accent` and
 * `--destructive` keeps raw colours out of the story sources.
 */
export function tokenCoverUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 120;
  canvas.height = 160;
  const context = canvas.getContext('2d');
  if (context === null) return '';
  const root = getComputedStyle(document.documentElement);
  const token = (name: string) => root.getPropertyValue(name).trim();
  const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
  gradient.addColorStop(0, token('--primary'));
  gradient.addColorStop(0.5, token('--accent'));
  gradient.addColorStop(1, token('--destructive'));
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
