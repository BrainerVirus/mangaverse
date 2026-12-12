import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Label, Switch } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

type SwitchStoryProps = React.ComponentProps<typeof Switch> & { readonly label: string };

/** A labelled switch that owns its checked state, the way settings rows hold a preference. */
function LabelledSwitch({
  label,
  checked: initial = false,
  onCheckedChange,
  id,
  ...props
}: SwitchStoryProps) {
  const [checked, setChecked] = React.useReducer((_: boolean, next: boolean) => next, initial);
  const fallbackId = React.useId();
  const switchId = id ?? fallbackId;
  return (
    <div className="flex items-center gap-3">
      <Switch
        {...props}
        id={switchId}
        checked={checked}
        onCheckedChange={(next) => {
          setChecked(next);
          onCheckedChange?.(next);
        }}
      />
      <Label htmlFor={switchId}>{label}</Label>
    </div>
  );
}

const meta = {
  title: 'Primitives/Switch',
  component: LabelledSwitch,
  args: { label: 'Keep screen awake while reading', onCheckedChange: fn() },
  argTypes: {
    checked: { control: 'boolean' },
    disabled: { control: 'boolean' },
  },
} satisfies Meta<typeof LabelledSwitch>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One reader preference, off by default. */
export const Default: Story = {};

/** The off and on tracks side by side: the only visual axis the switch has. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-4">
      <LabelledSwitch {...args} label="Off: download over Wi-Fi only" />
      <LabelledSwitch {...args} checked label="On: show page numbers" />
    </div>
  ),
};

/** Off, on, disabled off and disabled on; focus-visible is proven by `KeyboardToggle`. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-4">
      <LabelledSwitch {...args} label="Resting off" />
      <LabelledSwitch {...args} checked label="Resting on" />
      <LabelledSwitch {...args} disabled label="Disabled off" />
      <LabelledSwitch {...args} checked disabled label="Disabled on" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('switch', { name: 'Resting off' })).not.toBeChecked();
    await expect(canvas.getByRole('switch', { name: 'Resting on' })).toBeChecked();
    await expect(canvas.getByRole('switch', { name: 'Disabled off' })).toBeDisabled();
    await expect(canvas.getByRole('switch', { name: 'Disabled on' })).toBeChecked();
  },
};

/** Tab reaches the switch (focus-visible ring); Space and Enter each toggle it once. */
export const KeyboardToggle: Story = {
  play: async ({ args, canvasElement }) => {
    const toggle = within(canvasElement).getByRole('switch', {
      name: 'Keep screen awake while reading',
    });

    await userEvent.tab();
    await expect(toggle).toHaveFocus();
    await expect(toggle).toHaveClass('focus-visible:ring-2');

    await userEvent.keyboard(' ');
    await expect(toggle).toBeChecked();
    await expect(args.onCheckedChange).toHaveBeenLastCalledWith(true);

    await userEvent.keyboard('{Enter}');
    await expect(toggle).not.toBeChecked();
    await expect(args.onCheckedChange).toHaveBeenLastCalledWith(false);
    await expect(args.onCheckedChange).toHaveBeenCalledTimes(2);
    await expect(toggle).toHaveFocus();
  },
};

const formSubmitted = fn();

/** Enter toggles the switch inside a form and never submits it. */
export const EnterDoesNotSubmit: Story = {
  beforeEach: () => {
    formSubmitted.mockClear();
  },
  render: (args) => (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        formSubmitted();
      }}
    >
      <LabelledSwitch {...args} name="awake" value="on" />
    </form>
  ),
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole('switch', {
      name: 'Keep screen awake while reading',
    });
    await userEvent.click(toggle);
    await expect(toggle).toBeChecked();
    await userEvent.keyboard('{Enter}');
    await expect(toggle).not.toBeChecked();
    await expect(formSubmitted).not.toHaveBeenCalled();
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the switch carries no glass, so it must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the thumb jumps without a transform transition. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** A long label in a 390px column: the track keeps its size and the label wraps. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    label:
      'Keep the screen awake while a chapter is open, even when the device would normally dim after a minute',
  },
  render: (args) => (
    <div className="max-w-sm">
      <LabelledSwitch {...args} />
    </div>
  ),
};
