import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { Separator } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const meta = {
  title: 'Primitives/Separator',
  component: Separator,
  args: { orientation: 'horizontal', decorative: false },
  argTypes: {
    orientation: { control: 'inline-radio', options: ['horizontal', 'vertical'] },
    decorative: { control: 'boolean' },
  },
  render: (args) => (
    <div className="flex max-w-sm flex-col gap-3">
      <p className="text-sm">Volume 1: The Lantern Road</p>
      <Separator {...args} />
      <p className="text-sm">Volume 2: Ash and Salt</p>
    </div>
  ),
} satisfies Meta<typeof Separator>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A horizontal line between two groups, announced as a separator. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const line = within(canvasElement).getByRole('separator');
    await expect(line).toHaveAttribute('aria-orientation', 'horizontal');
  },
};

/** Both orientations, each announced and decorative. */
export const Variants: Story = {
  render: () => (
    <div className="flex max-w-sm flex-col gap-6">
      <div className="flex flex-col gap-3">
        <p className="text-sm">Announced horizontal</p>
        <Separator />
        <p className="text-sm">Next group</p>
      </div>
      <div className="flex h-5 items-center gap-3">
        <span className="text-sm">Library</span>
        <Separator orientation="vertical" />
        <span className="text-sm">History</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <Separator decorative />
        </div>
        <span className="text-sm">or</span>
        <div className="flex-1">
          <Separator decorative />
        </div>
      </div>
      <div className="flex h-5 items-center gap-3">
        <span className="text-sm">Decorative</span>
        <Separator decorative orientation="vertical" />
        <span className="text-sm">vertical</span>
      </div>
    </div>
  ),
};

/** The semantic states: announced lines carry their orientation; decorative ones are skipped. */
export const States: Story = {
  ...Variants,
  play: async ({ canvasElement }) => {
    const announced = within(canvasElement).getAllByRole('separator');
    await expect(announced).toHaveLength(2);
    await expect(announced[0]).toHaveAttribute('aria-orientation', 'horizontal');
    await expect(announced[1]).toHaveAttribute('aria-orientation', 'vertical');
    const decorative = canvasElement.querySelectorAll('[role="none"]');
    await expect(decorative).toHaveLength(3);
    await expect(
      [...decorative].filter((line) => line.hasAttribute('aria-orientation')),
    ).toHaveLength(0);
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the separator carries no glass, so it must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on: the separator never animates, so it renders the same. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** Long text in a 390px column: the horizontal line spans the column, never past it. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="flex max-w-sm flex-col gap-3">
      <p className="text-sm">
        Volume 1: The Lantern Road, the long way through the marsh towns where the ferry only runs
        at dusk
      </p>
      <Separator />
      <p className="text-sm">Volume 2: Ash and Salt</p>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const line = within(canvasElement).getByRole('separator');
    const column = line.parentElement;
    await expect(column).not.toBeNull();
    await expect(line.getBoundingClientRect().width).toBeLessThanOrEqual(
      column?.getBoundingClientRect().width ?? 0,
    );
  },
};
