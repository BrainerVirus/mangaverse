import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { buttonSizes, buttonVariants, ToggleGroup, ToggleGroupItem } from '../src/index.js';
import type { ToggleGroupItemProps, ToggleGroupProps } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { keysOf } from './keys-of.js';

const variants = keysOf(buttonVariants);
const sizes = keysOf(buttonSizes).filter((size) => size !== 'icon');

type Mode = 'single' | 'double' | 'scroll';

type GroupStoryProps = Omit<ToggleGroupProps<Mode>, 'value' | 'children'> & {
  readonly initial?: Mode | undefined;
  readonly variant?: ToggleGroupItemProps['variant'];
  readonly size?: ToggleGroupItemProps['size'];
  readonly tone?: ToggleGroupItemProps['tone'];
  readonly scrollDisabled?: boolean | undefined;
  readonly labels?: Readonly<Record<Mode, string>> | undefined;
};

const MODE_LABELS: Readonly<Record<Mode, string>> = {
  single: 'Single page',
  double: 'Double page',
  scroll: 'Vertical scroll',
};

/** A reading-mode picker that owns its single pressed value, as the reader settings do. */
function ReadingModeGroup({
  initial = 'single',
  onChange,
  variant = 'outline',
  size = 'sm',
  tone,
  scrollDisabled = false,
  labels = MODE_LABELS,
  ...props
}: GroupStoryProps) {
  const [value, setValue] = React.useReducer((_: Mode, next: Mode) => next, initial);
  return (
    <ToggleGroup
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    >
      {keysOf(labels).map((mode) => (
        <ToggleGroupItem
          key={mode}
          value={mode}
          variant={variant}
          size={size}
          {...(tone !== undefined ? { tone } : {})}
          disabled={mode === 'scroll' && scrollDisabled}
        >
          {labels[mode]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

const meta = {
  title: 'Primitives/ToggleGroup',
  component: ReadingModeGroup,
  args: { label: 'Reading mode', onChange: fn() },
  argTypes: {
    variant: { control: 'select', options: variants },
    size: { control: 'select', options: sizes },
    spacing: { control: 'inline-radio', options: ['tight', 'loose'] },
    orientation: { control: 'inline-radio', options: ['horizontal', 'vertical'] },
    disabled: { control: 'boolean' },
  },
} satisfies Meta<typeof ReadingModeGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The reader's mode picker with single page pressed. */
export const Default: Story = {};

/** The stage tone (§7.6): stage ink on stage glass, the pressed choice inverted. */
export const Stage: Story = {
  args: { tone: 'stage' },
  render: (args) => (
    <div className="glass-stage p-4">
      <ReadingModeGroup {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const item = within(canvasElement).getByRole('button', { name: 'Single page' });
    await expect(item).toHaveClass('text-stage-foreground');
    await expect(item.className).toContain('data-[pressed]:bg-stage-selected');
  },
};

/** Every `buttonVariants` entry at every text size, iterated from the maps. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-4">
      {variants.map((variant) =>
        sizes.map((size) => (
          <ReadingModeGroup
            key={`${variant}-${size}`}
            {...args}
            label={`Reading mode (${variant}, ${size})`}
            variant={variant}
            size={size}
          />
        )),
      )}
    </div>
  ),
};

/** Resting, a disabled item, a disabled group, loose spacing, vertical, and a visible label. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-4">
      <ReadingModeGroup {...args} label="Resting" />
      <ReadingModeGroup {...args} label="One item disabled" scrollDisabled />
      <ReadingModeGroup {...args} label="Group disabled" disabled />
      <ReadingModeGroup {...args} label="Loose spacing" spacing="loose" />
      <ReadingModeGroup {...args} label="Vertical" orientation="vertical" />
      <div className="flex flex-col gap-2">
        <span id="visible-mode-label" className="text-sm">
          Visible label
        </span>
        <ReadingModeGroup {...args} label="Ignored name" labelId="visible-mode-label" />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('group', { name: 'Visible label' })).toBeInTheDocument();
    const partial = within(canvas.getByRole('group', { name: 'One item disabled' }));
    // A disabled item stays focusable in the roving group, so it is aria-disabled.
    await expect(partial.getByRole('button', { name: 'Vertical scroll' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    const whole = within(canvas.getByRole('group', { name: 'Group disabled' }));
    for (const button of whole.getAllByRole('button')) {
      await expect(button).toHaveAttribute('aria-disabled', 'true');
    }
  },
};

/** One tab stop; arrows, Home and End move focus; Space and Enter press; a pressed item stays pressed. */
export const KeyboardNavigation: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const single = canvas.getByRole('button', { name: 'Single page' });
    const double = canvas.getByRole('button', { name: 'Double page' });
    const scroll = canvas.getByRole('button', { name: 'Vertical scroll' });

    await userEvent.tab();
    await expect(single).toHaveFocus();
    await expect(single).toHaveAttribute('aria-pressed', 'true');

    await userEvent.keyboard('{ArrowRight}');
    await expect(double).toHaveFocus();
    await expect(args.onChange).not.toHaveBeenCalled();

    await userEvent.keyboard(' ');
    await expect(double).toHaveAttribute('aria-pressed', 'true');
    await expect(single).toHaveAttribute('aria-pressed', 'false');
    await expect(args.onChange).toHaveBeenLastCalledWith('double');

    await userEvent.keyboard('{End}');
    await expect(scroll).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(scroll).toHaveAttribute('aria-pressed', 'true');
    await expect(args.onChange).toHaveBeenLastCalledWith('scroll');

    await userEvent.keyboard('{Home}');
    await expect(single).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(scroll).toHaveFocus();

    // Pressing the pressed item again keeps it pressed and reports nothing new.
    await userEvent.keyboard(' ');
    await expect(scroll).toHaveAttribute('aria-pressed', 'true');
    await expect(args.onChange).toHaveBeenCalledTimes(2);

    // Leaving the group is a single Tab: the items share one tab stop.
    await userEvent.tab();
    await expect(scroll).not.toHaveFocus();
    await expect(double).not.toHaveFocus();
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the group carries no glass, so it must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the colour transition is the only motion and the end state is static. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** Long labels in a 390px column: the group wraps instead of overflowing the viewport. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    labels: {
      single: 'Single page, right to left',
      double: 'Double page spread',
      scroll: 'Continuous vertical webtoon scroll',
    },
  },
  render: (args) => (
    <div className="max-w-sm">
      <ReadingModeGroup {...args} className="flex-wrap" />
    </div>
  ),
};
