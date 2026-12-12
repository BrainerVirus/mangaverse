import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Checkbox, CheckboxGroup, type CheckedState } from '../src/components/ui/checkbox.js';
import { Button } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

type CheckboxStoryProps = React.ComponentProps<typeof Checkbox> & { readonly label: string };

/** A checkbox and its text in one label, the way a list's selection row names it. */
function LabelledCheckbox({ label, ...props }: CheckboxStoryProps) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <Checkbox {...props} />
      <span>{label}</span>
    </label>
  );
}

const meta = {
  title: 'Primitives/Checkbox',
  component: LabelledCheckbox,
  args: { label: 'Mark chapter as read', onCheckedChange: fn() },
  argTypes: {
    defaultChecked: { control: 'select', options: [false, true, 'indeterminate'] },
    disabled: { control: 'boolean' },
    readOnly: { control: 'boolean' },
    required: { control: 'boolean' },
  },
} satisfies Meta<typeof LabelledCheckbox>;

export default meta;
type Story = StoryObj<typeof meta>;

const checkedStates: readonly { readonly state: CheckedState; readonly label: string }[] = [
  { state: false, label: 'Unchecked: not downloaded' },
  { state: true, label: 'Checked: downloaded' },
  { state: 'indeterminate', label: 'Mixed: some chapters downloaded' },
];

/** One unchecked checkbox. */
export const Default: Story = {};

/** The three values of `CheckedState`; indeterminate is a value, not a separate prop. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-4">
      {checkedStates.map(({ state, label }) => (
        <LabelledCheckbox key={label} {...args} defaultChecked={state} label={label} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('checkbox', { name: /Unchecked/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(canvas.getByRole('checkbox', { name: /Checked:/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(canvas.getByRole('checkbox', { name: /Mixed/ })).toHaveAttribute(
      'aria-checked',
      'mixed',
    );
  },
};

/** Disabled, read-only and required, each checked and unchecked where it matters. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-4">
      <LabelledCheckbox {...args} label="Resting" />
      <LabelledCheckbox {...args} disabled label="Disabled off" />
      <LabelledCheckbox {...args} disabled defaultChecked label="Disabled on" />
      <LabelledCheckbox {...args} readOnly defaultChecked label="Read-only on" />
      <LabelledCheckbox {...args} required label="Required" />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const disabled = canvas.getByRole('checkbox', { name: 'Disabled off' });
    const readOnly = canvas.getByRole('checkbox', { name: 'Read-only on' });
    await expect(disabled).toHaveAttribute('data-disabled');
    await expect(canvas.getByRole('checkbox', { name: 'Required' })).toHaveAttribute(
      'data-required',
    );

    await userEvent.click(disabled, { pointerEventsCheck: 0 });
    await userEvent.click(readOnly);
    await expect(disabled).toHaveAttribute('aria-checked', 'false');
    await expect(readOnly).toHaveAttribute('aria-checked', 'true');
    await expect(args.onCheckedChange).not.toHaveBeenCalled();
  },
};

/** Tab reaches the box (focus-visible ring); Space toggles it; Enter never does. */
export const KeyboardToggle: Story = {
  play: async ({ args, canvasElement }) => {
    const box = within(canvasElement).getByRole('checkbox', { name: 'Mark chapter as read' });

    await userEvent.tab();
    await expect(box).toHaveFocus();
    await expect(box).toHaveClass('focus-visible:ring-2');

    await userEvent.keyboard(' ');
    await expect(box).toHaveAttribute('aria-checked', 'true');
    await expect(args.onCheckedChange).toHaveBeenCalledTimes(1);

    await userEvent.keyboard('{Enter}');
    await expect(box).toHaveAttribute('aria-checked', 'true');

    await userEvent.keyboard(' ');
    await expect(box).toHaveAttribute('aria-checked', 'false');
    await expect(args.onCheckedChange).toHaveBeenCalledTimes(2);
    await expect(box).toHaveFocus();
  },
};

const chapters = ['Chapter 1', 'Chapter 2', 'Chapter 3'] as const;

/** A select-all parent over a group: mixed while some are selected, then all, then none. */
export const SelectAll: Story = {
  render: () => (
    <CheckboxGroup
      aria-label="Chapters to download"
      defaultValue={['Chapter 1']}
      allValues={[...chapters]}
    >
      <LabelledCheckbox parent label="Select all" />
      <div className="flex flex-col gap-3 ps-8">
        {chapters.map((chapter) => (
          <LabelledCheckbox key={chapter} value={chapter} label={chapter} />
        ))}
      </div>
    </CheckboxGroup>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const parent = canvas.getByRole('checkbox', { name: 'Select all' });
    await expect(parent).toHaveAttribute('aria-checked', 'mixed');

    parent.focus();
    await userEvent.keyboard(' ');
    await expect(parent).toHaveAttribute('aria-checked', 'true');
    await expect(
      chapters.map((chapter) =>
        canvas.getByRole('checkbox', { name: chapter }).getAttribute('aria-checked'),
      ),
    ).toEqual(['true', 'true', 'true']);

    await userEvent.click(canvas.getByRole('checkbox', { name: 'Chapter 2' }));
    await expect(parent).toHaveAttribute('aria-checked', 'mixed');
  },
};

const submitted = fn<(entries: [string, FormDataEntryValue][]) => void>();

/** Name and value submit only while checked; `required` blocks an unchecked form. */
export const InAForm: Story = {
  beforeEach: () => {
    submitted.mockClear();
  },
  render: (args) => (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submitted([...new FormData(event.currentTarget)]);
      }}
    >
      <LabelledCheckbox
        {...args}
        name="terms"
        value="yes"
        required
        label="Accept the source terms"
      />
      <LabelledCheckbox
        {...args}
        name="nsfw"
        value="hide"
        defaultChecked
        label="Hide mature titles"
      />
      <div>
        <Button type="submit">Save</Button>
      </div>
    </form>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const form = canvasElement.querySelector('form');
    await expect(form?.checkValidity()).toBe(false);

    await userEvent.click(canvas.getByRole('checkbox', { name: 'Accept the source terms' }));
    await expect(form?.checkValidity()).toBe(true);
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
    await expect(submitted).toHaveBeenCalledWith([
      ['terms', 'yes'],
      ['nsfw', 'hide'],
    ]);
  },
};

/** The indicator mounts with `data-starting-style` and scales in, then scales out on uncheck. */
export const IndicatorAnimation: Story = {
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole('checkbox', { name: 'Mark chapter as read' });
    await userEvent.click(box);
    const indicator = box.querySelector('[data-slot="checkbox-indicator"]');
    await expect(indicator).not.toBeNull();
    await waitFor(() => expect(indicator).not.toHaveAttribute('data-starting-style'));

    await userEvent.click(box);
    await waitFor(() => expect(box.querySelector('[data-slot="checkbox-indicator"]')).toBeNull());
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the checkbox carries no glass, so it must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the glyph appears without a scale transition. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** A long label in a 390px column: the box keeps its size and the label wraps. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    label:
      'Mark every chapter of this series as read, including the ones that were downloaded from another source',
  },
  render: (args) => (
    <div className="max-w-sm">
      <LabelledCheckbox {...args} defaultChecked />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole('checkbox');
    const { width, height } = box.getBoundingClientRect();
    await expect(width).toBe(20);
    await expect(height).toBe(20);
  },
};
