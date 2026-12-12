import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { Button, GlassPanel, glassPanelPadding } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { keysOf } from './keys-of.js';
import { present } from './present.js';

const paddings = keysOf(glassPanelPadding);

/** A token-coloured mosaic standing in for content behind the panel. */
function Backdrop({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate overflow-hidden rounded-box">
      <div aria-hidden className="absolute inset-0 -z-10 grid grid-cols-3">
        <div className="bg-primary" />
        <div className="bg-accent" />
        <div className="bg-secondary" />
      </div>
      <div className="flex flex-col gap-4 p-6">{children}</div>
    </div>
  );
}

const meta = {
  title: 'Glass/GlassPanel',
  component: GlassPanel,
  args: { level: 'regular', padding: 'md' },
  argTypes: { padding: { control: 'inline-radio', options: paddings } },
  render: (args) => (
    <Backdrop>
      <GlassPanel {...args}>
        <div className="flex flex-col gap-1">
          <p className="type-label">Sync paused</p>
          <p className="text-sm text-muted-foreground">Reconnect to keep your progress current.</p>
        </div>
      </GlassPanel>
    </Backdrop>
  ),
} satisfies Meta<typeof GlassPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A glass surface with the 24px card interior: the replacement for `.surface-panel`. */
export const Default: Story = {};

/** Every entry of `glassPanelPadding`. */
export const Variants: Story = {
  render: (args) => (
    <Backdrop>
      {paddings.map((padding) => (
        <GlassPanel key={padding} {...args} padding={padding}>
          <p className="text-sm">padding: {padding}</p>
        </GlassPanel>
      ))}
    </Backdrop>
  ),
  play: async ({ canvasElement }) => {
    const panel = within(canvasElement)
      .getByText('padding: lg')
      .closest<HTMLElement>('[data-glass-tier]');
    await expect(getComputedStyle(present(panel)).paddingTop).toBe('32px');
  },
};

/** Controls inside a panel keep a visible focus ring as Tab moves through them. */
export const KeyboardFocus: Story = {
  render: (args) => (
    <Backdrop>
      <GlassPanel {...args}>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline">Retry now</Button>
          <Button variant="ghost">Dismiss</Button>
        </div>
      </GlassPanel>
    </Backdrop>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Retry now' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Dismiss' })).toHaveFocus();
  },
};

/** Paddings under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end profile: the panel resolves to its opaque tier. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
  play: async ({ canvasElement }) => {
    const tiers = Array.from(canvasElement.querySelectorAll<HTMLElement>('[data-glass-tier]'));
    await expect(tiers.map((tier) => getComputedStyle(tier).backdropFilter)).toEqual(
      tiers.map(() => 'none'),
    );
  },
};

/** Reduced transparency in the dark theme: opaque as well. */
export const SolidDark: Story = { ...CheapGlass, globals: { theme: 'dark', glass: 'solid' } };

/** Reduced motion turns a displacement panel back to its sheen layer. */
export const ReducedMotion: Story = {
  args: { level: 'thick', refraction: 'displacement' },
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-refraction-surface]')).toBeNull();
  },
};

/** Long copy in a 390px column wraps inside the panel's padding. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <div className="max-w-sm">
      <Backdrop>
        <GlassPanel {...args}>
          <p className="text-sm break-words">
            Sync is paused because the last three attempts timed out while uploading progress.
          </p>
        </GlassPanel>
      </Backdrop>
    </div>
  ),
};
