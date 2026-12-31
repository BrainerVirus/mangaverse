import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Grid3x3, List, Rows3 } from '../src/icons/index.js';
import { SegmentedControl } from '../src/index.js';
import type { SegmentedControlProps } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const LAYOUTS = [
  { value: 'grid', label: 'Grid', icon: <Grid3x3 aria-hidden /> },
  { value: 'list', label: 'List', icon: <List aria-hidden /> },
  { value: 'compact', label: 'Compact', icon: <Rows3 aria-hidden /> },
] as const;

type Layout = (typeof LAYOUTS)[number]['value'];

const RANGES = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
] as const;

/** Keeps the value in its own state, the way the library toolbar does. */
function Controlled<T extends string>({ value, onChange, ...props }: SegmentedControlProps<T>) {
  const [current, setCurrent] = React.useReducer((_: T, next: T) => next, value);
  return (
    <SegmentedControl
      {...props}
      value={current}
      onChange={(next) => {
        setCurrent(next);
        onChange(next);
      }}
    />
  );
}

const meta = {
  title: 'Primitives/SegmentedControl',
  component: SegmentedControl,
  args: {
    label: 'Library layout',
    value: 'grid' as Layout,
    options: LAYOUTS,
    onChange: fn(),
  },
  render: (args) => <Controlled {...args} />,
} satisfies Meta<typeof SegmentedControl<Layout>>;

export default meta;
type Story = StoryObj<typeof meta>;

const option = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).getByRole('radio', { name });

const pillOf = (group: HTMLElement) => {
  const pill = group.querySelector<HTMLElement>('[data-slot="segmented-control-indicator"]');
  if (pill === null) throw new Error('no segmented-control indicator');
  return pill;
};

/** The pill sits exactly on `item`: the measured box matches the item's own box. */
const expectPillOn = async (pill: HTMLElement, item: HTMLElement) => {
  await waitFor(async () => {
    await expect(pill).toHaveAttribute('data-visible');
    const left = Number.parseFloat(
      pill.style.getPropertyValue('--segmented-control-indicator-left'),
    );
    const width = Number.parseFloat(
      pill.style.getPropertyValue('--segmented-control-indicator-width'),
    );
    await expect(left).toBeCloseTo(item.offsetLeft, 0);
    await expect(width).toBeCloseTo(item.offsetWidth, 0);
  });
};

/** The library layout control: icon options, one tab stop, arrows move and choose. */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const group = within(canvasElement).getByRole('radiogroup', { name: 'Library layout' });
    const pill = pillOf(group);
    await expect(pill).toHaveAttribute('aria-hidden', 'true');
    await expectPillOn(pill, option(canvasElement, 'Grid'));
    await expect(pill).toHaveAttribute('data-activation-direction', 'none');

    await userEvent.tab();
    await expect(option(canvasElement, 'Grid')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(option(canvasElement, 'List')).toHaveFocus();
    await expect(option(canvasElement, 'List')).toHaveAttribute('aria-checked', 'true');
    await expect(args.onChange).toHaveBeenLastCalledWith('list');
    await expectPillOn(pill, option(canvasElement, 'List'));
    await expect(pill).toHaveAttribute('data-activation-direction', 'right');

    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    await expect(option(canvasElement, 'Compact')).toHaveFocus();
    await expect(option(canvasElement, 'Compact')).toHaveAttribute('aria-checked', 'true');

    // One tab stop: Tab leaves the group.
    await userEvent.tab();
    await expect(group).not.toContainElement(document.activeElement as HTMLElement | null);
  },
};

/** Text and icon options, horizontal and vertical; the pill follows each axis. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-start gap-6">
      <Controlled {...args} />
      <Controlled label="Range" value="week" options={RANGES} onChange={fn()} />
      <Controlled
        label="Range, stacked"
        value="day"
        options={RANGES}
        orientation="vertical"
        onChange={fn()}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const stacked = within(canvasElement).getByRole('radiogroup', { name: 'Range, stacked' });
    await expect(stacked).toHaveAttribute('data-orientation', 'vertical');
    const pill = pillOf(stacked);
    const month = within(stacked).getByRole('radio', { name: 'Month' });
    await userEvent.click(within(stacked).getByRole('radio', { name: 'Day' }));
    await userEvent.keyboard('{ArrowUp}');
    await expect(month).toHaveFocus();
    await expect(month).toHaveAttribute('aria-checked', 'true');
    await waitFor(() =>
      expect(
        Number.parseFloat(pill.style.getPropertyValue('--segmented-control-indicator-top')),
      ).toBeCloseTo(month.offsetTop, 0),
    );
    // ArrowUp wraps from Day to Month; the direction is where the pill moved on screen.
    await expect(pill).toHaveAttribute('data-activation-direction', 'down');
  },
};

/** Disabled (nothing focuses or changes) and read-only (arrows move focus, nothing changes). */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col items-start gap-4">
      <Controlled {...args} label="Disabled layout" disabled />
      <Controlled {...args} label="Read-only layout" readOnly />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const disabled = canvas.getByRole('radiogroup', { name: 'Disabled layout' });
    const readOnly = canvas.getByRole('radiogroup', { name: 'Read-only layout' });
    await expect(disabled).toHaveAttribute('data-disabled');
    await expect(readOnly).toHaveAttribute('data-readonly');

    // Tab skips the disabled group and lands on the read-only one's checked option.
    await userEvent.tab();
    const readOnlyGrid = within(readOnly).getByRole('radio', { name: 'Grid' });
    await expect(readOnlyGrid).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(within(readOnly).getByRole('radio', { name: 'List' })).toHaveFocus();
    await expect(readOnlyGrid).toHaveAttribute('aria-checked', 'true');
    await expect(args.onChange).not.toHaveBeenCalled();
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the control carries no glass, so it must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, choosing still lands the pill on the option; its slide is CSS-gated. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const group = within(canvasElement).getByRole('radiogroup');
    const pill = pillOf(group);
    await userEvent.click(option(canvasElement, 'Compact'));
    await expectPillOn(pill, option(canvasElement, 'Compact'));
    // The OS preference drops the slide; the in-app switch only governs GSAP.
    await expect(pill).toHaveClass('motion-reduce:transition-none');
  },
};

/** Long labels in a 390px column: each option keeps one line and the row scrolls sideways. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="max-w-full overflow-x-auto">
      <Controlled
        label="Reading list"
        value="all"
        options={[
          { value: 'all', label: 'All titles in library' },
          { value: 'reading', label: 'Currently reading' },
          { value: 'plan', label: 'Plan to read later' },
          { value: 'done', label: 'Completed' },
        ]}
        onChange={fn()}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const done = option(canvasElement, 'Completed');
    await userEvent.click(done);
    await expect(done).toHaveAttribute('aria-checked', 'true');
    await expectPillOn(pillOf(within(canvasElement).getByRole('radiogroup')), done);
  },
};
