import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Input, Label } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

type InputStoryProps = React.ComponentProps<typeof Input> & { readonly label: string };

/** A labelled field, the way settings and the search toolbar name theirs. */
function LabelledInput({ label, id, ...props }: InputStoryProps) {
  const fallbackId = React.useId();
  const fieldId = id ?? fallbackId;
  return (
    <div className="flex max-w-md flex-col gap-2">
      <Label htmlFor={fieldId}>{label}</Label>
      <Input {...props} id={fieldId} />
    </div>
  );
}

const shapes = ['default', 'pill'] as const satisfies readonly NonNullable<
  React.ComponentProps<typeof Input>['shape']
>[];

const meta = {
  title: 'Primitives/Input',
  component: LabelledInput,
  args: { label: 'Display name', placeholder: 'Reader', onKeyDown: fn() },
  argTypes: {
    shape: { control: 'inline-radio', options: shapes },
    disabled: { control: 'boolean' },
    readOnly: { control: 'boolean' },
    required: { control: 'boolean' },
  },
} satisfies Meta<typeof LabelledInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An empty form field with a placeholder. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Display name' });
    await userEvent.type(field, 'Mika');
    await expect(field).toHaveValue('Mika');
  },
};

/** Each `shape`: the control radius for forms, the pill for search and toolbar fields. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      {shapes.map((shape) => (
        <LabelledInput key={shape} {...args} shape={shape} label={`Shape: ${shape}`} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('textbox', { name: 'Shape: default' })).toHaveClass(
      'rounded-control',
    );
    await expect(canvas.getByRole('textbox', { name: 'Shape: pill' })).toHaveClass('rounded-badge');
  },
};

/** Filled, disabled, read-only and required; focus-visible is proven by `KeyboardFocus`. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      <LabelledInput {...args} label="Filled" defaultValue="Mika" />
      <LabelledInput {...args} label="Disabled" disabled defaultValue="Synced from device" />
      <LabelledInput {...args} label="Read-only" readOnly defaultValue="mangaverse-local" />
      <LabelledInput {...args} label="Required" required />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('textbox', { name: 'Filled' })).toHaveValue('Mika');
    await expect(canvas.getByRole('textbox', { name: 'Disabled' })).toBeDisabled();
    await expect(canvas.getByRole('textbox', { name: 'Read-only' })).toHaveAttribute('readonly');
    await expect(canvas.getByRole('textbox', { name: 'Required' })).toBeRequired();
  },
};

/**
 * DESIGN.md §7.4 (O1a): 40px on a fine pointer, at least 44px on a coarse one. Emulate touch
 * (DevTools device mode) to see the coarse height; the play asserts whichever pointer it runs on.
 */
export const CoarsePointer: Story = {
  render: (args) => (
    <div className="flex max-w-sm flex-col gap-4">
      <LabelledInput {...args} label="Email" type="email" placeholder="you@example.com" />
      <LabelledInput {...args} label="Search" shape="pill" placeholder="Search titles" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    for (const field of within(canvasElement).getAllByRole('textbox')) {
      const height = field.getBoundingClientRect().height;
      if (coarse) await expect(height).toBeGreaterThanOrEqual(44);
      else await expect(height).toBe(40);
    }
  },
};

/** Tab reaches the field and shows the focus ring; keys reach the consumer's handler. */
export const KeyboardFocus: Story = {
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Display name' });
    await userEvent.tab();
    await expect(field).toHaveFocus();
    await expect(field).toHaveClass('focus-visible:ring-2');
    await userEvent.keyboard('a');
    await expect(args.onKeyDown).toHaveBeenCalled();
  },
};

const committed = fn<(value: string) => void>();

/** A draft field that commits and blurs on Enter, like the library's rename row. */
function CommitOnEnter() {
  return (
    <LabelledInput
      label="Rename collection"
      defaultValue="にほん"
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        committed(event.currentTarget.value);
        event.currentTarget.blur();
      }}
    />
  );
}

/** Enter during IME composition neither commits nor blurs; Enter after it does both. */
export const ImeComposition: Story = {
  beforeEach: () => {
    committed.mockClear();
  },
  render: () => <CommitOnEnter />,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Rename collection' });
    field.focus();
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    field.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 229,
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect(committed).not.toHaveBeenCalled();
    await expect(field).toHaveFocus();
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }));

    await userEvent.keyboard('{Enter}');
    await expect(committed).toHaveBeenCalledWith('にほん');
    await expect(field).not.toHaveFocus();
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the field carries no glass, so it must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** Reduced motion changes nothing: the field has no motion of its own. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** A long label and value in a 390px column: the field keeps to its column and scrolls its text. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    label: 'The address of the extension registry you want this device to trust from now on',
    defaultValue: `https://registry.example.org/${'very-long-path-segment-'.repeat(8)}index.json`,
  },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox');
    const column = field.parentElement;
    await expect(field.getBoundingClientRect().width).toBeLessThanOrEqual(
      column?.getBoundingClientRect().width ?? 0,
    );
  },
};
