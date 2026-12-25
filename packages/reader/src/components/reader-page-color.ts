/**
 * Paints the parts of the window the reader does not draw, the status bar and the safe areas, in
 * the stage colour: iOS takes them from `theme-color` or from the page behind. A ref callback, so
 * it follows the saved colour and leaving the reader, by Back too, restores the theme's.
 */
export function paintReaderPage(color: string): () => void {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = color;
  // Browsers use the first `theme-color`, and the theme only ever updates its own.
  document.head.prepend(meta);
  const painted = [document.documentElement, document.body];
  for (const element of painted) element.style.backgroundColor = color;
  return () => {
    meta.remove();
    for (const element of painted) element.style.backgroundColor = '';
  };
}
