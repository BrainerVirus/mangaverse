import * as React from 'react';
import { Check, Circle } from 'lucide-react';
import { cn } from '@design-system/lib/cn.js';
import { ariaKeyShortcut } from '@design-system/lib/keyboard-shortcut.js';
import { mergeProps } from '@ui-sdk/react/primitive';
import {
  Menu as UiSdkMenu,
  MenuCheckboxItem as UiSdkMenuCheckboxItem,
  MenuContent as UiSdkMenuContent,
  MenuContextTrigger as UiSdkMenuContextTrigger,
  MenuGroup as UiSdkMenuGroup,
  MenuGroupLabel as UiSdkMenuGroupLabel,
  MenuItem as UiSdkMenuItem,
  MenuItemIndicator as UiSdkMenuItemIndicator,
  MenuRadioGroup as UiSdkMenuRadioGroup,
  MenuRadioItem as UiSdkMenuRadioItem,
  MenuSeparator as UiSdkMenuSeparator,
  MenuTrigger as UiSdkMenuTrigger,
} from '@ui-sdk/react/menu';
import { useApplePlatform } from '../../hooks/use-apple-platform.js';
import { Kbd } from './kbd.js';

/*
 * The Menu family: shadcn's `dropdown-menu` (base-nova) shape and class vocabulary on UI SDK's
 * `menu` engine (focus, roving arrows, typeahead, dismissal, focus return, the top layer and
 * placement). The context trigger is the same engine's `MenuContextTrigger`; UI SDK's separate
 * `trigger-menu` family is the `@`/`/` caret menu for text fields and is not used here.
 *
 * v1 scope (proposal N1): no submenus (`MenuSub*` are not exported), no sheet presentation (the
 * phone presentation is ActionMenu's Sheet) and no menus-as-data.
 */

type Side = 'top' | 'right' | 'bottom' | 'left';
type Align = 'start' | 'center' | 'end';

/**
 * Drops the `undefined` values of passed-through DOM props: the engine's part props are exact
 * optionals (`className?: string | ((state) => string)`), so an explicit `undefined` from a React
 * HTML attribute type is not assignable.
 */
function definedProps<Props extends object>(
  props: Props,
): { [Key in keyof Props]?: Exclude<Props[Key], undefined> } {
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)) as {
    [Key in keyof Props]?: Exclude<Props[Key], undefined>;
  };
}

interface MenuProps {
  /** Whether the menu is open. Pass it to control the menu. */
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** Runs once opening or closing has finished, after the presence transition. */
  readonly onOpenChangeComplete?: ((open: boolean) => void) | undefined;
  /** Runs for every plain `MenuItem` with its `value`. */
  readonly onAction?: ((value: string) => void) | undefined;
  /**
   * `'pointer'` (the default): an outside press only closes the menu. `true` also locks scroll
   * and makes the page inert; `false` lets the outside press through.
   */
  readonly modal?: 'pointer' | boolean | undefined;
  /** Whether the arrow keys wrap from the last item to the first (default `true`). */
  readonly loop?: boolean | undefined;
  readonly children?: React.ReactNode;
}

/** The root: holds a trigger (button or context area) and its content. */
function Menu({
  open,
  defaultOpen,
  onOpenChange,
  onOpenChangeComplete,
  onAction,
  modal,
  loop,
  children,
}: MenuProps) {
  return (
    <UiSdkMenu
      {...(open !== undefined ? { open } : {})}
      {...(defaultOpen !== undefined ? { defaultOpen } : {})}
      {...(modal !== undefined ? { modal } : {})}
      {...(loop !== undefined ? { loop } : {})}
      {...(onOpenChange !== undefined ? { onOpenChange: (next) => onOpenChange(next) } : {})}
      {...(onOpenChangeComplete !== undefined
        ? { onOpenChangeComplete: (next: boolean) => onOpenChangeComplete(next) }
        : {})}
      {...(onAction !== undefined
        ? {
            onAction: (value: string) => {
              onAction(value);
            },
          }
        : {})}
    >
      {children}
    </UiSdkMenu>
  );
}

/**
 * Renders the engine's part as the single child element (shadcn's `asChild`): the child keeps its
 * own element and styling and gains the part's handlers, ref, ids and aria. The SDK trigger's
 * `type="button"` is dropped so a child keeps whatever it declares.
 */
function renderAsChild(child: React.ReactNode) {
  if (!React.isValidElement<Record<string, unknown>>(child)) return undefined;
  return ({ type: _type, ...partProps }: Record<string, unknown>) =>
    React.cloneElement(child, mergeProps(partProps, child.props));
}

interface MenuTriggerProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'onSelect'
> {
  /** Use the single child element (a `Button`) as the trigger instead of a bare button. */
  readonly asChild?: boolean | undefined;
  /** Keeps a disabled trigger focusable (with `aria-disabled`) so it can explain why. */
  readonly focusableWhenDisabled?: boolean | undefined;
}

/** The button that opens the menu. Enter, Space and ArrowDown open it on the first item, ArrowUp on the last. */
const MenuTrigger = React.forwardRef<HTMLButtonElement, MenuTriggerProps>(
  ({ asChild = false, disabled, focusableWhenDisabled, children, ...props }, ref) => {
    const render = asChild ? renderAsChild(children) : undefined;
    return (
      <UiSdkMenuTrigger
        ref={ref}
        data-slot="menu-trigger"
        {...definedProps(props)}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(focusableWhenDisabled !== undefined ? { focusableWhenDisabled } : {})}
        {...(render !== undefined ? { render } : { children })}
      />
    );
  },
);
MenuTrigger.displayName = 'MenuTrigger';

interface MenuContextTriggerProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Leaves the browser's own context menu on this area. */
  readonly disabled?: boolean | undefined;
}

/**
 * True for the two keyboard requests for a context menu. Windows and Linux browsers turn them into
 * a `contextmenu` event themselves; macOS does not, so the area asks for one.
 */
function isContextMenuKey(event: React.KeyboardEvent): boolean {
  return (
    event.key === 'ContextMenu' ||
    (event.key === 'F10' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey)
  );
}

/**
 * An area that opens the menu at the pointer on a right-click or a long press, and beside the
 * focused element on Shift+F10 or the ContextMenu key. It takes a tab stop by default so the
 * keyboard can reach it; a feature that already gives the area a focusable child can pass
 * `tabIndex={-1}`.
 */
const MenuContextTrigger = React.forwardRef<HTMLDivElement, MenuContextTriggerProps>(
  ({ disabled, tabIndex = 0, onKeyDown, ...props }, ref) => (
    <UiSdkMenuContextTrigger
      ref={ref}
      data-slot="menu-context-trigger"
      tabIndex={tabIndex}
      {...definedProps(props)}
      {...(disabled !== undefined ? { disabled } : {})}
      onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || disabled === true || !isContextMenuKey(event)) return;
        // Preventing the key also stops the browser's own (Windows/Linux) `contextmenu` from it,
        // so exactly one request reaches the engine, which anchors it at the target (`button`
        // 0 reads as a keyboard request).
        event.preventDefault();
        event.target.dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 0 }),
        );
      }}
    />
  ),
);
MenuContextTrigger.displayName = 'MenuContextTrigger';

/**
 * The popup (proposal N1, DESIGN.md §7.4): SelectContent's material, the popover fill, the
 * theme's edge, the control radius and the third elevation step. Presence (proposal m6, DESIGN.md
 * §5) is SelectContent's, from the trigger side: a fade plus a scale from .96 about the engine's
 * `--transform-origin`, `quick` in with `settle`, `micro` out with `decisive`. The exit holds its
 * last frame until the engine hides the popup (the #542 lesson from Select and Sheet). The
 * duration tokens resolve to 0ms under reduced motion (OS or in-app), and `motion-reduce` drops
 * the keyframes, so it then appears and leaves at once.
 */
const CONTENT = cn(
  'z-50 min-w-40 select-popup-max overflow-y-auto overscroll-contain rounded-control edge bg-popover p-1 text-popover-foreground shadow-lg outline-none',
  'origin-(--transform-origin)',
  'data-open:animate-in data-open:fade-in-0 data-open:zoom-in-96 data-open:duration-quick data-open:ease-settle',
  'data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1',
  'data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-96 data-closed:duration-micro data-closed:ease-decisive data-closed:fill-mode-forwards',
  'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
);

interface MenuContentProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly side?: Side | undefined;
  readonly align?: Align | undefined;
  readonly sideOffset?: number | undefined;
  readonly alignOffset?: number | undefined;
  readonly collisionPadding?: number | undefined;
  /**
   * Where focus goes when the menu closes with focus inside: the trigger by default, `'none'`
   * to leave it where an action put it, or a selector, element or function.
   */
  readonly finalFocus?: React.ComponentProps<typeof UiSdkMenuContent>['finalFocus'];
}

/** The positioned list of items. */
const MenuContent = React.forwardRef<HTMLDivElement, MenuContentProps>(
  (
    {
      side = 'bottom',
      align = 'start',
      sideOffset = 4,
      alignOffset,
      collisionPadding = 8,
      finalFocus,
      className,
      children,
      ...props
    },
    ref,
  ) => (
    <UiSdkMenuContent
      ref={ref}
      {...definedProps(props)}
      side={side}
      align={align}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      {...(alignOffset !== undefined ? { alignOffset } : {})}
      {...(finalFocus !== undefined ? { finalFocus } : {})}
      className={cn(CONTENT, className)}
    >
      {children}
    </UiSdkMenuContent>
  ),
);
MenuContent.displayName = 'MenuContent';

/**
 * An item: the small control radius, `accent` while highlighted (pointer or keyboard), `destructive`
 * text for a dangerous action. It is 32px on a fine pointer and holds the 44px touch target on a
 * coarse one. Disabled items stay focusable, as the menu pattern asks.
 *
 * The accent fill sits only 1.1–1.4:1 from the popover in the shipped themes, too faint to be the
 * only focus cue (WCAG 1.4.11), so a keyboard-focused item also takes the inset focus ring; the
 * pointer highlight stays the fill alone.
 */
const ITEM =
  'relative flex min-h-8 w-full cursor-default select-none items-center gap-2 rounded-control-sm px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0';

/** The destructive tone keeps its colour while highlighted: a tint of itself, not the accent. */
const DESTRUCTIVE_ITEM =
  'text-destructive data-highlighted:bg-destructive/10 data-highlighted:text-destructive';

/** The check or dot slot at inline-start of checkbox and radio items. */
const INDICATOR_SLOT = 'absolute left-2 flex size-4 items-center justify-center';

interface MenuItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'onSelect' | 'defaultValue' | 'onChange'
> {
  /** Passed to the menu's `onAction`. */
  readonly value?: string | undefined;
  /** What typeahead matches when the content is not plain text. */
  readonly label?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** `destructive` for a dangerous action such as Remove. */
  readonly variant?: 'default' | 'destructive' | undefined;
  /** Indents the text to line up with checkbox and radio items. */
  readonly inset?: boolean | undefined;
  /**
   * A shortcut in the `mod+shift+k` notation: shown as a `MenuShortcut` (`⇧⌘K` or `Ctrl+Shift+K`)
   * and announced through `aria-keyshortcuts`. A hint only: the app owns the key handler.
   */
  readonly shortcut?: string | undefined;
  /** Whether choosing it closes the menu (default `true`). */
  readonly closeOnSelect?: boolean | undefined;
  /** Runs when chosen; `event.preventDefault()` keeps the menu open and skips `onAction`. */
  readonly onSelect?: ((event: Event) => unknown) | undefined;
}

const MenuItem = React.forwardRef<HTMLDivElement, MenuItemProps>(
  (
    {
      value,
      label,
      disabled,
      variant = 'default',
      inset = false,
      shortcut,
      closeOnSelect,
      onSelect,
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const apple = useApplePlatform();
    return (
      <UiSdkMenuItem
        ref={ref}
        {...definedProps(props)}
        {...(value !== undefined ? { value } : {})}
        {...(label !== undefined ? { label } : {})}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(closeOnSelect !== undefined ? { closeOnSelect } : {})}
        {...(onSelect !== undefined ? { onSelect } : {})}
        {...(variant === 'destructive' ? { destructive: true } : {})}
        // The engine's own `shortcut` would append its plain-text hint; the DS renders `Kbd`.
        {...(shortcut !== undefined
          ? { 'aria-keyshortcuts': ariaKeyShortcut(shortcut, apple) }
          : {})}
        className={cn(
          ITEM,
          inset && 'pl-8',
          variant === 'destructive' && DESTRUCTIVE_ITEM,
          className,
        )}
      >
        {children}
        {shortcut !== undefined ? <MenuShortcut keys={shortcut} /> : null}
      </UiSdkMenuItem>
    );
  },
);
MenuItem.displayName = 'MenuItem';

interface MenuCheckboxItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'onSelect' | 'defaultValue' | 'onChange'
> {
  /** Identifies the item; generated when omitted. */
  readonly value?: string | undefined;
  readonly label?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly checked?: boolean | undefined;
  readonly defaultChecked?: boolean | undefined;
  readonly onCheckedChange?: ((checked: boolean) => void) | undefined;
  /** Whether toggling closes the menu (default `false`, so several options can change). */
  readonly closeOnSelect?: boolean | undefined;
}

/** An option that toggles; the menu stays open. */
const MenuCheckboxItem = React.forwardRef<HTMLDivElement, MenuCheckboxItemProps>(
  (
    {
      value,
      label,
      disabled,
      checked,
      defaultChecked,
      onCheckedChange,
      closeOnSelect,
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const fallbackValue = React.useId();
    return (
      <UiSdkMenuCheckboxItem
        ref={ref}
        {...definedProps(props)}
        value={value ?? fallbackValue}
        {...(label !== undefined ? { label } : {})}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(checked !== undefined ? { checked } : {})}
        {...(defaultChecked !== undefined ? { defaultChecked } : {})}
        {...(closeOnSelect !== undefined ? { closeOnSelect } : {})}
        {...(onCheckedChange !== undefined
          ? { onCheckedChange: (next: boolean) => onCheckedChange(next) }
          : {})}
        className={cn(ITEM, 'pl-8', className)}
      >
        <span className={INDICATOR_SLOT}>
          <UiSdkMenuItemIndicator>
            <Check aria-hidden="true" />
          </UiSdkMenuItemIndicator>
        </span>
        {children}
      </UiSdkMenuCheckboxItem>
    );
  },
);
MenuCheckboxItem.displayName = 'MenuCheckboxItem';

interface MenuRadioGroupProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange'
> {
  readonly value?: string | null | undefined;
  readonly defaultValue?: string | null | undefined;
  readonly onValueChange?: ((value: string) => void) | undefined;
  /** Names the group; give one that is only shown some of the time a stable name. */
  readonly name?: string | undefined;
}

/** Radio items that share one value; choosing one keeps the menu open. */
const MenuRadioGroup = React.forwardRef<HTMLDivElement, MenuRadioGroupProps>(
  ({ value, defaultValue, onValueChange, name, ...props }, ref) => (
    <UiSdkMenuRadioGroup
      ref={ref}
      {...definedProps(props)}
      {...(value !== undefined ? { value } : {})}
      {...(defaultValue !== undefined ? { defaultValue } : {})}
      {...(name !== undefined ? { name } : {})}
      {...(onValueChange !== undefined
        ? { onValueChange: (next: string) => onValueChange(next) }
        : {})}
    />
  ),
);
MenuRadioGroup.displayName = 'MenuRadioGroup';

interface MenuRadioItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'onSelect' | 'defaultValue' | 'onChange'
> {
  readonly value: string;
  readonly label?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly closeOnSelect?: boolean | undefined;
}

/** One choice in a `MenuRadioGroup`, marked by a dot while it is the group's value. */
const MenuRadioItem = React.forwardRef<HTMLDivElement, MenuRadioItemProps>(
  ({ value, label, disabled, closeOnSelect, className, children, ...props }, ref) => (
    <UiSdkMenuRadioItem
      ref={ref}
      {...definedProps(props)}
      value={value}
      {...(label !== undefined ? { label } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(closeOnSelect !== undefined ? { closeOnSelect } : {})}
      className={cn(ITEM, 'pl-8', className)}
    >
      <span className={INDICATOR_SLOT}>
        <UiSdkMenuItemIndicator>
          <Circle aria-hidden="true" className="size-2 fill-current" />
        </UiSdkMenuItemIndicator>
      </span>
      {children}
    </UiSdkMenuRadioItem>
  ),
);
MenuRadioItem.displayName = 'MenuRadioItem';

/** Items that belong together, named by a `MenuLabel` inside it. */
const MenuGroup = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  (props, ref) => <UiSdkMenuGroup ref={ref} {...definedProps(props)} />,
);
MenuGroup.displayName = 'MenuGroup';

interface MenuLabelProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly inset?: boolean | undefined;
}

/** The heading of a `MenuGroup` or `MenuRadioGroup`; it names the group and is not a focus stop. */
const MenuLabel = React.forwardRef<HTMLDivElement, MenuLabelProps>(
  ({ inset = false, className, ...props }, ref) => (
    <UiSdkMenuGroupLabel
      ref={ref}
      {...definedProps(props)}
      className={cn('px-2 py-1.5 type-micro text-muted-foreground', inset && 'pl-8', className)}
    />
  ),
);
MenuLabel.displayName = 'MenuLabel';

/** A hairline between groups; arrow keys skip it. */
const MenuSeparator = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <UiSdkMenuSeparator
      ref={ref}
      {...definedProps(props)}
      className={cn('-mx-1 my-1 h-px bg-border', className)}
    />
  ),
);
MenuSeparator.displayName = 'MenuSeparator';

interface MenuShortcutProps extends Omit<React.HTMLAttributes<HTMLElement>, 'children'> {
  /** A shortcut in the `mod+shift+k` notation, formatted for the platform. */
  readonly keys?: string | undefined;
  /** A literal label when the key reads the same on every platform. */
  readonly children?: React.ReactNode;
}

/**
 * The shortcut hint at an item's inline-end, as a `Kbd`. It is hidden from screen readers: the
 * item announces the shortcut through `aria-keyshortcuts` (which `MenuItem`'s `shortcut` sets).
 */
const MenuShortcut = React.forwardRef<HTMLElement, MenuShortcutProps>(
  ({ keys, className, children, ...props }, ref) => (
    <Kbd
      ref={ref}
      aria-hidden="true"
      data-slot="menu-shortcut"
      {...(keys !== undefined ? { keys } : {})}
      className={cn('ml-auto text-muted-foreground', className)}
      {...definedProps(props)}
    >
      {children}
    </Kbd>
  ),
);
MenuShortcut.displayName = 'MenuShortcut';

export {
  Menu,
  MenuTrigger,
  MenuContextTrigger,
  MenuContent,
  MenuItem,
  MenuCheckboxItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuGroup,
  MenuLabel,
  MenuSeparator,
  MenuShortcut,
};
