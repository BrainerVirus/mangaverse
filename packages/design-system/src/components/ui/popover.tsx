import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import {
  Popover as UiSdkPopover,
  PopoverClose as UiSdkPopoverClose,
  PopoverContent as UiSdkPopoverContent,
  PopoverDescription as UiSdkPopoverDescription,
  PopoverTitle as UiSdkPopoverTitle,
  PopoverTrigger as UiSdkPopoverTrigger,
} from '@ui-sdk/react/popover';
import { GlassSurface, useGlassLevel } from '../glass-surface.js';
import { GLASS_IMAGERY_TIERS } from '../glass-variants.js';
import { POPUP_PRESENCE } from './control-classes.js';
import { definedProps, renderAsChild } from './sdk-parts.js';

/*
 * The Popover family (proposal N3): shadcn's `popover` shape on UI SDK's `popover` engine
 * (placement, focus in and back to the trigger, dismissal, the top layer). The content is a
 * non-modal dialog by default: Escape, an outside press or focus leaving closes it, and only the
 * topmost layer closes on Escape, so a popover opened inside a dialog or the palette closes alone.
 * On a small touch screen it is a bottom sheet, like every popup here.
 */

type Side = 'top' | 'right' | 'bottom' | 'left';
type Align = 'start' | 'center' | 'end';

interface PopoverProps {
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** Runs once opening or closing has finished, after the presence transition. */
  readonly onOpenChangeComplete?: ((open: boolean) => void) | undefined;
  /**
   * `false` (the default): the page stays usable and focus leaving closes the popover.
   * `'trap-focus'` keeps Tab inside; `true` also makes the page inert and locks scroll.
   */
  readonly modal?: boolean | 'trap-focus' | undefined;
  readonly children?: React.ReactNode;
}

/** The root: holds a trigger and its content. */
function Popover({
  open,
  defaultOpen,
  onOpenChange,
  onOpenChangeComplete,
  modal,
  children,
}: PopoverProps) {
  return (
    <UiSdkPopover
      presentation="auto"
      {...(open !== undefined ? { open } : {})}
      {...(defaultOpen !== undefined ? { defaultOpen } : {})}
      {...(modal !== undefined ? { modal } : {})}
      {...(onOpenChange !== undefined ? { onOpenChange: (next) => onOpenChange(next) } : {})}
      {...(onOpenChangeComplete !== undefined
        ? { onOpenChangeComplete: (next: boolean) => onOpenChangeComplete(next) }
        : {})}
    >
      {children}
    </UiSdkPopover>
  );
}

interface PopoverTriggerProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'defaultValue' | 'onChange'
> {
  /** Use the single child element (a `Button`) as the trigger instead of a bare button. */
  readonly asChild?: boolean | undefined;
}

/** The button that opens the popover; focus comes back to it when the popover closes. */
const PopoverTrigger = React.forwardRef<HTMLButtonElement, PopoverTriggerProps>(
  ({ asChild = false, disabled, children, ...props }, ref) => {
    const render = asChild ? renderAsChild(children) : undefined;
    return (
      <UiSdkPopoverTrigger
        ref={ref}
        {...definedProps(props)}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(render !== undefined ? { render } : { children })}
      />
    );
  },
);
PopoverTrigger.displayName = 'PopoverTrigger';

/**
 * The panel's own box: the popover's interior padding and width, the third elevation step. The
 * theme's edge is its boundary (§2.6), replacing the glass hairline, as on the Dialog. It is a
 * glass surface, so it takes the theme's glass radius (`rounded-glass`, which `GlassSurface`
 * applies), and keeps the same shape as the solid fill inside other glass.
 */
const PANEL = 'z-50 w-72 max-w-80 edge p-4 text-popover-foreground shadow-lg outline-none';
const READER_PANEL =
  'z-50 w-72 max-w-80 glass-stage stage-popup p-4 text-stage-foreground outline-none';

interface PopoverContentProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly side?: Side | undefined;
  readonly align?: Align | undefined;
  readonly sideOffset?: number | undefined;
  readonly alignOffset?: number | undefined;
  readonly collisionPadding?: number | undefined;
  /** Positions the panel against another element instead of a trigger. */
  readonly anchor?: React.ComponentProps<typeof UiSdkPopoverContent>['anchor'];
  /** Where focus goes on open: the first focusable inside by default, or `'none'` to stay put. */
  readonly initialFocus?: React.ComponentProps<typeof UiSdkPopoverContent>['initialFocus'];
  /** Where focus goes on close while it is inside: the trigger by default. */
  readonly finalFocus?: React.ComponentProps<typeof UiSdkPopoverContent>['finalFocus'];
  /**
   * `reader` paints the dark stage tier (§7.6): stage glass, stage ink and the fixed stage popup
   * hairline and shadow, never the app theme. Reader popovers only.
   */
  readonly tone?: 'default' | 'reader';
  /**
   * Caps the panel at the room beside its anchor (and 32rem) and scrolls the content inside it,
   * for content that can outgrow a short window.
   */
  readonly scrollable?: boolean | undefined;
}

/**
 * The floating panel (DESIGN.md §2.1: a floating control on the thick glass tier). A frosted theme
 * frosts it; a flat theme (Hanko Pop, Sumi & Tone, Gekiga) paints its tiers opaque, so there it is a
 * plain raised surface. Inside a surface that already blurs imagery (a dialog or a sheet), a second
 * blur would re-blur a blurred composite (§2.5), so it is the solid `popover` fill instead.
 *
 * Name it with a `PopoverTitle` (or `aria-label`): the content is a dialog.
 */
const PopoverContent = React.forwardRef<HTMLDivElement, PopoverContentProps>(
  (
    {
      side = 'bottom',
      align = 'center',
      sideOffset = 4,
      alignOffset,
      collisionPadding = 8,
      anchor,
      initialFocus,
      finalFocus,
      tone = 'default',
      scrollable = false,
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const parent = useGlassLevel();
    const reader = tone === 'reader';
    const glass = parent === null || !GLASS_IMAGERY_TIERS.includes(parent);
    return (
      <UiSdkPopoverContent
        ref={ref}
        {...definedProps(props)}
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        {...(alignOffset !== undefined ? { alignOffset } : {})}
        {...(anchor !== undefined ? { anchor } : {})}
        {...(initialFocus !== undefined ? { initialFocus } : {})}
        {...(finalFocus !== undefined ? { finalFocus } : {})}
        data-surface={reader ? 'stage' : glass ? 'glass' : 'solid'}
        className={cn(
          reader ? cn(READER_PANEL, 'rounded-stage-sheet') : PANEL,
          POPUP_PRESENCE,
          'select-sheet',
          scrollable && 'popover-scroll-max flex flex-col',
          !reader && !glass && 'rounded-glass bg-popover',
          className,
        )}
        {...(glass && !reader
          ? {
              // One element carries the presence and the blur: an animated ancestor would make the
              // blur sample only its own (empty) layer for the length of the entry.
              render: (partProps: React.HTMLAttributes<HTMLDivElement>) => (
                <GlassSurface {...partProps} level="thick" elevation={3} edge={false} />
              ),
            }
          : {})}
      >
        {scrollable ? (
          // The inset leaves room for a focus ring at the scroller's clipped edge.
          <div className="-m-1 min-h-0 overflow-y-auto overscroll-contain p-1">{children}</div>
        ) : (
          children
        )}
      </UiSdkPopoverContent>
    );
  },
);
PopoverContent.displayName = 'PopoverContent';

/** Names the popover: a level 2 heading in `type-heading`, or the stage title in reader tone. */
const PopoverTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement> & { readonly tone?: 'default' | 'reader' }
>(({ className, tone = 'default', ...props }, ref) => (
  <UiSdkPopoverTitle
    ref={ref}
    {...definedProps(props)}
    className={cn(
      tone === 'reader' ? 'type-stage-title text-stage-foreground' : 'type-heading text-foreground',
      className,
    )}
  />
));
PopoverTitle.displayName = 'PopoverTitle';

/** Describes the popover; screen readers read it with the name. */
const PopoverDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <UiSdkPopoverDescription
    ref={ref}
    {...definedProps(props)}
    className={cn('type-meta text-muted-foreground', className)}
  />
));
PopoverDescription.displayName = 'PopoverDescription';

interface PopoverCloseProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'defaultValue' | 'onChange'
> {
  /** Use the single child element (a `Button`) as the close control. */
  readonly asChild?: boolean | undefined;
}

/** Closes the popover; focus returns to the trigger. */
const PopoverClose = React.forwardRef<HTMLButtonElement, PopoverCloseProps>(
  ({ asChild = false, children, ...props }, ref) => {
    const render = asChild ? renderAsChild(children) : undefined;
    return (
      <UiSdkPopoverClose
        ref={ref}
        {...definedProps(props)}
        {...(render !== undefined ? { render } : { children })}
      />
    );
  },
);
PopoverClose.displayName = 'PopoverClose';

export { Popover, PopoverTrigger, PopoverContent, PopoverTitle, PopoverDescription, PopoverClose };
