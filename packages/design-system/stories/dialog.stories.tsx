import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useStateReducer,
} from '../src/index.js';
import { DialogBody, type DialogSize } from '../src/components/ui/dialog.js';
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

/**
 * The reader tone (§7.6): stage glass and ink, no theme texture, and opacity-only
 * presence — the panel neither rises nor scales.
 */
export const ReaderTone: Story = {
  render: (args) => (
    <Dialog {...args}>
      <DialogTrigger render={<Button variant="outline" />}>Keyboard shortcuts</DialogTrigger>
      <DialogContent tone="reader" size="md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Your configured keys.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost">Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Keyboard shortcuts' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    const surface = dialog.querySelector<HTMLElement>('[data-glass-tier="stage"]');
    await expect(surface).not.toBeNull();
    await expect(surface!.className).not.toContain('zoom-in-97');
    await expect(surface!.className).not.toContain('slide-in-from-bottom-2');
    await expect(dialog.querySelector('[data-overlay-texture]')).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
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

const SIZE_CAPS: Record<DialogSize, number> = { sm: 400, md: 512, lg: 672, xl: 896 };

const reducedMotion = () => {
  setInAppReducedMotionPreference(true);
  return () => setInAppReducedMotionPreference(false);
};

/** A long flow on the §3.4 grammar: header, a scrolling `DialogBody`, footer, close button. */
function SizedDialog({
  size,
  presentation,
}: {
  size: DialogSize;
  presentation?: 'dialog' | 'auto';
}) {
  return (
    <Dialog {...(presentation !== undefined ? { presentation } : {})}>
      <DialogTrigger render={<Button variant="outline" />}>Install provider</DialogTrigger>
      <DialogContent size={size}>
        <DialogHeader>
          <DialogTitle>Install MangaDex?</DialogTitle>
          <DialogDescription>
            Review what this provider can do before installing it.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="flex flex-col gap-2 type-body">
            {LONG_NOTES.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline">Cancel</Button>
          <Button>Install</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

async function openSized(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Install provider' }));
  return screen.findByRole('dialog', { name: 'Install MangaDex?' });
}

/**
 * Size tiers (DESIGN.md §7.4): the dialog caps at its step, the header and footer stay in view
 * while the body scrolls, and the close button at top-end closes it and returns focus.
 */
export const SizeLg: Story = {
  render: () => <SizedDialog size="lg" />,
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Install provider' });
    const dialog = await openSized(canvasElement);
    await expect(dialog).toHaveAttribute('data-size', 'lg');
    await expect(dialog.getBoundingClientRect().width).toBeLessThanOrEqual(SIZE_CAPS.lg);
    const body = dialog.querySelector<HTMLElement>('[data-slot="dialog-body"]')!;
    await waitFor(() => expect(body.scrollHeight).toBeGreaterThan(body.clientHeight));
    const footer = within(dialog).getByRole('button', { name: 'Install' });
    await expect(footer.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    const close = within(dialog).getByRole('button', { name: 'Close' });
    await expect(close.getBoundingClientRect().top).toBeLessThan(
      within(dialog).getByRole('heading').getBoundingClientRect().bottom,
    );
    await userEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** The `lg` dialog under the dark token set. */
export const SizeLgDark: Story = { ...SizeLg, globals: { theme: 'dark' } };

/** `sm`, the confirmation step. */
export const SizeSm: Story = {
  render: () => <SizedDialog size="sm" />,
  play: async ({ canvasElement }) => {
    const dialog = await openSized(canvasElement);
    await expect(dialog.getBoundingClientRect().width).toBeLessThanOrEqual(SIZE_CAPS.sm);
  },
};

/** `md`, the default step for small forms. */
export const SizeMd: Story = {
  render: () => <SizedDialog size="md" />,
  play: async ({ canvasElement }) => {
    const dialog = await openSized(canvasElement);
    await expect(dialog.getBoundingClientRect().width).toBeLessThanOrEqual(SIZE_CAPS.md);
  },
};

/** `xl`, for merge and migration review. */
export const SizeXl: Story = {
  render: () => <SizedDialog size="xl" />,
  play: async ({ canvasElement }) => {
    const dialog = await openSized(canvasElement);
    await expect(dialog.getBoundingClientRect().width).toBeLessThanOrEqual(SIZE_CAPS.xl);
  },
};

/** The sized dialog with reduced motion: it still opens, closes and returns focus, at once. */
export const SizeReducedMotion: Story = { ...SizeLg, beforeEach: reducedMotion };

function DestructiveConfirmation() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="destructive" />}>Remove selected</DialogTrigger>
      <DialogContent role="alertdialog" size="sm">
        <DialogHeader>
          <DialogTitle>Remove 3 titles?</DialogTitle>
          <DialogDescription>
            Their progress and favorites leave this device. You can add them back later.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline">Cancel</Button>
          <Button variant="destructive">Remove 3 titles</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The destructive rule, enforced by the primitive (DESIGN.md §7.4): an `sm` alertdialog with no
 * close button, focus on Cancel, an outside press that does nothing and Escape as Cancel. It only
 * fades in. Pending, success and failure are the caller's: keep it open with the action pending
 * and Cancel disabled, close it on success (Undo in a toast), and show an inline `Alert` with
 * Retry on failure.
 */
export const Destructive: Story = {
  render: () => <DestructiveConfirmation />,
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Remove selected' });
    await userEvent.click(trigger);
    const alert = await screen.findByRole('alertdialog', {
      name: 'Remove 3 titles?',
      description: /leave this device/,
    });
    await expect(within(alert).queryByRole('button', { name: 'Close' })).toBeNull();
    await waitFor(() =>
      expect(within(alert).getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    );
    const panel = alert.querySelector('[data-glass-tier="thick"]')!;
    await expect(panel.className).not.toMatch(/zoom-in|slide-in/);

    const scrim = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]')!;
    await userEvent.click(scrim, { pointerEventsCheck: 0 });
    await expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** The destructive confirmation under the dark token set. */
export const DestructiveDark: Story = { ...Destructive, globals: { theme: 'dark' } };

/** The destructive confirmation with reduced motion. */
export const DestructiveReducedMotion: Story = { ...Destructive, beforeEach: reducedMotion };

/**
 * ResponsiveDialog (proposal N15): below 600px an `auto` dialog of `md` or larger presents as a
 * bottom drawer: full width, at most 92% of the viewport, a drag handle, the body scrolling and the
 * footer above the safe inset. Dragging the handle down past 35% (or flicking it) dismisses it.
 */
export const PhoneDrawer: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => <SizedDialog size="lg" presentation="auto" />,
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Install provider' });
    const dialog = await openSized(canvasElement);
    await expect(dialog).toHaveAttribute('data-dialog-presentation', 'drawer');
    // The drawer's entry slide has to land before its geometry is final.
    await waitFor(() => expect(dialog.getAnimations({ subtree: true })).toHaveLength(0));
    const box = dialog.getBoundingClientRect();
    await expect(box.width).toBe(window.innerWidth);
    await expect(Math.round(box.bottom)).toBe(window.innerHeight);
    await expect(box.height).toBeLessThanOrEqual(window.innerHeight * 0.92 + 1);
    const body = dialog.querySelector<HTMLElement>('[data-slot="dialog-body"]')!;
    await waitFor(() => expect(body.scrollHeight).toBeGreaterThan(body.clientHeight));
    const handle = dialog.querySelector('[data-drawer-handle]');
    await expect(handle).toHaveAttribute('aria-hidden', 'true');
    // The header centres below `sm` and keeps the close button's room on both sides.
    const header = dialog.querySelector<HTMLElement>('[data-slot="dialog-header"]')!;
    const headerBox = header.getBoundingClientRect();
    const styles = getComputedStyle(header);
    await expect(styles.paddingLeft).toBe(styles.paddingRight);
    await expect(Math.abs(headerBox.left + headerBox.width / 2 - box.width / 2)).toBeLessThan(2);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** The phone drawer under the dark token set. */
export const PhoneDrawerDark: Story = {
  ...PhoneDrawer,
  globals: { viewport: { value: 'mobile390' }, theme: 'dark' },
};

/** The phone drawer with reduced motion: it appears and leaves at once. */
export const PhoneDrawerReducedMotion: Story = { ...PhoneDrawer, beforeEach: reducedMotion };

/** Drag-to-dismiss: a drag of the handle past 35% of the drawer closes it and returns focus. */
export const PhoneDrawerDrag: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => <SizedDialog size="md" presentation="auto" />,
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Install provider' });
    const dialog = await openSized(canvasElement);
    await waitFor(() => expect(dialog.getAnimations({ subtree: true })).toHaveLength(0));
    const handle = dialog.querySelector<HTMLElement>('[data-drawer-handle]')!;
    const panel = dialog.querySelector<HTMLElement>('[data-drawer-panel]')!;
    const start = handle.getBoundingClientRect();
    const x = start.left + start.width / 2;
    const y = start.top + start.height / 2;
    const travel = panel.getBoundingClientRect().height * 0.6;
    // The gesture plugins load on demand; the handle takes the drag once Draggable styles it.
    await waitFor(() => expect(handle.style.touchAction).not.toBe(''));
    const pointer = { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true };
    handle.dispatchEvent(
      new PointerEvent('pointerdown', { ...pointer, clientX: x, clientY: y, buttons: 1 }),
    );
    for (let step = 1; step <= 6; step += 1) {
      document.dispatchEvent(
        new PointerEvent('pointermove', {
          ...pointer,
          clientX: x,
          clientY: y + (travel * step) / 6,
          buttons: 1,
        }),
      );
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    document.dispatchEvent(
      new PointerEvent('pointerup', { ...pointer, clientX: x, clientY: y + travel }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

function SortDialog() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>Save search</DialogTrigger>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Save search</DialogTitle>
          <DialogDescription>Pick how the saved results sort.</DialogDescription>
        </DialogHeader>
        <Select defaultValue="newest">
          <SelectTrigger aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">Newest</SelectItem>
            <SelectItem value="oldest">Oldest</SelectItem>
          </SelectContent>
        </Select>
        <DialogFooter>
          <Button variant="outline">Cancel</Button>
          <Button>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Focus return through a nested Select: Escape closes the open Select first (focus back on its
 * trigger), the next Escape closes the dialog, and focus lands on the dialog's trigger.
 */
export const NestedSelectFocusReturn: Story = {
  render: () => <SortDialog />,
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Save search' });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Save search' });
    const sort = within(dialog).getByRole('combobox', { name: 'Sort' });
    await userEvent.click(sort);
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await waitFor(() => expect(sort).toHaveFocus());
    await expect(screen.getByRole('dialog', { name: 'Save search' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/**
 * A scrim press dismisses at once, with no exit, so the page takes input straight away (DESIGN.md
 * §5): while a press-dismissed dialog is still exiting, the engine eats presses over its scrim.
 * Reopening right after the scrim press opens the dialog again; Escape still exits with motion.
 */
export const ScrimDismissThenReopen: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Rename category' });
    await userEvent.click(trigger);
    await screen.findByRole('dialog', { name: 'Rename category' });
    const scrim = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]')!;
    await userEvent.click(scrim, { pointerEventsCheck: 0 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // No exit plays: the scrim is gone well inside the 140ms exit it would otherwise run.
    await waitFor(
      () => expect(document.querySelector('[data-slot="dialog-backdrop"]')).toBeNull(),
      {
        timeout: 100,
      },
    );
    await userEvent.click(trigger);
    await expect(await screen.findByRole('dialog', { name: 'Rename category' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** No panel: a picture lifted off the page beside its menu, each with its own surface. */
export const WithoutSurface: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>Take a look</DialogTrigger>
      <DialogContent surface="none">
        <div className="flex flex-col items-center gap-4">
          <div aria-hidden="true" className="size-40 rounded-box bg-primary" />
          <Card>
            <DialogTitle>Kumo Scans</DialogTitle>
            <Button variant="ghost">See its details</Button>
          </Card>
        </div>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Take a look' });
    await userEvent.click(trigger);
    await screen.findByRole('dialog', { name: 'Kumo Scans' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};
