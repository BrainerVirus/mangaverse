/**
 * A flat stage text button (§7.6): stage ink, a plate-tint hover, the stage ink focus ring, a
 * `scale .96` press only, and a 44px target. The reader settings sheet's footer and keyboard row
 * use it, and a host's "More settings" link wears it so the stage sheet never shows an
 * app-themed control.
 */
export const READER_STAGE_BUTTON_CLASS =
  'inline-flex h-11 items-center justify-center gap-2 rounded-control px-3 type-label text-stage-foreground outline-none transition-transform hover:bg-stage-foreground/10 focus-visible:ring-2 focus-visible:ring-stage-foreground active:scale-96 motion-reduce:active:scale-100';

/** The outlined variant: the same stage button with a 1px stage hairline frame. */
export const READER_STAGE_OUTLINE_BUTTON_CLASS = `${READER_STAGE_BUTTON_CLASS} border border-stage-foreground/25`;

/**
 * The stage's primary action (§7.6): a white fill with black text, the 44px target and the press
 * scale. The end-of-chapter "Read next" and the page failure's Retry wear it, so the stage never
 * shows an app-themed primary button.
 */
export const READER_STAGE_FILLED_BUTTON_CLASS =
  'inline-flex h-11 items-center justify-center gap-2 rounded-control bg-stage-selected px-4 type-label text-stage-selected-foreground outline-none transition-transform hover:bg-stage-selected/90 focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-black active:scale-96 motion-reduce:active:scale-100';
