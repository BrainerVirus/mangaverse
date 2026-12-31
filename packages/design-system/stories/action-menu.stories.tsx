import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import { BookCheck, Download, Ellipsis, FolderInput, Share2, Trash2 } from '../src/icons/index.js';
import { Button } from '../src/index.js';
import { ActionMenu, type ActionMenuEntry } from '../src/components/action-menu.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const TITLE_ACTIONS: readonly ActionMenuEntry[] = [
  { value: 'mark-read', label: 'Mark all as read', icon: <BookCheck />, shortcut: 'mod+r' },
  { value: 'download', label: 'Download unread', icon: <Download /> },
  { value: 'categories', label: 'Edit categories', icon: <FolderInput /> },
  { value: 'share', label: 'Share', icon: <Share2 />, disabled: true },
  { type: 'separator' },
  { value: 'remove', label: 'Remove from library', icon: <Trash2 />, destructive: true },
];

const meta = {
  title: 'Patterns/ActionMenu',
  component: ActionMenu,
  args: {
    items: TITLE_ACTIONS,
    onAction: fn(),
    label: 'Solo Leveling',
    description: 'Actions for this title',
    trigger: (
      <Button variant="ghost" size="icon" aria-label="More actions for Solo Leveling">
        <Ellipsis />
      </Button>
    ),
  },
  argTypes: {
    presentation: { control: 'inline-radio', options: ['auto', 'menu', 'sheet'] },
  },
  render: (args) => (
    <div className="flex min-h-96 justify-center">
      <ActionMenu {...args} />
    </div>
  ),
} satisfies Meta<typeof ActionMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

const TRIGGER = { name: 'More actions for Solo Leveling' };

/** On a fine pointer and a wide window, `auto` presents a Menu beside the trigger. */
export const FinePointer: Story = {
  play: async ({ args, canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', TRIGGER);
    await userEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    await expect(screen.queryByRole('dialog')).toBeNull();
    // A pointer open highlights nothing; the first ArrowDown lands on the first action.
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Mark all as read' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect(args.onAction).toHaveBeenCalledWith('download');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await expect(trigger).toHaveFocus();
  },
};

/**
 * Below 600px (the phone viewport), `auto` presents the same list as a bottom Sheet: the shared
 * solid sheet, a title and description, and 52px rows grouped at the separator.
 */
export const PhoneSheet: Story = {
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', TRIGGER);
    await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: 'Solo Leveling' });
    await expect(sheet).toBeVisible();
    await expect(screen.queryByRole('menu')).toBeNull();
    const row = within(sheet).getByRole('button', { name: 'Download unread' });
    // Rows are min-h-13 (52px) by construction; wait until the sheet's entry
    // animation settles, with sub-pixel tolerance for the measured rect.
    await waitFor(() => expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(51.5));
    await expect(within(sheet).getByRole('button', { name: 'Share' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  },
};

/** The phone sheet under the dark token set. */
export const PhoneSheetDark: Story = {
  ...PhoneSheet,
  globals: { viewport: { value: 'mobile390' }, theme: 'dark' },
};

/** Choosing a sheet row runs the action, closes the sheet and returns focus to the trigger. */
export const SheetChoose: Story = {
  args: { presentation: 'sheet' },
  play: async ({ args, canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', TRIGGER);
    await userEvent.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: 'Solo Leveling' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Edit categories' }));
    await expect(args.onAction).toHaveBeenCalledWith('categories');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** With reduced motion on (in-app), the sheet still opens and closes, at once. */
export const ReducedMotion: Story = {
  args: { presentation: 'sheet' },
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', TRIGGER);
    await userEvent.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: 'Solo Leveling' });
    await expect(getComputedStyle(sheet).animationName).toBe('none');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};
