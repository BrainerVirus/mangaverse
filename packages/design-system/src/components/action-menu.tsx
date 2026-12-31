import * as React from 'react';
import { Check } from '../icons/index.js';
import { cn } from '../lib/cn.js';
import { useMediaQuery } from '../hooks/use-media-query.js';
import { useStateReducer } from '../hooks/use-state-reducer.js';
import { DividedList } from './divided-list.js';
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from './ui/menu.js';
import { sheetRowClass } from './ui/control-classes.js';
import { Separator } from './ui/separator.js';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet.js';

/** One action. The same object renders as a menu item and as a sheet row. */
interface ActionMenuAction {
  readonly type?: 'action' | undefined;
  /** Passed to `onAction`. */
  readonly value: string;
  readonly label: string;
  /** A decorative leading icon (`@app/design-system/icons`); it is hidden from screen readers. */
  readonly icon?: React.ReactNode;
  /** A shortcut hint (`mod+shift+k`), shown in the menu only: a touch sheet has no keyboard. */
  readonly shortcut?: string | undefined;
  /** A dangerous action: destructive text in both presentations. */
  readonly destructive?: boolean | undefined;
  /** Shown, reachable and announced as unavailable, but it does not run. */
  readonly disabled?: boolean | undefined;
  /**
   * Makes the action one choice of its group (a sort order): `true` marks the current one. Set it
   * on every action of the group.
   */
  readonly checked?: boolean | undefined;
  /**
   * With a `peek`, the sheet shows this action as one of its (at most four) large tiles instead
   * of a row. The value is the tile's short visible label; the menu ignores it.
   */
  readonly quickLabel?: string | undefined;
}

/** What a held cover shows above its actions: the art itself, large, with its title on it. */
interface ActionMenuPeek {
  /** A cover that fills its box (`size-full object-cover`). */
  readonly art: React.ReactNode;
  readonly title: string;
  /** One quiet line under the title. */
  readonly meta?: string | undefined;
  /** The saved synopsis; without one the sheet shows the cover alone. */
  readonly synopsis?: string | undefined;
}

/** A divider between groups of actions; `label` is the heading of the group after it. */
interface ActionMenuSeparator {
  readonly type: 'separator';
  readonly label?: string | undefined;
}

type ActionMenuEntry = ActionMenuAction | ActionMenuSeparator;

interface ActionGroup {
  readonly label: string | undefined;
  readonly actions: ActionMenuAction[];
}

type ActionMenuPresentation = 'auto' | 'sheet';

interface ActionMenuProps {
  /** One list of actions for both presentations. */
  readonly items: readonly ActionMenuEntry[];
  /** Optional focused list for the phone/touch sheet; omitted reuses `items`. */
  readonly sheetItems?: readonly ActionMenuEntry[] | undefined;
  /** Runs with the chosen action's `value`, after the menu or sheet has started closing. */
  readonly onAction: (value: string) => void;
  /**
   * The visible trigger, usually `<Button variant="ghost" size="icon" aria-label="More actions
   * for …">`. A gesture or a right-click may also open the actions, but never instead of this
   * button (DESIGN.md §6).
   */
  readonly trigger: React.ReactElement<React.ButtonHTMLAttributes<HTMLButtonElement>>;
  /** The sheet's title (what the actions are for, such as the title's name). */
  readonly label: string;
  /** Optional shorter visible heading when `label` carries extra screen-reader context ("Actions for …"). */
  readonly visibleLabel?: string | undefined;
  /** The sheet's description; DESIGN.md §7.4 gives every sheet one. */
  readonly description?: string | undefined;
  /** Keeps the sheet description for assistive tech only, matching compact plain action sheets. */
  readonly hideDescription?: boolean | undefined;
  /**
   * `auto` (the default) shows a `Menu` on a fine pointer and a bottom `Sheet` on a coarse
   * pointer or below 600px wide. `sheet` forces the sheet; nothing forces a menu on a phone.
   */
  readonly presentation?: ActionMenuPresentation | undefined;
  /** Turns the sheet into a lifted preview: large art, then quick tiles, then the other rows. */
  readonly peek?: ActionMenuPeek | undefined;
  /** Menu placement against the trigger. */
  readonly align?: 'start' | 'center' | 'end' | undefined;
  readonly side?: 'top' | 'right' | 'bottom' | 'left' | undefined;
}

/** The sheet query: a touch-first device or a phone-width window. */
const SHEET_QUERY = '(pointer: coarse), (max-width: 599.98px)';

function isSeparator(entry: ActionMenuEntry): entry is ActionMenuSeparator {
  return entry.type === 'separator';
}

/** Splits the list at its separators. A separator that comes first only names its group. */
function groupActions(items: readonly ActionMenuEntry[]): ActionGroup[] {
  const groups: ActionGroup[] = [{ label: undefined, actions: [] }];
  for (const entry of items) {
    if (isSeparator(entry)) {
      groups.push({ label: entry.label, actions: [] });
    } else {
      groups.at(-1)?.actions.push(entry);
    }
  }
  return groups.filter((group) => group.actions.length > 0);
}

/** A group whose actions carry `checked` is one choice out of several. */
function isChoice(group: ActionGroup): boolean {
  return group.actions.some((action) => action.checked !== undefined);
}

function ActionMenuGroup({
  group,
  onAction,
}: {
  readonly group: ActionGroup;
  readonly onAction: (value: string) => void;
}) {
  const heading = group.label === undefined ? null : <MenuLabel>{group.label}</MenuLabel>;
  if (isChoice(group)) {
    return (
      <MenuRadioGroup
        value={group.actions.find((action) => action.checked === true)?.value ?? null}
        onValueChange={onAction}
      >
        {heading}
        {group.actions.map((action) => (
          <MenuRadioItem
            key={action.value}
            value={action.value}
            label={action.label}
            closeOnSelect
            {...(action.disabled !== undefined ? { disabled: action.disabled } : {})}
          >
            {action.label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    );
  }
  const items = group.actions.map((action) => (
    <MenuItem
      key={action.value}
      value={action.value}
      label={action.label}
      {...(action.disabled !== undefined ? { disabled: action.disabled } : {})}
      {...(action.shortcut !== undefined ? { shortcut: action.shortcut } : {})}
      variant={action.destructive === true ? 'destructive' : 'default'}
    >
      {action.icon !== undefined ? <span aria-hidden="true">{action.icon}</span> : null}
      {action.label}
    </MenuItem>
  ));
  return heading === null ? (
    items
  ) : (
    <MenuGroup>
      {heading}
      {items}
    </MenuGroup>
  );
}

function ActionMenuMenu({ items, onAction, trigger, align = 'end', side }: ActionMenuProps) {
  return (
    <Menu onAction={onAction}>
      <MenuTrigger asChild>{trigger}</MenuTrigger>
      <MenuContent align={align} {...(side !== undefined ? { side } : {})}>
        {groupActions(items).map((group, index) => (
          <React.Fragment key={group.actions[0]?.value}>
            {index > 0 ? <MenuSeparator /> : null}
            <ActionMenuGroup group={group} onAction={onAction} />
          </React.Fragment>
        ))}
      </MenuContent>
    </Menu>
  );
}

/**
 * A 52px sheet row (proposal N2) in a `DividedList`. The row is a plain `li` holding the button:
 * `ListRow` carries a fixed radius, which curls the list's hairlines at every row corner. This is
 * the W1.4 seam: a `NavRow` (N10) replaces this component, with the same `ActionMenuAction` in and
 * the same `onChoose` out, so ActionMenu's public item API does not change.
 */
const SHEET_ROW = cn(
  sheetRowClass,
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent [&_svg]:size-5 [&_svg]:shrink-0',
);

const SHEET_ROW_DESTRUCTIVE = 'text-destructive hover:bg-destructive/10 hover:text-destructive';

function ActionMenuSheetRow({
  action,
  onChoose,
}: {
  readonly action: ActionMenuAction;
  readonly onChoose: (value: string) => void;
}) {
  const disabled = action.disabled === true;
  return (
    <li>
      <button
        type="button"
        data-slot="action-menu-row"
        // Like a disabled menu item, it stays focusable so it can be discovered.
        aria-disabled={disabled ? true : undefined}
        aria-pressed={action.checked}
        className={cn(SHEET_ROW, action.destructive === true && SHEET_ROW_DESTRUCTIVE)}
        onClick={() => {
          if (!disabled) onChoose(action.value);
        }}
      >
        {action.icon !== undefined ? <span aria-hidden="true">{action.icon}</span> : null}
        {action.label}
        {action.checked === true ? <Check aria-hidden="true" className="ms-auto" /> : null}
      </button>
    </li>
  );
}

function ActionMenuSheetGroup({
  group,
  onChoose,
}: {
  readonly group: ActionGroup;
  readonly onChoose: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      {group.label === undefined ? null : (
        <p aria-hidden="true" className="px-1 type-meta text-muted-foreground">
          {group.label}
        </p>
      )}
      <DividedList {...(group.label === undefined ? {} : { 'aria-label': group.label })}>
        {group.actions.map((action) => (
          <ActionMenuSheetRow key={action.value} action={action} onChoose={onChoose} />
        ))}
      </DividedList>
    </div>
  );
}

const SHEET_TILE =
  'flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-control bg-muted px-0.5 py-1 text-center type-meta font-semibold text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [&_svg]:size-5 [&_svg]:shrink-0';

/** The peek's large actions: four across, or two by two where a label would break mid-word. */
function ActionMenuTiles({
  actions,
  onChoose,
}: {
  readonly actions: readonly ActionMenuAction[];
  readonly onChoose: (value: string) => void;
}) {
  if (actions.length === 0) return null;
  return (
    <div className="@container">
      <div className="grid grid-cols-2 gap-2 @xs:grid-cols-4">
        {actions.map((action) => (
          <button
            key={action.value}
            type="button"
            data-slot="action-menu-tile"
            aria-label={action.label}
            aria-disabled={action.disabled === true ? true : undefined}
            className={SHEET_TILE}
            onClick={() => {
              if (action.disabled !== true) onChoose(action.value);
            }}
          >
            {action.icon !== undefined ? <span aria-hidden="true">{action.icon}</span> : null}
            <span className="max-w-full wrap-anywhere">{action.quickLabel}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The sheet's heading: plain, or the held cover with its title where the art dissolves. */
function ActionMenuSheetHeading({
  label,
  visibleLabel,
  description,
  hideDescription = false,
  peek,
}: Pick<ActionMenuProps, 'label' | 'visibleLabel' | 'description' | 'hideDescription' | 'peek'>) {
  if (peek === undefined) {
    return (
      <SheetHeader>
        <SheetTitle>
          {visibleLabel === undefined ? (
            label
          ) : (
            <>
              <span className="sr-only">{label}</span>
              <span aria-hidden="true" className="line-clamp-2 wrap-anywhere">
                {visibleLabel}
              </span>
            </>
          )}
        </SheetTitle>
        {description !== undefined ? (
          <SheetDescription className={hideDescription ? 'sr-only' : undefined}>
            {description}
          </SheetDescription>
        ) : null}
      </SheetHeader>
    );
  }
  return (
    <div data-slot="action-menu-peek" className="flex flex-col gap-2">
      <div className="-mx-4 -mt-2 overflow-hidden rounded-t-glass">
        <div aria-hidden="true" className="peek-art">
          {peek.art}
        </div>
        <div className="relative flex flex-col gap-1 px-4">
          <SheetTitle>
            <span className="sr-only">{label}</span>
            <span aria-hidden="true" className="line-clamp-2 wrap-anywhere">
              {peek.title}
            </span>
          </SheetTitle>
          {peek.meta !== undefined ? (
            <p className="truncate type-meta text-foreground">{peek.meta}</p>
          ) : null}
        </div>
      </div>
      {peek.synopsis !== undefined ? (
        <SheetDescription>
          <span className="line-clamp-2">{peek.synopsis}</span>
        </SheetDescription>
      ) : description !== undefined ? (
        <SheetDescription className="sr-only">{description}</SheetDescription>
      ) : null}
    </div>
  );
}

function ActionMenuSheet({
  items,
  sheetItems,
  onAction,
  trigger,
  label,
  visibleLabel,
  description,
  hideDescription,
  peek,
}: ActionMenuProps) {
  const [open, setOpen] = useStateReducer<boolean, boolean>((_, next) => next, false);
  const triggerProps = trigger.props;
  const resolvedItems = sheetItems ?? items;
  const sheetTrigger = React.cloneElement(trigger, {
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      triggerProps.onClick?.(event);
      if (event.defaultPrevented) return;
      // Safari does not focus a tapped button, so without this there is no focus to return to.
      event.currentTarget.focus({ preventScroll: true });
      setOpen(true);
    },
  });

  const choose = (value: string) => {
    // Close first: the sheet returns focus to the trigger, and an action that opens a dialog or
    // navigates then moves it on from there.
    setOpen(false);
    onAction(value);
  };
  const isTile = (entry: ActionMenuEntry): entry is ActionMenuAction =>
    peek !== undefined && !isSeparator(entry) && entry.quickLabel !== undefined;

  return (
    <>
      {sheetTrigger}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" closeOnArt={peek !== undefined}>
          <ActionMenuSheetHeading
            label={label}
            visibleLabel={visibleLabel}
            description={description}
            hideDescription={hideDescription}
            peek={peek}
          />
          <ActionMenuTiles actions={resolvedItems.filter(isTile)} onChoose={choose} />
          <div className="flex flex-col gap-2">
            {groupActions(resolvedItems.filter((entry) => !isTile(entry))).map((group, index) => (
              <React.Fragment key={group.actions[0]?.value}>
                {index > 0 ? <Separator decorative /> : null}
                <ActionMenuSheetGroup group={group} onChoose={choose} />
              </React.Fragment>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

/**
 * The overflow-actions pattern (proposal N2): one list of actions, two presentations. On a fine
 * pointer it is a `Menu` beside its trigger; on a coarse pointer or below 600px it is a bottom
 * `Sheet` (the shared solid sheet) of 52px rows. The trigger is always a visible button.
 */
function ActionMenu({ presentation = 'auto', ...props }: ActionMenuProps) {
  const sheetByMedia = useMediaQuery(SHEET_QUERY);
  const asSheet = presentation === 'sheet' || (presentation === 'auto' && sheetByMedia);
  return asSheet ? <ActionMenuSheet {...props} /> : <ActionMenuMenu {...props} />;
}

export { ActionMenu };
export type { ActionMenuEntry, ActionMenuPeek };
