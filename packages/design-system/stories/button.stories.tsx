import type { Meta, StoryObj } from '@storybook/react-vite';
import { BookOpen, Download, Plus } from 'lucide-react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Button, buttonSizes, buttonVariants } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { darkDestructiveContrastGap } from './a11y-known-gaps.js';
import { keysOf } from './keys-of.js';

const variants = keysOf(buttonVariants);
const sizes = keysOf(buttonSizes).filter((size) => size !== 'icon');

const meta = {
  title: 'Primitives/Button',
  component: Button,
  args: { children: 'Continue reading', onClick: fn() },
  argTypes: {
    variant: { control: 'select', options: variants },
    size: { control: 'select', options: keysOf(buttonSizes) },
    disabled: { control: 'boolean' },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The primary action on a manga details page. */
export const Default: Story = {
  args: { children: 'Continue reading' },
};

/** Every entry of `buttonVariants` at every text size, iterated from the maps. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-4">
      {variants.map((variant) => (
        <div key={variant} className="flex flex-wrap items-center gap-3">
          {sizes.map((size) => (
            <Button key={size} {...args} variant={variant} size={size}>
              {variant} · {size}
            </Button>
          ))}
          <Button
            {...args}
            variant={variant}
            size="icon"
            aria-label={`Add to library (${variant})`}
          >
            <Plus aria-hidden />
          </Button>
        </div>
      ))}
    </div>
  ),
};

/** Resting, with an icon, disabled and aria-disabled; focus-visible is proven by `KeyboardFocus`. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      <Button {...args}>Resting</Button>
      <Button {...args}>
        <Download aria-hidden />
        Download chapter
      </Button>
      <Button {...args} disabled>
        Disabled
      </Button>
      <Button {...args} aria-disabled="true" variant="secondary">
        Unavailable offline
      </Button>
    </div>
  ),
};

/** Tab reaches the button (focus-visible ring), Enter and Space activate it, disabled is skipped. */
export const KeyboardFocus: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      <Button {...args}>
        <BookOpen aria-hidden />
        Start reading
      </Button>
      <Button {...args} disabled>
        Disabled
      </Button>
      <Button {...args} variant="outline">
        Add to library
      </Button>
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const start = canvas.getByRole('button', { name: 'Start reading' });
    const add = canvas.getByRole('button', { name: 'Add to library' });

    await userEvent.tab();
    await expect(start).toHaveFocus();
    await expect(start).toHaveClass('focus-visible:ring-2');
    await userEvent.keyboard('{Enter}');
    await expect(args.onClick).toHaveBeenCalledTimes(1);

    await userEvent.tab();
    await expect(add).toHaveFocus();
    await userEvent.keyboard(' ');
    await expect(args.onClick).toHaveBeenCalledTimes(2);
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
  parameters: darkDestructiveContrastGap,
};

/** The low-end glass profile: buttons carry no glass, so they must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
  parameters: darkDestructiveContrastGap,
};

/** With reduced motion on, the colour transition is the only motion and the end state is static. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** A long label in a 390px column: the button keeps one line and the row wraps. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <div className="flex max-w-sm flex-wrap gap-3">
      <Button {...args}>Resume chapter 1,204</Button>
      <Button {...args} variant="outline">
        Mark previous as read
      </Button>
      <Button {...args} variant="ghost">
        Migrate source
      </Button>
    </div>
  ),
};
