import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { Skeleton } from '../src/index.js';
import { present } from './present.js';

/** A placeholder in the shape of one library card: cover, title line, chapter line. */
function CardPlaceholder() {
  return (
    <div className="flex w-40 flex-col gap-2">
      <Skeleton className="aspect-3/4 w-full rounded-box" />
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-3 w-20" />
    </div>
  );
}

const meta = {
  title: 'Feedback/Skeleton',
  component: Skeleton,
  render: () => (
    <output aria-label="Loading library" className="flex gap-4">
      <CardPlaceholder />
      <CardPlaceholder />
    </output>
  ),
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Two library cards loading. Skeleton is a bare shape with no role: the region that holds it
 * names the loading state (here a `status` with a label).
 */
export const Default: Story = {};

/** The radius scale the app uses on skeletons: control (default), button, box and pill. */
export const Variants: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-3">
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-10 w-24 rounded-btn" />
      <Skeleton className="h-24 w-full rounded-box" />
      <Skeleton className="size-10 rounded-full" />
    </div>
  ),
};

/** The pulse animates while loading. */
export const States: Story = {
  play: async ({ canvasElement }) => {
    const shape = canvasElement.querySelector<HTMLElement>('.animate-pulse');
    await expect(shape).not.toBeNull();
    await expect(getComputedStyle(present(shape)).animationName).not.toBe('none');
  },
};

/** Skeletons under the dark token set. */
export const Dark: Story = { globals: { theme: 'dark' } };

/** The low-end glass profile: skeletons are opaque, so nothing changes. */
export const CheapGlass: Story = { globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { globals: { theme: 'dark', glass: 'solid' } };

/**
 * The pulse is CSS (`motion-reduce:animate-none`), so it follows the system `prefers-reduced-motion`
 * query only; the in-app reduced-motion preference does not stop it (a recorded follow-up). This
 * story documents the class contract the system query relies on.
 */
export const ReducedMotion: Story = {
  play: async ({ canvasElement }) => {
    const shape = canvasElement.querySelector<HTMLElement>('.animate-pulse');
    await expect(shape).toHaveClass('motion-reduce:animate-none');
  },
};

/** A row of placeholders in a 390px column wraps rather than overflowing. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <output aria-label="Loading library" className="flex max-w-sm flex-wrap gap-4">
      <CardPlaceholder />
      <CardPlaceholder />
      <CardPlaceholder />
    </output>
  ),
};
