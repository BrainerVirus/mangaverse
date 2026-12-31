import type { ReactNode } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { CheckCheck, FolderPlus, Trash2, X } from '../src/icons/index.js';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Button, useStateReducer } from '../src/index.js';
import {
  ActionBar,
  ActionBarButton,
  ActionBarCount,
  ActionBarGroup,
  type ActionBarProps,
} from '../src/components/action-bar.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const TITLES = Array.from({ length: 18 }, (_, index) => `Volume ${index + 1}`);

/** A page behind the bar. Its scroller reserves the bar's height (the N11 focus contract). */
function Page({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 pb-24">
      <ul className="flex flex-col gap-2 type-body">
        {TITLES.map((title) => (
          <li key={title}>{title}</li>
        ))}
      </ul>
      {children}
    </div>
  );
}

function BulkBar({
  open,
  placement,
  onRemove,
}: {
  open: boolean;
  placement: 'bottom-floating' | 'bottom-docked';
  onRemove: () => void;
}) {
  return (
    <ActionBar label="Selection actions" open={open} placement={placement}>
      <ActionBarCount>3 selected</ActionBarCount>
      <ActionBarGroup label="Edit selection">
        <ActionBarButton aria-label="Mark read" size="icon">
          <CheckCheck aria-hidden="true" />
        </ActionBarButton>
        <ActionBarButton aria-label="Add to category" size="icon">
          <FolderPlus aria-hidden="true" />
        </ActionBarButton>
        <ActionBarButton variant="destructive" onClick={onRemove}>
          <Trash2 aria-hidden="true" />
          Remove
        </ActionBarButton>
      </ActionBarGroup>
      <ActionBarGroup label="Selection">
        <ActionBarButton aria-label="Cancel selection" size="icon">
          <X aria-hidden="true" />
        </ActionBarButton>
      </ActionBarGroup>
    </ActionBar>
  );
}

type ActionBarStoryArgs = ActionBarProps & { onRemove: () => void };

const meta = {
  title: 'Patterns/ActionBar',
  component: ActionBar,
  args: { label: 'Selection actions', placement: 'bottom-floating', onRemove: fn() },
  argTypes: {
    placement: { control: 'inline-radio', options: ['bottom-floating', 'bottom-docked'] },
  },
  render: ({ placement, onRemove }) => (
    <Page>
      <BulkBar open placement={placement ?? 'bottom-floating'} onRemove={onRemove} />
    </Page>
  ),
} satisfies Meta<ActionBarStoryArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

async function expectSettled(canvasElement: HTMLElement) {
  const bar = canvasElement.querySelector<HTMLElement>('[data-slot="action-bar"]')!;
  await waitFor(() => expect(getComputedStyle(bar).opacity).toBe('1'));
  await waitFor(() =>
    expect(getComputedStyle(bar).transform).toMatch(/none|matrix\(1, 0, 0, 1, 0, 0\)/),
  );
  return bar;
}

/**
 * Floating (the default): regular glass, the theme's edge, 12px from the edges and above the
 * phone bottom navigation. Each group is one tab stop; the arrows rove inside it.
 */
export const Floating: Story = {
  play: async ({ args, canvasElement }) => {
    const bar = await expectSettled(canvasElement);
    const region = within(canvasElement).getByRole('region', { name: 'Selection actions' });
    await expect(region).toContainElement(bar);
    await expect(within(region).getByText('3 selected')).toHaveAttribute('aria-live', 'polite');
    const box = bar.getBoundingClientRect();
    await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight - 12);

    within(region).getByRole('button', { name: 'Mark read' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(within(region).getByRole('button', { name: 'Add to category' })).toHaveFocus();
    await userEvent.keyboard('{End}');
    const remove = within(region).getByRole('button', { name: 'Remove' });
    await expect(remove).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onRemove).toHaveBeenCalledOnce();
    await userEvent.tab();
    await expect(within(region).getByRole('button', { name: 'Cancel selection' })).toHaveFocus();
  },
};

/** The floating bar under the dark token set. */
export const FloatingDark: Story = { ...Floating, globals: { theme: 'dark' } };

/** On a phone the floating bar sits above the bottom navigation's 56px and the safe inset. */
export const FloatingPhone: Story = {
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    const bar = await expectSettled(canvasElement);
    const box = bar.getBoundingClientRect();
    await expect(box.left).toBe(12);
    await expect(window.innerWidth - box.right).toBe(12);
    await expect(window.innerHeight - box.bottom).toBeGreaterThanOrEqual(56 + 12);
  },
};

/** Docked: full width with only a top edge, as for a detail page's sticky call to action. */
export const Docked: Story = {
  args: { placement: 'bottom-docked' },
  play: async ({ canvasElement }) => {
    const bar = await expectSettled(canvasElement);
    const box = bar.getBoundingClientRect();
    await expect(box.width).toBe(window.innerWidth);
    const style = getComputedStyle(bar);
    await expect(style.borderBottomWidth).toBe('0px');
    await expect(style.borderLeftWidth).toBe('0px');
    await expect(style.borderTopLeftRadius).toBe('0px');
  },
};

/** The docked bar under the dark token set. */
export const DockedDark: Story = { ...Docked, globals: { theme: 'dark' } };

function Toggleable({ onRemove }: { onRemove: () => void }) {
  const [open, setOpen] = useStateReducer((_: boolean, next: boolean) => next, false);
  return (
    <Page>
      <Button variant="outline" onClick={() => setOpen(!open)}>
        {open ? 'Leave selection' : 'Select titles'}
      </Button>
      <BulkBar open={open} placement="bottom-floating" onRemove={onRemove} />
    </Page>
  );
}

/**
 * Presence (proposal m15): closed, the bar is hidden and inert, so Tab skips it; opening raises it
 * from 24px below, and closing sends it down and hides it again.
 */
export const Presence: Story = {
  render: ({ onRemove }) => <Toggleable onRemove={onRemove} />,
  play: async ({ canvasElement }) => {
    const bar = canvasElement.querySelector<HTMLElement>('[data-slot="action-bar"]')!;
    await expect(getComputedStyle(bar).visibility).toBe('hidden');
    await expect(bar.parentElement).toHaveAttribute('inert');

    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Select titles' }));
    await expectSettled(canvasElement);
    await expect(within(canvasElement).getByRole('region', { name: 'Selection actions' })).toBe(
      bar.parentElement,
    );

    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Leave selection' }));
    await waitFor(() => expect(getComputedStyle(bar).visibility).toBe('hidden'));
  },
};

/** With reduced motion the bar appears and leaves at once, with no travel. */
export const PresenceReducedMotion: Story = {
  ...Presence,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};
