import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { expect, within } from 'storybook/test';
import { StateFrame } from '../src/index.js';
import { keysOf } from './keys-of.js';
import { present } from './present.js';

type Padding = NonNullable<ComponentProps<typeof StateFrame>['padding']>;
type Align = NonNullable<ComponentProps<typeof StateFrame>['align']>;
const PADDINGS: Record<Padding, true> = { none: true, compact: true, page: true };
const ALIGNS: Record<Align, true> = { center: true, stretch: true };
const paddings = keysOf(PADDINGS);
const aligns = keysOf(ALIGNS);

const meta = {
  title: 'Feedback/StateFrame',
  component: StateFrame,
  args: { padding: 'compact', align: 'center' },
  argTypes: {
    padding: { control: 'inline-radio', options: paddings },
    align: { control: 'inline-radio', options: aligns },
  },
  render: (args) => (
    <div className="max-w-xl border border-dashed border-border">
      <StateFrame {...args}>
        <p className="type-heading">Nothing downloaded yet</p>
        <p className="text-sm text-muted-foreground">Chapters you download appear here.</p>
      </StateFrame>
    </div>
  ),
} satisfies Meta<typeof StateFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The frame the loading, empty and error states share. It draws nothing itself; the dashed outline
 * here is the story's, to show the padding.
 */
export const Default: Story = {};

/** Every padding at each alignment. */
export const Variants: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-4">
      {aligns.flatMap((align) =>
        paddings.map((padding) => (
          <div key={`${align}-${padding}`} className="border border-dashed border-border">
            <StateFrame padding={padding} align={align}>
              <p className="text-sm">
                padding: {padding} · align: {align}
              </p>
            </StateFrame>
          </div>
        )),
      )}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const frames = canvasElement.querySelectorAll('[data-state-frame]');
    await expect(frames).toHaveLength(paddings.length * aligns.length);
    const none = within(canvasElement).getByText('padding: none · align: center').parentElement;
    await expect(getComputedStyle(present(none)).paddingTop).toBe('0px');
  },
};

/** The frame under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: the frame has no fill, so nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/** Long copy in a 390px column wraps inside the frame's padding. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: { padding: 'page' },
  render: (args) => (
    <div className="max-w-sm border border-dashed border-border">
      <StateFrame {...args}>
        <p className="type-heading break-words">
          Nothing downloaded from any of your installed sources yet
        </p>
        <p className="text-sm break-all text-muted-foreground">
          https://registry.example.invalid/providers/an/extraordinarily/long/path
        </p>
      </StateFrame>
    </div>
  ),
};
