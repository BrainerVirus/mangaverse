// The shadcn variant/size maps live outside button.tsx so the component file only
// exports components; the public API is unchanged (both are re-exported from src/index.ts).
//
// Every variant carries the base string, the way shadcn's `cva` puts its base class list
// first. Composing a variant *without* it (which the sidebar nav links used to do) drops
// `inline-flex items-center`, so the icon stacks above the label instead of sitting inline.
// The coarse-pointer floor lives here as well, because a link styled as a button is not
// matched by the base layer's `button` rule.
// The focus ring's 2px offset is painted in `background`, as on Checkbox and Radio; without a
// colour Tailwind paints it white, a halo on every dark theme. A consumer on another surface
// (the reader stage) overrides `focus-visible:ring-offset-*`, and `cn` lets its class win.
const buttonBase =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-btn type-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background pointer-coarse:min-h-11 pointer-coarse:min-w-11 disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0';

// DESIGN.md §2.6: a solid action wears the theme's material. `edge` is the theme's control
// boundary (Hanko Pop's 3px ink, Sumi's 1.5px ink, Glass's 1px hairline), so a pale fill
// still clears 3:1 against the canvas; `shadow-sm` is the theme's first elevation step (a
// hard ink offset on Hanko Pop and Gekiga, a soft lift, glow or rule elsewhere). A press
// stamps the control into its own shadow; reduced motion and aria-disabled keep it still.
const solidMaterial =
  'edge shadow-sm active:translate-x-0.5 active:translate-y-0.5 active:shadow-none motion-reduce:active:translate-none aria-disabled:active:translate-none aria-disabled:active:shadow-sm';

export const buttonVariants = {
  default: `${buttonBase} ${solidMaterial} bg-primary text-primary-foreground hover:bg-primary/90`,
  destructive: `${buttonBase} ${solidMaterial} bg-destructive text-destructive-foreground hover:bg-destructive/90`,
  outline: `${buttonBase} ${solidMaterial} bg-surface text-foreground hover:bg-accent hover:text-accent-foreground`,
  secondary: `${buttonBase} ${solidMaterial} bg-secondary text-secondary-foreground hover:bg-secondary/80`,
  ghost: `${buttonBase} hover:bg-accent hover:text-accent-foreground`,
  /** A quiet filled chip: the track's fill with no edge or shadow. */
  tonal: `${buttonBase} bg-muted text-foreground hover:bg-accent hover:text-accent-foreground`,
  /** A small control over artwork: a solid disc, never blurred or translucent. */
  poster: `${buttonBase} art-disc rounded-full hover:bg-primary hover:text-primary-foreground`,
  link: `${buttonBase} text-foreground underline underline-offset-4`,
} as const;

export const buttonSizes = {
  default: 'h-10 px-4 py-2',
  sm: 'h-9 px-3',
  lg: 'h-11 px-8',
  /** 44px that grows by a line: a long label wraps instead of leaving a narrow card. */
  wrap: 'min-h-11 min-w-0 px-4 py-2 whitespace-normal',
  icon: 'size-10',
  /** A bare tool beside a list, with a 20px icon. */
  tool: 'size-9 [&_svg]:size-5',
  /** A page title's own action: 44px on every pointer, with a 20px glyph. */
  title: 'size-11 [&_svg]:size-5',
  /** 30px, the disc on a poster card; the coarse-pointer floor still makes it 44px. */
  disc: 'size-7.5 rounded-badge',
} as const;
