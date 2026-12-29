import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { keysOf } from './keys-of.js';

type SheetContentProps = React.ComponentProps<typeof SheetContent>;
type Side = NonNullable<SheetContentProps['side']>;

const SIDES = keysOf({
  auto: true,
  right: true,
  left: true,
  top: true,
  bottom: true,
} satisfies Record<Side, true>);

interface DemoSheetProps {
  readonly label: string;
  readonly side?: Side;
  readonly surface?: SheetContentProps['surface'];
  readonly onOpenChange?: NonNullable<React.ComponentProps<typeof Sheet>['onOpenChange']>;
  readonly children?: React.ReactNode;
}

/** A sheet opened by a plain button, the way every app consumer drives it. */
function DemoSheet({ label, side, surface, onOpenChange, children }: DemoSheetProps) {
  const [open, setOpen] = React.useReducer((_: boolean, next: boolean) => next, false);
  return (
    <Sheet
      open={open}
      onOpenChange={(next, details) => {
        setOpen(next);
        onOpenChange?.(next, details);
      }}
    >
      <Button variant="outline" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <SheetContent
        {...(side !== undefined ? { side } : {})}
        {...(surface !== undefined ? { surface } : {})}
      >
        <SheetHeader>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-1">
              <SheetTitle>{label}</SheetTitle>
              <SheetDescription>Adjust how chapters open and read.</SheetDescription>
            </div>
            {surface === 'reader' ? <SheetClose /> : null}
          </div>
        </SheetHeader>
        {children ?? (
          <div className="flex flex-col gap-2">
            <Button variant="secondary">Left to right</Button>
            <Button variant="secondary">Right to left</Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

const meta = {
  title: 'Primitives/Sheet',
  component: Sheet,
  args: { onOpenChange: fn() },
  render: (args) => (
    <div className="flex flex-col items-start gap-2">
      {SIDES.map((side) => (
        <DemoSheet
          key={side}
          label={`Reader settings (${side})`}
          side={side}
          {...(args.onOpenChange !== undefined ? { onOpenChange: args.onOpenChange } : {})}
        />
      ))}
    </div>
  ),
} satisfies Meta<typeof Sheet>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Opens the sheet named `label`, returns its trigger and dialog. */
async function openSheet(canvasElement: HTMLElement, label: string) {
  const trigger = within(canvasElement).getByRole('button', { name: label });
  await userEvent.click(trigger);
  const dialog = await waitFor(async () => {
    const element = screen.getByRole('dialog', { name: label });
    await expect(element).toBeVisible();
    return element;
  });
  return { trigger, dialog };
}

async function closeWithEscape(trigger: HTMLElement, label: string) {
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: label })).toBeNull());
  await waitFor(() => expect(trigger).toHaveFocus());
}

/** `auto` is a bottom sheet in a window as narrow as a phone's, else a panel at the right. */
function shownSide(side: Side): Exclude<Side, 'auto'> {
  if (side !== 'auto') return side;
  return window.matchMedia('(max-width: 599.98px)').matches ? 'bottom' : 'right';
}

/** Opens and Escape-closes each side's sheet in turn: only one modal is open at a time. */
async function cycleSides(canvasElement: HTMLElement, sides: readonly Side[]): Promise<void> {
  const [side, ...rest] = sides;
  if (side === undefined) return;
  const label = `Reader settings (${side})`;
  const { trigger, dialog } = await openSheet(canvasElement, label);
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog).toHaveAttribute('data-sheet-popup');
  await expect(dialog).toHaveClass(`data-open:slide-in-from-${shownSide(side)}`);
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  await closeWithEscape(trigger, label);
  await cycleSides(canvasElement, rest);
}

/**
 * One sheet per side. Each opens as a modal dialog with focus inside, closes on Escape, and
 * returns focus to the button that opened it.
 */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    await cycleSides(canvasElement, SIDES);
    // The trigger opens the controlled sheet itself; each Escape asks it to close.
    await expect(args.onOpenChange).toHaveBeenCalledTimes(SIDES.length);
    await expect(args.onOpenChange).toHaveBeenLastCalledWith(
      false,
      expect.objectContaining({ reason: 'escape-key' }),
    );
  },
};

/**
 * Both surfaces and the close button. A select inside the sheet takes the first Escape: the
 * list closes and the sheet stays open; the next Escape closes the sheet.
 */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col items-start gap-2">
      <DemoSheet
        label="Reading mode"
        {...(args.onOpenChange !== undefined ? { onOpenChange: args.onOpenChange } : {})}
      >
        <Select defaultValue="paged">
          <SelectTrigger aria-label="Mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="paged">Paged</SelectItem>
            <SelectItem value="webtoon">Webtoon</SelectItem>
          </SelectContent>
        </Select>
      </DemoSheet>
      <DemoSheet label="Reader chrome" surface="glass" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const nested = await openSheet(canvasElement, 'Reading mode');
    within(nested.dialog).getByRole('combobox', { name: 'Mode' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('listbox')).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await expect(screen.getByRole('dialog', { name: 'Reading mode' })).toBeVisible();
    await closeWithEscape(nested.trigger, 'Reading mode');

    const glass = await openSheet(canvasElement, 'Reader chrome');
    // The GSAP path: no CSS transition or keyframe chases the tween.
    await expect(glass.dialog).toHaveClass(
      'transition-none',
      'data-open:animate-none',
      'data-closed:animate-none',
    );
    await userEvent.click(within(glass.dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reader chrome' })).toBeNull());
    await waitFor(() => expect(glass.trigger).toHaveFocus());
  },
};

/** The reader surface (§7.6): the GSAP path on the stage tier, in stage ink. */
export const ReaderSurface: Story = {
  render: () => <DemoSheet label="Reader settings" surface="reader" />,
  play: async ({ canvasElement }) => {
    const sheet = await openSheet(canvasElement, 'Reader settings');
    const stage = sheet.dialog.querySelector<HTMLElement>('[data-glass-tier="stage"]');
    await expect(stage).not.toBeNull();
    await expect(stage).toHaveAttribute('data-glass-tone', 'reader');
    await expect(stage!.className).toContain('text-stage-foreground');
    await userEvent.click(within(sheet.dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Reader settings' })).toBeNull(),
    );
    await waitFor(() => expect(sheet.trigger).toHaveFocus());
  },
};

/** The open and close flow under the dark token set. */
export const Dark: Story = {
  ...States,
  globals: { theme: 'dark' },
};

/** The low-end glass profile. */
export const CheapGlass: Story = {
  ...States,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...States,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the sheet and its scrim open and close without sliding or fading. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  render: () => <DemoSheet label="Reader settings" />,
  play: async ({ canvasElement }) => {
    const { trigger, dialog } = await openSheet(canvasElement, 'Reader settings');
    await expect(dialog).toHaveClass(
      'motion-reduce:data-open:animate-none',
      'motion-reduce:data-closed:animate-none',
      // The exit holds its last frame until the popup unmounts (#542).
      'data-closed:fill-mode-forwards',
    );
    await closeWithEscape(trigger, 'Reader settings');
  },
};

/** A long bottom sheet at 390px: it stays inside the viewport and its content scrolls. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <DemoSheet label="Chapters" side="bottom">
      <div className="flex flex-col gap-2">
        {Array.from({ length: 40 }, (_, index) => (
          <Button key={index} variant="ghost">
            {`Chapter ${index + 1}: The very long title of a webtoon episode`}
          </Button>
        ))}
      </div>
    </DemoSheet>
  ),
  play: async ({ canvasElement }) => {
    const { trigger, dialog } = await openSheet(canvasElement, 'Chapters');
    await waitFor(() => expect(dialog.scrollHeight).toBeGreaterThan(dialog.clientHeight));
    await expect(dialog.getBoundingClientRect().height).toBeLessThanOrEqual(window.innerHeight);
    await closeWithEscape(trigger, 'Chapters');
  },
};
