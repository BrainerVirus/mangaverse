import * as React from 'react';
import { cn } from '../lib/cn.js';
import { useMediaQuery } from '../hooks/use-media-query.js';
import { useStateReducer } from '../hooks/use-state-reducer.js';
import { DividedList } from './divided-list.js';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from './ui/menu.js';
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
}

/** A divider between groups of actions. */
interface ActionMenuSeparator {
  readonly type: 'separator';
}

type ActionMenuEntry = ActionMenuAction | ActionMenuSeparator;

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

/** A separator's key: the action after it, which is unique (a trailing separator is `end`). */
function separatorKey(items: readonly ActionMenuEntry[], index: number): string {
  const next = items.slice(index + 1).find((entry) => !isSeparator(entry));
  return next !== undefined && !isSeparator(next) ? next.value : 'end';
}

/** Splits the list at its separators: the sheet draws each group as its own divided list. */
function groupActions(items: readonly ActionMenuEntry[]): ActionMenuAction[][] {
  const groups: ActionMenuAction[][] = [[]];
  for (const entry of items) {
    if (isSeparator(entry)) {
      groups.push([]);
    } else {
      groups.at(-1)?.push(entry);
    }
  }
  return groups.filter((group) => group.length > 0);
}

function ActionMenuMenu({ items, onAction, trigger, align = 'end', side }: ActionMenuProps) {
  return (
    <Menu onAction={onAction}>
      <MenuTrigger asChild>{trigger}</MenuTrigger>
      <MenuContent align={align} {...(side !== undefined ? { side } : {})}>
        {items.map((entry, index) =>
          isSeparator(entry) ? (
            <MenuSeparator key={`separator-before-${separatorKey(items, index)}`} />
          ) : (
            <MenuItem
              key={entry.value}
              value={entry.value}
              label={entry.label}
              {...(entry.disabled !== undefined ? { disabled: entry.disabled } : {})}
              {...(entry.shortcut !== undefined ? { shortcut: entry.shortcut } : {})}
              variant={entry.destructive === true ? 'destructive' : 'default'}
            >
              {entry.icon !== undefined ? <span aria-hidden="true">{entry.icon}</span> : null}
              {entry.label}
            </MenuItem>
          ),
        )}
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
        className={cn(SHEET_ROW, action.destructive === true && SHEET_ROW_DESTRUCTIVE)}
        onClick={() => {
          if (!disabled) onChoose(action.value);
        }}
      >
        {action.icon !== undefined ? <span aria-hidden="true">{action.icon}</span> : null}
        {action.label}
      </button>
    </li>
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
      if (!event.defaultPrevented) setOpen(true);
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
              <React.Fragment key={group[0]?.value}>
                {index > 0 ? <Separator decorative /> : null}
                <DividedList>
                  {group.map((action) => (
                    <ActionMenuSheetRow
                      key={action.value}
                      action={action}
                      onChoose={(value) => {
                        // Close first: the sheet returns focus to the trigger, and an action that
                        // opens a dialog or navigates then moves it on from there.
                        setOpen(false);
                        onAction(value);
                      }}
                    />
                  ))}
                </DividedList>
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
