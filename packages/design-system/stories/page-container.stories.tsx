import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { expect } from 'storybook/test';
import { LoadingState, PageContainer, PageHeader, Skeleton } from '../src/index.js';
import { keysOf } from './keys-of.js';
import { present } from './present.js';

type Variant = NonNullable<ComponentProps<typeof PageContainer>['variant']>;
const VARIANTS: Record<Variant, true> = {
  wide: true,
  poster: true,
  read: true,
  bleed: true,
};
const variants = keysOf(VARIANTS);

const meta = {
  title: 'Layout/PageContainer',
  component: PageContainer,
  args: { variant: 'wide', children: null },
  argTypes: { variant: { control: 'inline-radio', options: variants } },
  parameters: { layout: 'fullscreen' },
  render: (args) => (
    <PageContainer {...args}>
      <div className="flex flex-col gap-6">
        <PageHeader title="Library" count={214} countLabel="series" />
        <output aria-label="Loading library" className="block">
          <LoadingState type="grid" />
        </output>
      </div>
    </PageContainer>
  ),
} satisfies Meta<typeof PageContainer>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The wide frame around a library grid: grids and lists use it. */
export const Default: Story = {};

/**
 * Every variant; `bleed` has no gutters of its own. Each frame is left-aligned, so the titles share one left edge whatever the width.
 * The dashed outline is the story's, to show the frame's extent.
 */
export const Variants: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      {variants.map((variant) => (
        <div key={variant} className="border border-dashed border-border">
          <PageContainer variant={variant}>
            <section aria-label={`variant: ${variant}`} className="flex flex-col gap-3">
              <p className="type-heading">variant: {variant}</p>
              <Skeleton className="h-24 w-full rounded-box" />
            </section>
          </PageContainer>
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const frames = Array.from(canvasElement.querySelectorAll<HTMLElement>('[data-page-container]'));
    await expect(frames.map((frame) => frame.dataset['pageContainer'])).toEqual(variants);
    const lefts = new Set(frames.map((frame) => frame.getBoundingClientRect().left));
    await expect(lefts.size).toBe(1);
  },
};

/** The frames under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: no glass involved, nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/** At 390px the frame keeps its 24px gutter and the content never scrolls sideways. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    const frame = canvasElement.querySelector<HTMLElement>('[data-page-container]');
    // Phone class (<600px viewport): px-4 page padding per DESIGN §4 (W2.2).
    await expect(getComputedStyle(present(frame)).paddingLeft).toBe('16px');
    await expect(frame?.scrollWidth).toBeLessThanOrEqual(frame?.clientWidth ?? 0);
  },
};
