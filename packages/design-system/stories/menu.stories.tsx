import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import { BookCheck, Download, Ellipsis, ExternalLink, Trash2 } from '../src/icons/index.js';
import { Button } from '../src/index.js';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuContextTrigger,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from '../src/components/ui/menu.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

interface ChapterActionsProps {
  readonly onAction?: (value: string) => void;
  readonly defaultOpen?: boolean;
}

/** The chapter row's overflow (proposal §2.4 ChapterRow): one menu, one destructive action. */
function ChapterActions({ onAction, defaultOpen }: ChapterActionsProps) {
  return (
    <Menu
      {...(onAction !== undefined ? { onAction } : {})}
      {...(defaultOpen !== undefined ? { defaultOpen } : {})}
    >
      <MenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Actions for chapter 12">
          <Ellipsis />
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuGroup>
          <MenuLabel>Chapter 12</MenuLabel>
          <MenuItem value="mark-read" shortcut="mod+r">
            <BookCheck aria-hidden="true" />
            Mark as read
          </MenuItem>
          <MenuItem value="mark-previous">Mark previous as read</MenuItem>
          <MenuItem value="download" shortcut="mod+shift+d">
            <Download aria-hidden="true" />
            Download
          </MenuItem>
          <MenuItem value="open-source" disabled>
            <ExternalLink aria-hidden="true" />
            Open on source
          </MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem value="remove-download" variant="destructive">
          <Trash2 aria-hidden="true" />
          Remove download
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

const meta = {
  title: 'Primitives/Menu',
  component: ChapterActions,
  args: { onAction: fn() },
  render: (args) => (
    <div className="flex min-h-96 justify-center">
      <ChapterActions {...args} />
    </div>
  ),
} satisfies Meta<typeof ChapterActions>;

export default meta;
type Story = StoryObj<typeof meta>;

async function openFromKeyboard(canvasElement: HTMLElement) {
  const trigger = within(canvasElement).getByRole('button', { name: 'Actions for chapter 12' });
  trigger.focus();
  await userEvent.keyboard('{ArrowDown}');
  await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
  return trigger;
}

/**
 * Keyboard: ArrowDown opens on the first item, arrows move (a disabled item stays reachable),
 * typing jumps by name, Enter runs and returns focus; Escape closes and returns focus.
 */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const trigger = await openFromKeyboard(canvasElement);
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Mark as read' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await userEvent.keyboard('{ArrowDown}');
    await expect(screen.getByRole('menuitem', { name: 'Mark previous as read' })).toHaveAttribute(
      'data-highlighted',
    );
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    await expect(screen.getByRole('menuitem', { name: 'Remove download' })).toHaveAttribute(
      'data-highlighted',
    );
    // Typeahead.
    await userEvent.keyboard('d');
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Download' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await userEvent.keyboard('{Enter}');
    await expect(args.onAction).toHaveBeenCalledWith('download');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await expect(trigger).toHaveFocus();

    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await expect(trigger).toHaveFocus();
  },
};

/** The open menu (light): label, icons, shortcut `Kbd`s, a disabled item and the destructive item. */
export const Open: Story = {
  play: async ({ canvasElement }) => {
    await openFromKeyboard(canvasElement);
    await userEvent.keyboard('{ArrowDown}');
    const menu = screen.getByRole('menu');
    await expect(within(menu).getAllByText(/R$|D$/, { selector: '[aria-hidden]' })).toHaveLength(2);
    await expect(screen.getByRole('menuitem', { name: 'Open on source' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(screen.getByRole('menuitem', { name: 'Remove download' })).toHaveAttribute(
      'data-destructive',
    );
  },
};

/** The open menu under the dark token set. */
export const OpenDark: Story = { ...Open, globals: { theme: 'dark' } };

/** The open menu with the destructive item highlighted, for its contrast check. */
export const DestructiveHighlighted: Story = {
  play: async ({ canvasElement }) => {
    await openFromKeyboard(canvasElement);
    await userEvent.keyboard('{End}');
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Remove download' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
  },
};

/** The destructive highlight in the dark token set. */
export const DestructiveHighlightedDark: Story = {
  ...DestructiveHighlighted,
  globals: { theme: 'dark' },
};

/** Reduced transparency in the dark theme: the popup is a solid fill either way. */
export const SolidDark: Story = { ...Open, globals: { theme: 'dark', glass: 'solid' } };

/** Checkbox and radio items toggle and select while the menu stays open. */
export const CheckboxAndRadio: Story = {
  render: () => (
    <div className="flex min-h-96 justify-center">
      <Menu>
        <MenuTrigger asChild>
          <Button variant="outline">View</Button>
        </MenuTrigger>
        <MenuContent>
          <MenuCheckboxItem value="unread-only">Unread only</MenuCheckboxItem>
          <MenuCheckboxItem value="downloaded-only" defaultChecked>
            Downloaded only
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuRadioGroup name="sort" defaultValue="newest">
            <MenuLabel inset>Sort</MenuLabel>
            <MenuRadioItem value="newest">Newest first</MenuRadioItem>
            <MenuRadioItem value="oldest">Oldest first</MenuRadioItem>
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuItem value="help" inset>
            Keyboard shortcuts
            <MenuShortcut>?</MenuShortcut>
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'View' }));
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    const unread = screen.getByRole('menuitemcheckbox', { name: 'Unread only' });
    await userEvent.click(unread);
    await expect(unread).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Oldest first' }));
    await expect(screen.getByRole('menuitemradio', { name: 'Oldest first' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(screen.getByRole('menu')).toBeVisible();
  },
};

/**
 * A context area (a chapter row): right-click, a long press, Shift+F10 or the ContextMenu key
 * opens the same menu; Escape returns focus to the area.
 */
export const ContextTrigger: Story = {
  render: (args) => (
    <div className="flex min-h-96 flex-col gap-2">
      <Menu {...(args.onAction !== undefined ? { onAction: args.onAction } : {})}>
        <MenuContextTrigger className="flex min-h-14 items-center rounded-control border border-dashed border-border px-4 type-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Chapter 12 · right-click, or focus and press Shift+F10
        </MenuContextTrigger>
        <MenuContent>
          <MenuItem value="mark-read">Mark as read</MenuItem>
          <MenuItem value="download">Download</MenuItem>
        </MenuContent>
      </Menu>
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const area = within(canvasElement).getByText(/^Chapter 12/);
    area.focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await expect(area).toHaveFocus();

    await userEvent.keyboard('{ContextMenu}');
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    await userEvent.pointer({ keys: '[MouseRight]', target: area });
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    await userEvent.click(screen.getByRole('menuitem', { name: 'Download' }));
    await expect(args.onAction).toHaveBeenCalledWith('download');
  },
};

/** With reduced motion on (in-app), the popup opens and closes without its scale and fade. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const trigger = await openFromKeyboard(canvasElement);
    await expect(getComputedStyle(screen.getByRole('menu')).animationName).toBe('none');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await expect(trigger).toHaveFocus();
  },
};
