import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Chip, ChipGroup, type ChipTriState } from '../src/components/chip-group.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const CATEGORIES = [
  { value: 'reading', label: 'Reading', count: 12 },
  { value: 'plan', label: 'Plan to read', count: 40 },
  { value: 'hold', label: 'On hold', count: 3 },
  { value: 'done', label: 'Completed', count: 166 },
  { value: 'dropped', label: 'Dropped', count: 7 },
];

const TAGS = ['Action', 'Romance', 'Horror', 'Comedy', 'Slice of life', 'Isekai', 'Mystery'];

function Categories({
  layout = 'wrap',
  initial = null,
  onChange,
}: {
  layout?: 'wrap' | 'scroll';
  initial?: string | null;
  onChange?: (value: string | null) => void;
}) {
  const [value, setValue] = React.useReducer(
    (_: string | null, next: string | null) => next,
    initial,
  );
  return (
    <ChipGroup
      label="Categories"
      selection="single"
      layout={layout}
      all={{ label: 'All', count: 228 }}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    >
      {CATEGORIES.map((category) => (
        <Chip key={category.value} value={category.value} count={category.count}>
          {category.label}
        </Chip>
      ))}
    </ChipGroup>
  );
}

function Providers({ initial = [] }: { initial?: string[] }) {
  const [value, setValue] = React.useReducer((_: string[], next: string[]) => next, initial);
  return (
    <ChipGroup
      label="Providers"
      selection="multiple"
      all={{ label: 'All providers' }}
      value={value}
      onValueChange={setValue}
    >
      <Chip value="mangadex">MangaDex</Chip>
      <Chip value="comick">Comick</Chip>
      <Chip value="bato">Bato</Chip>
      <Chip value="mangapill">Mangapill</Chip>
    </ChipGroup>
  );
}

function Tags({
  initial = {},
  layout = 'wrap',
}: {
  initial?: Record<string, ChipTriState>;
  layout?: 'wrap' | 'scroll';
}) {
  const [value, setValue] = React.useReducer(
    (_: Record<string, ChipTriState>, next: Record<string, ChipTriState>) => next,
    initial,
  );
  return (
    <ChipGroup
      label="Tags"
      selection="tri-state"
      layout={layout}
      value={value}
      onValueChange={setValue}
    >
      {TAGS.map((tag) => (
        <Chip key={tag} value={tag}>
          {tag}
        </Chip>
      ))}
    </ChipGroup>
  );
}

const meta = {
  title: 'Patterns/ChipGroup',
  component: ChipGroup,
  render: () => <Categories onChange={fn()} />,
  args: {
    label: 'Categories',
    selection: 'single',
    value: null,
    onValueChange: fn(),
    children: null,
  },
} satisfies Meta<typeof ChipGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

const chip = (canvasElement: HTMLElement, name: RegExp) =>
  within(canvasElement).getByRole('radio', { name });

/** Library categories: single choice, a pinned "All", counts in tabular figures. */
export const Single: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <button type="button" className="self-start type-label">
        Before
      </button>
      <Categories />
    </div>
  ),
  play: async ({ canvasElement }) => {
    // One tab stop on the chosen chip; arrows rove and choose.
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Before' }));
    await userEvent.tab();
    await expect(chip(canvasElement, /^All/)).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    const plan = chip(canvasElement, /^Plan to read/);
    await expect(plan).toHaveFocus();
    await expect(plan).toHaveAttribute('aria-checked', 'true');
    await userEvent.keyboard('{ArrowLeft}');
    await expect(chip(canvasElement, /^Reading/)).toHaveAttribute('aria-checked', 'true');
    await userEvent.tab();
    await expect(within(canvasElement).getByRole('radiogroup')).not.toContainElement(
      document.activeElement as HTMLElement | null,
    );
  },
};

/** Search providers: several at once; arrows move focus only, Space presses. */
export const Multiple: Story = {
  render: () => <Providers />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const all = canvas.getByRole('button', { name: 'All providers' });
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await userEvent.tab();
    await expect(all).toHaveFocus();
    await userEvent.keyboard('{ArrowRight} {ArrowRight} ');
    await expect(canvas.getByRole('button', { name: 'MangaDex' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(canvas.getByRole('button', { name: 'Comick' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(all).toHaveAttribute('aria-pressed', 'false');
    await userEvent.tab();
    await expect(canvas.getByRole('group')).not.toContainElement(
      document.activeElement as HTMLElement | null,
    );
  },
};

/** Tag include/exclude: a press cycles off → + include → − exclude → off. */
export const TriState: Story = {
  render: () => <Tags />,
  play: async ({ canvasElement }) => {
    const romance = () => within(canvasElement).getByRole('button', { name: /^Romance/ });
    await userEvent.click(romance());
    await expect(romance()).toHaveAccessibleName('Romance, included');
    await userEvent.click(romance());
    await expect(romance()).toHaveAccessibleName('Romance, excluded');
    await userEvent.click(romance());
    await expect(romance()).toHaveAccessibleName('Romance');
  },
};

/** Every chip state side by side: resting, chosen (check), included (+) and excluded (−). */
export const SelectedStates: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      <Categories initial="done" />
      <Providers initial={['comick', 'bato']} />
      <Tags initial={{ Romance: 'include', Horror: 'exclude', Mystery: 'include' }} />
    </div>
  ),
};

/** One line in a narrow column: "All" stays pinned, the rest scroll under the shared fades. */
export const Scroll: Story = {
  render: () => (
    <div className="max-w-xs">
      <Categories layout="scroll" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const scroller = canvasElement.querySelector<HTMLElement>('[data-slot="chip-group-scroll"]');
    if (scroller === null) throw new Error('no chip scroller');
    await waitFor(() => expect(scroller).toHaveAttribute('data-at-x-start'));
    await expect(scroller).not.toHaveAttribute('data-at-x-end');
    await expect(getComputedStyle(scroller).maskImage).toContain('linear-gradient');
    await expect(scroller).not.toContainElement(chip(canvasElement, /^All/));
    // Roving to the last chip brings it into view, and the fades follow.
    await userEvent.tab();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(chip(canvasElement, /^Dropped/)).toHaveFocus();
    await waitFor(() => expect(scroller).toHaveAttribute('data-at-x-end'));
    await expect(scroller).not.toHaveAttribute('data-at-x-start');
  },
};

/** A 390px phone: chips reach the 44px coarse-pointer floor in the app; here they wrap. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => <Tags />,
};

/** Reduced motion: the chosen chip's check shows at once, without the stamp pop. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  render: () => <Categories />,
  play: async ({ canvasElement }) => {
    const done = chip(canvasElement, /^Completed/);
    await userEvent.click(done);
    const check = done.querySelector('svg');
    if (check === null) throw new Error('no check on the chosen chip');
    await expect(getComputedStyle(check).animationName).toBe('none');
  },
};

export const Dark: Story = {
  ...SelectedStates,
  globals: { theme: 'dark' },
};
