import type { Meta, StoryObj } from '@storybook/react-vite';
import { useId, type ComponentProps } from 'react';
import { expect, within } from 'storybook/test';
import { Meter } from '../src/components/ui/meter.js';
import { Progress } from '../src/components/ui/progress.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

/** The labelled sizes drive the controls; `xs` (name required by type) has its own stories. */
type LabelledProgressProps = Exclude<ComponentProps<typeof Progress>, { size: 'xs' }>;

const meta = {
  title: 'Primitives/Progress',
  component: Progress,
  args: { value: 40, label: 'Downloading chapter 12', showValue: true },
  argTypes: {
    value: { control: { type: 'number', min: 0, max: 100 } },
    size: { control: 'select', options: ['sm', 'md'] },
    tone: { control: 'inline-radio', options: ['primary', 'ink'] },
    showValue: { control: 'boolean' },
  },
  decorators: [
    (Story) => (
      <div className="flex max-w-md flex-col gap-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<LabelledProgressProps>;

export default meta;
type Story = StoryObj<typeof meta>;

function indicatorOf(element: HTMLElement): HTMLElement {
  const indicator = element.querySelector<HTMLElement>('[data-slot$="-indicator"]');
  if (indicator === null) throw new Error('no indicator');
  return indicator;
}

/** A task under way: named by its label, the value beside it, the fill as wide as the value. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole('progressbar', { name: 'Downloading chapter 12' });
    await expect(bar).toHaveAttribute('aria-valuenow', '40');
    await expect(bar).toHaveAttribute('data-progressing');
    const track = bar.querySelector<HTMLElement>('[data-slot="progress-track"]');
    const fill = indicatorOf(bar).getBoundingClientRect().width;
    await expect(fill / (track?.getBoundingClientRect().width ?? 1)).toBeCloseTo(0.4, 1);
  },
};

/** Both track sizes, and a Meter beside them for a reading that never finishes. */
export const Variants: Story = {
  render: (args) => (
    <>
      <Progress {...args} label="Standalone task" />
      <Progress {...args} size="sm" label="Shelf row" />
      <Progress {...args} label={undefined} showValue={false} aria-label="Bare bar" />
      <Meter
        value={120}
        max={250}
        label="Cache used"
        showValue
        format={{ style: 'unit', unit: 'megabyte' }}
      />
      <Meter value={68} size="sm" label="Storage quota" showValue />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const meter = canvas.getByRole('meter', { name: 'Cache used' });
    await expect(meter.style.getPropertyValue('--meter-value')).toBe('48%');
    // A meter has no busy or complete state.
    await expect(meter).not.toHaveAttribute('data-progressing');
    await expect(meter).not.toHaveAttribute('data-complete');
    await expect(canvas.getByRole('progressbar', { name: 'Bare bar' })).toBeInTheDocument();
  },
};

/** A card meta row: the visible chapter count names the bar beside it. */
function MetaRow() {
  const id = useId();
  return (
    <div className="flex items-center gap-2 type-meta text-muted-foreground">
      <span id={id} className="shrink-0">
        Ch. 12 of 34
      </span>
      <Progress value={12} max={34} size="xs" aria-labelledby={id} />
    </div>
  );
}

/**
 * `xs`: the 4px card meta-row bar (badge radius, muted trough, no header), in both tones. It has
 * no visible label, so `aria-label` or `aria-labelledby` is required by type.
 */
export const ExtraSmall: Story = {
  render: () => (
    <>
      <Progress value={0} size="xs" aria-label="Unread series" />
      <Progress value={35} size="xs" aria-label="Chapters read" />
      <Progress value={35} size="xs" tone="ink" aria-label="Chapters read, ink" />
      <Progress value={100} size="xs" aria-label="Finished series" />
      <MetaRow />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const read = canvas.getByRole('progressbar', { name: 'Chapters read' });
    const track = read.querySelector<HTMLElement>('[data-slot="progress-track"]');
    // 4px track, whatever the theme's density.
    await expect(track?.getBoundingClientRect().height).toBe(4);
    await expect(canvas.getByRole('progressbar', { name: 'Ch. 12 of 34' })).toHaveAttribute(
      'aria-valuenow',
      '12',
    );
    // The ink tone is a different fill from the primary one.
    const ink = canvas.getByRole('progressbar', { name: 'Chapters read, ink' });
    await expect(getComputedStyle(indicatorOf(ink)).backgroundColor).not.toBe(
      getComputedStyle(indicatorOf(read)).backgroundColor,
    );
  },
};

/** `xs` under the dark token set. */
export const ExtraSmallDark: Story = { ...ExtraSmall, globals: { theme: 'dark' } };

/** Indeterminate, under way and complete: each state is on every part. */
export const States: Story = {
  render: (args) => (
    <>
      <Progress {...args} value={null} label="Checking sources" />
      <Progress {...args} value={3} max={12} label="Copying chapters" />
      <Progress {...args} value={12} max={12} label="Backup written" />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const unknown = canvas.getByRole('progressbar', { name: 'Checking sources' });
    await expect(unknown).not.toHaveAttribute('aria-valuenow');
    await expect(unknown.style.getPropertyValue('--progress-value')).toBe('');
    const unknownParts = [...unknown.querySelectorAll('[data-slot^="progress"]')];
    await expect(unknownParts.filter((part) => !part.hasAttribute('data-indeterminate'))).toEqual(
      [],
    );
    // Indeterminate draws a full-width fill from its state attribute, not from a value.
    const track = unknown.querySelector<HTMLElement>('[data-slot="progress-track"]');
    await expect(indicatorOf(unknown).getBoundingClientRect().width).toBe(
      track?.getBoundingClientRect().width,
    );

    const copying = canvas.getByRole('progressbar', { name: 'Copying chapters' });
    await expect(copying.style.getPropertyValue('--progress-value')).toBe('25%');
    await expect(indicatorOf(copying)).toHaveAttribute('data-progressing');

    const done = canvas.getByRole('progressbar', { name: 'Backup written' });
    const doneParts = [...done.querySelectorAll('[data-slot^="progress"]')];
    await expect(doneParts).toHaveLength(4);
    await expect(doneParts.filter((part) => !part.hasAttribute('data-complete'))).toEqual([]);
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the bars carry no glass, so they must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** Reduced motion: the indeterminate fill stands still, dimmed, instead of pulsing. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const unknown = within(canvasElement).getByRole('progressbar', { name: 'Checking sources' });
    const indicator = indicatorOf(unknown);
    await expect(getComputedStyle(indicator).animationName).toBe('none');
    await expect(getComputedStyle(indicator).opacity).toBe('0.5');
  },
};

/** A long label in a 390px column wraps above the value; neither bar nor value overflows. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    label:
      'Downloading every chapter of a very long series title that keeps going past the column edge',
    value: 1234,
    max: 5000,
    format: { style: 'unit', unit: 'kilobyte' },
  },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole('progressbar');
    const column = bar.parentElement?.getBoundingClientRect().right ?? 0;
    await expect(bar.getBoundingClientRect().right).toBeLessThanOrEqual(column);
    const value = bar.querySelector<HTMLElement>('[data-slot="progress-value"]');
    await expect(value?.getBoundingClientRect().right ?? Infinity).toBeLessThanOrEqual(column);
  },
};
