import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Button } from '../src/index.js';
import { Radio, RadioCard, RadioGroup } from '../src/components/ui/radio-group.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

type Mode = 'paged' | 'scroll' | 'webtoon';

const modes: readonly { readonly value: Mode; readonly label: string; readonly hint: string }[] = [
  { value: 'paged', label: 'Paged', hint: 'One page at a time, tap the edges to turn.' },
  { value: 'scroll', label: 'Vertical scroll', hint: 'Pages stacked with a small gap.' },
  { value: 'webtoon', label: 'Webtoon', hint: 'One continuous strip with no gaps.' },
];

interface ModePickerProps {
  readonly defaultValue?: Mode | null;
  readonly disabled?: boolean;
  readonly readOnly?: boolean;
  readonly required?: boolean;
  readonly name?: string;
  readonly disabledItem?: Mode;
  readonly onValueChange?: (value: Mode | null) => void;
}

/** A radio named by the label beside it. */
function RadioRow({ value, label }: { readonly value: string; readonly label: string }) {
  const id = React.useId();
  return (
    <div className="flex items-center gap-3 text-sm">
      <Radio id={id} value={value} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** The reading-mode choice as plain radios, each named by its label. */
function ModePicker({ disabledItem, onValueChange, ...props }: ModePickerProps) {
  return (
    <RadioGroup<Mode>
      aria-label="Reading mode"
      {...props}
      {...(onValueChange !== undefined ? { onValueChange: (value) => onValueChange(value) } : {})}
    >
      {modes.map((mode) => (
        <label key={mode.value} className="flex items-center gap-3 text-sm">
          <Radio value={mode.value} disabled={mode.value === disabledItem} />
          <span>{mode.label}</span>
        </label>
      ))}
    </RadioGroup>
  );
}

const meta = {
  title: 'Primitives/RadioGroup',
  component: ModePicker,
  args: { onValueChange: fn() },
  argTypes: {
    disabled: { control: 'boolean' },
    readOnly: { control: 'boolean' },
    required: { control: 'boolean' },
  },
} satisfies Meta<typeof ModePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing chosen: the value is `null` until a radio is picked. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const radios = within(canvasElement).getAllByRole('radio');
    await expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
    ]);
  },
};

/** The two skins: plain radios, and choice cards whose whole surface is the target. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex max-w-md flex-col gap-8">
      <ModePicker {...args} defaultValue="paged" />
      <RadioGroup aria-label="Reading mode cards" defaultValue="webtoon">
        {modes.map((mode) => (
          <RadioCard key={mode.value} value={mode.value}>
            <span className="type-label">{mode.label}</span>
            <span className="text-sm text-muted-foreground">{mode.hint}</span>
          </RadioCard>
        ))}
      </RadioGroup>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('radio', { name: 'Paged' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const card = canvas.getByRole('radio', { name: /Vertical scroll.*stacked/ });
    await userEvent.click(canvas.getByText('Pages stacked with a small gap.'));
    await expect(card).toHaveAttribute('aria-checked', 'true');
    await expect(canvas.getByRole('radio', { name: /Webtoon.*continuous/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  },
};

/** Disabled item, disabled group, read-only group and required group. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-8">
      <ModePicker {...args} defaultValue="paged" disabledItem="scroll" />
      <RadioGroup aria-label="Disabled group" disabled defaultValue="a">
        <RadioRow value="a" label="Disabled checked" />
        <RadioRow value="b" label="Disabled unchecked" />
      </RadioGroup>
      <RadioGroup aria-label="Read-only group" readOnly defaultValue="c">
        <RadioRow value="c" label="Read-only checked" />
        <RadioRow value="d" label="Read-only unchecked" />
      </RadioGroup>
      <RadioGroup aria-label="Required group" required>
        <RadioRow value="e" label="Required option" />
      </RadioGroup>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('radio', { name: 'Vertical scroll' })).toHaveAttribute(
      'data-disabled',
    );
    await expect(canvas.getByRole('radiogroup', { name: 'Disabled group' })).toHaveAttribute(
      'data-disabled',
    );
    await expect(canvas.getByRole('radiogroup', { name: 'Required group' })).toHaveAttribute(
      'data-required',
    );

    const readOnlyChecked = canvas.getByRole('radio', { name: 'Read-only checked' });
    readOnlyChecked.focus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(canvas.getByRole('radio', { name: 'Read-only unchecked' })).toHaveFocus();
    await expect(readOnlyChecked).toHaveAttribute('aria-checked', 'true');
  },
};

/** One tab stop; arrow keys move and check, skipping the disabled radio, and wrap. */
export const KeyboardNavigation: Story = {
  args: { disabledItem: 'scroll' },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const paged = canvas.getByRole('radio', { name: 'Paged' });
    const webtoon = canvas.getByRole('radio', { name: 'Webtoon' });

    await userEvent.tab();
    await expect(paged).toHaveFocus();
    await expect(paged).toHaveClass('focus-visible:ring-2');

    await userEvent.keyboard('{ArrowDown}');
    await expect(webtoon).toHaveFocus();
    await expect(webtoon).toHaveAttribute('aria-checked', 'true');
    await expect(args.onValueChange).toHaveBeenLastCalledWith('webtoon');

    await userEvent.keyboard('{ArrowDown}');
    await expect(paged).toHaveFocus();
    await expect(args.onValueChange).toHaveBeenLastCalledWith('paged');

    await userEvent.tab();
    await expect(canvasElement.contains(document.activeElement)).toBe(false);
  },
};

/** Arrow keys move between choice cards too, and the focused card shows the ring. */
export const ChoiceCardKeyboard: Story = {
  render: () => (
    <RadioGroup aria-label="Reading mode cards" className="max-w-md">
      {modes.map((mode) => (
        <RadioCard key={mode.value} value={mode.value} disabled={mode.value === 'scroll'}>
          <span className="type-label">{mode.label}</span>
          <span className="text-sm text-muted-foreground">{mode.hint}</span>
        </RadioCard>
      ))}
    </RadioGroup>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    const paged = canvas.getByRole('radio', { name: /Paged/ });
    await expect(paged).toHaveFocus();
    await userEvent.keyboard(' ');
    await expect(paged).toHaveAttribute('aria-checked', 'true');
    // Checked is never colour alone: the radio stamps a check glyph.
    await expect(paged.querySelector('[data-slot="radio-indicator"] svg')).not.toBeNull();
    await userEvent.keyboard('{ArrowRight}');
    await expect(canvas.getByRole('radio', { name: /Webtoon/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  },
};

const submitted = fn<(entries: [string, FormDataEntryValue][]) => void>();

/** The value submits under the group's name; `required` blocks an empty group. */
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
      <ModePicker {...args} name="mode" required />
      <div>
        <Button type="submit">Save</Button>
      </div>
    </form>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvasElement.querySelector('form')?.checkValidity()).toBe(false);
    await userEvent.click(canvas.getByRole('radio', { name: 'Webtoon' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
    await expect(submitted).toHaveBeenCalledWith([['mode', 'webtoon']]);
  },
};

/** Both skins under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: radios carry no glass, so they must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the dot appears without a scale transition. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** Long card copy in a 390px column: the radio keeps its size and the text wraps. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <RadioGroup aria-label="Download quality" defaultValue="original" className="max-w-sm">
      <RadioCard value="original">
        <span className="type-label">
          Original quality, exactly as the source serves every page
        </span>
        <span className="text-sm text-muted-foreground">
          Largest files. Long-strip chapters can exceed a hundred megabytes each on some sources.
        </span>
      </RadioCard>
      <RadioCard value="compressed">
        <span className="type-label">Compressed</span>
        <span className="text-sm text-muted-foreground">Smaller files for offline reading.</span>
      </RadioCard>
    </RadioGroup>
  ),
  play: async ({ canvasElement }) => {
    const sizes = within(canvasElement)
      .getAllByRole('radio')
      .map((radio) => {
        const { width, height } = radio.getBoundingClientRect();
        return [width, height];
      });
    await expect(sizes).toEqual([
      [20, 20],
      [20, 20],
    ]);
  },
};
