import * as React from 'react';
import { Check } from 'lucide-react';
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
import { Separator } from './ui/separator.js';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet.js';

/** One action. The same object renders as a menu item and as a sheet row. */
interface ActionMenuAction {
  readonly type?: 'action' | undefined;
  /** Passed to `onAction`. */
  readonly value: string;
  readonly label: string;
  /** A decorative leading icon (a lucide icon); it is hidden from screen readers. */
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

type ActionMenuPresentation = 'auto' | 'menu' | 'sheet';

interface ActionMenuProps {
  /** One list of actions for both presentations. */
  readonly items: readonly ActionMenuEntry[];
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
  /** The sheet's description; DESIGN.md §7.4 gives every sheet one. */
  readonly description?: string | undefined;
  /**
   * `auto` (the default) shows a `Menu` on a fine pointer and a bottom `Sheet` on a coarse
   * pointer or below 600px wide. `menu` and `sheet` force one presentation.
   */
  readonly presentation?: ActionMenuPresentation | undefined;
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
 * A 56px sheet row (proposal N2) in a `DividedList`. The row is a plain `li` holding the button:
 * `ListRow` carries a fixed radius, which curls the list's hairlines at every row corner. This is
 * the W1.4 seam: a `NavRow` (N10) replaces this component, with the same `ActionMenuAction` in and
 * the same `onChoose` out, so ActionMenu's public item API does not change.
 */
const SHEET_ROW =
  'flex min-h-14 w-full items-center gap-3 rounded-control px-3 text-left type-body transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent [&_svg]:size-5 [&_svg]:shrink-0';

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
        <p aria-hidden="true" className="px-3 type-meta text-muted-foreground">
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

function ActionMenuSheet({ items, onAction, trigger, label, description }: ActionMenuProps) {
  const [open, setOpen] = useStateReducer<boolean, boolean>((_, next) => next, false);
  const triggerProps = trigger.props;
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

  return (
    <>
      {sheetTrigger}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>{label}</SheetTitle>
            {description !== undefined ? <SheetDescription>{description}</SheetDescription> : null}
          </SheetHeader>
          <div className="flex flex-col gap-2">
            {groupActions(items).map((group, index) => (
              <React.Fragment key={group.actions[0]?.value}>
                {index > 0 ? <Separator decorative /> : null}
                <ActionMenuSheetGroup
                  group={group}
                  onChoose={(value) => {
                    // Close first: the sheet returns focus to the trigger, and an action that
                    // opens a dialog or navigates then moves it on from there.
                    setOpen(false);
                    onAction(value);
                  }}
                />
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
 * `Sheet` (the shared thick glass) of 56px rows. The trigger is always a visible button.
 */
function ActionMenu({ presentation = 'auto', ...props }: ActionMenuProps) {
  const sheetByMedia = useMediaQuery(SHEET_QUERY);
  const asSheet = presentation === 'sheet' || (presentation === 'auto' && sheetByMedia);
  return asSheet ? <ActionMenuSheet {...props} /> : <ActionMenuMenu {...props} />;
}

export { ActionMenu };
export type { ActionMenuEntry };
