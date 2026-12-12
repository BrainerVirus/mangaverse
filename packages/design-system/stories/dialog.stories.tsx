import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  useStateReducer,
} from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const LONG_NOTES = Array.from(
  { length: 24 },
  (_, index) =>
    `Chapter ${index + 1}: the provider renamed this release, so its progress moves to the new entry.`,
);

const meta = {
  title: 'Primitives/Dialog',
  component: Dialog,
  args: { onOpenChange: fn() },
  render: (args) => (
    <Dialog {...args}>
      <DialogTrigger render={<Button variant="outline" />}>Rename category</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename category</DialogTitle>
          <DialogDescription>The new name shows in the library filters.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline">Cancel</Button>
          <Button>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The trigger opens the modal with focus inside; Escape closes it, takes it out of the
 * accessibility tree at once, and returns focus to the trigger.
 */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Rename category' });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', {
      name: 'Rename category',
      description: 'The new name shows in the library filters.',
    });
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    // Inline in a body portal, never the top layer, so z-index stacking holds.
    await expect(dialog.parentElement?.parentElement).toBe(document.body);
    await expect(dialog).not.toHaveAttribute('popover');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await expect(args.onOpenChange).toHaveBeenLastCalledWith(true);

    await userEvent.keyboard('{Escape}');
    // While the panel lingers for its exit it is aria-hidden, so no dialog role is exposed.
    await expect(screen.queryByRole('dialog')).toBeNull();
    await expect(args.onOpenChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** A confirmation keeps its `alertdialog` role, name and modal state. */
export const Variants: Story = {
  render: (args) => (
    <Dialog {...args}>
      <DialogTrigger render={<Button variant="destructive" />}>Delete theme</DialogTrigger>
      <DialogContent role="alertdialog">
        <DialogHeader>
          <DialogTitle>Delete theme?</DialogTitle>
          <DialogDescription>This cannot be undone.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline">Keep</Button>
          <Button variant="destructive">Delete</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Delete theme' }));
    const alert = await screen.findByRole('alertdialog', {
      name: 'Delete theme?',
      description: 'This cannot be undone.',
    });
    await expect(alert).toHaveAttribute('aria-modal', 'true');
    await expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  },
};

function NestedDialogs() {
  const [innerOpen, setInnerOpen] = useStateReducer((_: boolean, next: boolean) => next, false);
  return (
    <>
      <Dialog>
        <DialogTrigger render={<Button variant="outline" />}>Open settings</DialogTrigger>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Change how the library behaves.</DialogDescription>
          <Button variant="outline">First action</Button>
          <Button onClick={() => setInnerOpen(true)}>Reset library</Button>
        </DialogContent>
      </Dialog>
      <Dialog open={innerOpen} onOpenChange={setInnerOpen}>
        <DialogContent role="alertdialog">
          <DialogTitle>Reset library?</DialogTitle>
          <DialogDescription>Every entry leaves the library.</DialogDescription>
          <Button variant="destructive">Reset</Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Keyboard and stacking: Tab wraps inside the panel, a nested confirmation stacks above
 * its parent's scrim, Escape closes only the innermost, and focus walks back out.
 */
export const States: Story = {
  render: () => <NestedDialogs />,
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Open settings' });
    await userEvent.click(trigger);
    const outer = await screen.findByRole('dialog', { name: 'Settings' });
    const first = within(outer).getByRole('button', { name: 'First action' });
    const reset = within(outer).getByRole('button', { name: 'Reset library' });

    reset.focus();
    await userEvent.tab();
    await waitFor(() => expect(first).toHaveFocus());

    await userEvent.click(reset);
    const inner = await screen.findByRole('alertdialog', { name: 'Reset library?' });
    const scrims = document.querySelectorAll<HTMLElement>('[data-slot="dialog-backdrop"]');
    await expect(scrims).toHaveLength(2);
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    await expect(follows(outer, scrims[1]!)).toBe(true);
    await expect(follows(scrims[1]!, inner)).toBe(true);
    await waitFor(() => expect(inner.contains(document.activeElement)).toBe(true));

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    await waitFor(() => expect(reset).toHaveFocus());

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/**
 * The surface follows the theme's geometry (DESIGN.md §2.6): with a 2px theme edge
 * painted on the root, the panel's boundary is that edge, the glass hairline gives way to it, and
 * the texture band sits behind the content. Escape still closes and returns focus.
 */
export const ThemeEdge: Story = {
  beforeEach: () => {
    const root = document.documentElement;
    root.style.setProperty('--edge-width', '2px');
    return () => root.style.removeProperty('--edge-width');
  },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Rename category' });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Rename category' });
    const panel = dialog.querySelector<HTMLElement>('[data-glass-tier="thick"]');
    if (panel === null) throw new Error('The dialog renders no glass panel.');
    await expect(getComputedStyle(panel).borderTopWidth).toBe('2px');
    await expect(getComputedStyle(panel).borderTopStyle).toBe('solid');
    await expect(panel.querySelector('.glass-refraction-edge')).toBeNull();
    const texture = panel.querySelector<HTMLElement>('[data-overlay-texture]');
    await expect(texture).toHaveAttribute('aria-hidden', 'true');
    await expect(texture === null ? '' : getComputedStyle(texture).pointerEvents).toBe('none');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** The open dialog under the dark token set. */
export const Dark: Story = {
  ...Default,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the panel and scrim drop their blur. */
export const CheapGlass: Story = {
  ...Default,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Default,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the dialog still opens, traps focus and returns it. */
export const ReducedMotion: Story = {
  ...Default,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** Long content at 390px: the panel caps at the viewport height and scrolls inside. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <Dialog {...args}>
      <DialogTrigger render={<Button variant="outline" />}>Migration notes</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Migration notes</DialogTitle>
          <DialogDescription>What changes when this series moves provider.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2 type-body">
          {LONG_NOTES.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        <DialogFooter>
          <Button>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Migration notes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Migration notes' });
    const panel = within(dialog).getByText('Migration notes').closest('.overflow-y-auto');
    await expect(panel).not.toBeNull();
    await waitFor(() => expect(panel!.scrollHeight).toBeGreaterThan(panel!.clientHeight));
    await expect(panel!.getBoundingClientRect().height).toBeLessThanOrEqual(window.innerHeight);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  },
};
