import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import { SlidersHorizontal } from '../src/icons/index.js';
import { Button } from '../src/index.js';
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '../src/components/ui/popover.js';
import { Checkbox } from '../src/components/ui/checkbox.js';
import { Label } from '../src/components/ui/label.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../src/components/ui/dialog.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

interface SortAndViewProps {
  readonly onOpenChange?: (open: boolean) => void;
}

/** The chapter toolbar's sort-and-view popover (proposal N3 consumers). */
function SortAndView({ onOpenChange }: SortAndViewProps) {
  return (
    <Popover {...(onOpenChange !== undefined ? { onOpenChange } : {})}>
      <PopoverTrigger asChild>
        <Button variant="outline">
          <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />
          Sort and view
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <PopoverTitle>Sort and view</PopoverTitle>
            <PopoverDescription>Applies to this title only.</PopoverDescription>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="unread-only" />
            <Label htmlFor="unread-only">Unread chapters only</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="downloaded-only" defaultChecked />
            <Label htmlFor="downloaded-only">Downloaded only</Label>
          </div>
          <div className="flex justify-end">
            <PopoverClose asChild>
              <Button size="sm">Done</Button>
            </PopoverClose>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const meta = {
  title: 'Primitives/Popover',
  component: SortAndView,
  args: { onOpenChange: fn() },
  render: (args) => (
    <div className="flex min-h-96 justify-center">
      <SortAndView {...args} />
    </div>
  ),
} satisfies Meta<typeof SortAndView>;

export default meta;
type Story = StoryObj<typeof meta>;

const triggerIn = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('button', { name: 'Sort and view' });

/** Keyboard: Enter opens and focus moves in; Tab stays useful; Escape closes and focus returns. */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const trigger = triggerIn(canvasElement);
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Sort and view' });
    await expect(args.onOpenChange).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(trigger).toHaveFocus();

    // A Close part closes it too, and focus returns the same way.
    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(trigger).toHaveFocus();
  },
};

/** The open popover (light): thick glass, opaque in Hanko Pop, so a plain raised surface there. */
export const Open: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(triggerIn(canvasElement));
    const dialog = await screen.findByRole('dialog', { name: 'Sort and view' });
    await expect(dialog).toHaveAttribute('data-glass-tier', 'thick');
  },
};

/** The open popover under the dark token set. */
export const OpenDark: Story = { ...Open, globals: { theme: 'dark' } };

/** Reduced transparency: the glass resolves to its solid fallback. */
export const SolidDark: Story = { ...Open, globals: { theme: 'dark', glass: 'solid' } };

/**
 * Escape layering (as in the Command palette): a popover inside a dialog closes alone and focus
 * returns to its trigger; the dialog stays. Inside the dialog's glass it is a solid popover fill.
 */
export const InsideDialog: Story = {
  render: () => (
    <Dialog defaultOpen>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Filters</DialogTitle>
          <DialogDescription>Narrow the chapter list.</DialogDescription>
        </DialogHeader>
        <SortAndView />
      </DialogContent>
    </Dialog>
  ),
  play: async () => {
    const trigger = await screen.findByRole('button', { name: 'Sort and view' });
    await userEvent.click(trigger);
    const popover = await screen.findByRole('dialog', { name: 'Sort and view' });
    await expect(popover).toHaveAttribute('data-surface', 'solid');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sort and view' })).toBeNull());
    await expect(screen.getByRole('dialog', { name: 'Filters' })).toBeVisible();
    await expect(trigger).toHaveFocus();
  },
};

/** With reduced motion on (in-app), the popover appears and leaves without its scale and fade. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const trigger = triggerIn(canvasElement);
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Sort and view' });
    await expect(getComputedStyle(dialog).animationName).toBe('none');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(trigger).toHaveFocus();
  },
};
