import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { GlassSurface, Slider } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const px = (value: number) => `${value}px`;

const meta = {
  title: 'Primitives/Slider',
  component: Slider,
  args: {
    label: 'Strip gap',
    defaultValue: 8,
    min: 0,
    max: 24,
    onValueChange: fn(),
    onValueCommit: fn(),
  },
  argTypes: {
    disabled: { control: 'boolean' },
    readOnly: { control: 'boolean' },
    step: { control: 'number' },
    valueTone: { control: 'inline-radio', options: ['default', 'glass', 'stage'] },
  },
  decorators: [
    (Story) => (
      <div className="flex max-w-sm flex-col gap-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Slider>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The reader's strip gap: a visible label, a formatted readout and a 0-24px range. */
export const Default: Story = { args: { format: px } };

/**
 * The readout shapes (formatted, a value-text override, none), a longer accessible name behind a
 * short visible label, and the `glass` value tone on a glass surface.
 */
export const Variants: Story = {
  render: (args) => (
    <>
      <Slider {...args} format={px} />
      <Slider
        {...args}
        label="Contrast"
        min={1}
        max={21}
        step={0.5}
        defaultValue={4.5}
        format={(value) => `${value}:1`}
        valueText="4.5:1 · Pass"
      />
      <Slider {...args} label="Brightness" defaultValue={12} />
      <Slider
        {...args}
        format={px}
        label="Size"
        aria-label="Page size in vertical mode"
        defaultValue={16}
      />
      <GlassSurface level="regular" tone="reader">
        <div className="p-4">
          <Slider {...args} format={px} label="Page width" valueTone="glass" defaultValue={18} />
        </div>
      </GlassSurface>
      <GlassSurface level="stage" tone="reader">
        <div className="p-4">
          <Slider {...args} format={px} label="Strip gap" valueTone="stage" defaultValue={8} />
        </div>
      </GlassSurface>
    </>
  ),
};

/** Resting, disabled (unfocusable, dimmed) and read-only (focusable, unchanged by keys). */
export const States: Story = {
  render: (args) => (
    <>
      <Slider {...args} format={px} label="Resting" />
      <Slider {...args} label="Disabled" disabled />
      <Slider {...args} label="Read only" readOnly />
    </>
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const disabled = canvas.getByRole('slider', { name: 'Disabled' });
    const readOnly = canvas.getByRole('slider', { name: 'Read only' });
    await expect(disabled).toBeDisabled();

    await userEvent.tab();
    await expect(canvas.getByRole('slider', { name: 'Resting' })).toHaveFocus();
    await userEvent.tab();
    await expect(readOnly).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}{End}');
    await expect(readOnly).toHaveValue('8');
    await expect(args.onValueChange).not.toHaveBeenCalled();
  },
};

/**
 * Arrows, PageUp/PageDown, Home and End move by step, ten steps and to the bounds. Every key
 * reports a change, but a keyboard run never commits: the caller's debounce saves it once. A
 * pointer press on the track commits exactly once, with the value it landed on.
 */
export const Keyboard: Story = {
  args: { label: 'Scale', min: 10, max: 90, step: 2, defaultValue: 50 },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const slider = canvas.getByRole('slider', { name: 'Scale' });
    if (!(slider instanceof HTMLInputElement)) throw new Error('the slider thumb is not an input');

    await userEvent.tab();
    await expect(slider).toHaveFocus();
    await userEvent.keyboard(
      '{ArrowRight}{ArrowUp}{ArrowLeft}{ArrowDown}{PageUp}{PageDown}{Home}{End}{ArrowRight}',
    );
    await expect(args.onValueChange).toHaveBeenNthCalledWith(1, 52);
    await expect(args.onValueChange).toHaveBeenNthCalledWith(5, 70);
    await expect(args.onValueChange).toHaveBeenNthCalledWith(7, 10);
    await expect(args.onValueChange).toHaveBeenNthCalledWith(8, 90);
    await expect(args.onValueChange).toHaveBeenCalledTimes(8);
    await expect(slider).toHaveValue('90');
    await expect(args.onValueCommit).not.toHaveBeenCalled();

    const track = canvasElement.querySelector<HTMLElement>('.slider-track');
    if (track === null) throw new Error('no slider track');
    await userEvent.click(track);
    await waitFor(() => expect(args.onValueCommit).toHaveBeenCalledTimes(1));
    await expect(args.onValueCommit).toHaveBeenCalledWith(Number(slider.value));
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: only the glass-tone readout sits on glass. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, a key press moves the thumb straight to its end state. */
export const ReducedMotion: Story = {
  args: { format: px },
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const slider = canvas.getByRole('slider', { name: 'Strip gap' });
    await userEvent.tab();
    await userEvent.keyboard('{End}');
    await expect(slider).toHaveValue('24');
    await expect(canvas.getByText('24px')).toBeVisible();
  },
};

/** A long label and readout in a 390px column: the label row stays on one baseline with the value. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <>
      <Slider
        {...args}
        label="Distance between pages in continuous vertical mode"
        valueText="8px · compact"
      />
      <Slider {...args} format={px} label="Gap" min={0} max={1_000_000} defaultValue={999_999} />
    </>
  ),
};
