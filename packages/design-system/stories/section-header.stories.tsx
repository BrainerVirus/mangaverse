import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { ChevronRight } from '../src/icons/index.js';
import { SectionHeader, SectionHeaderSkeleton } from '../src/components/section-header.js';
import { Button } from '../src/components/ui/button.js';

const seeAll = (
  <Button variant="ghost" size="sm">
    See all
    <ChevronRight aria-hidden />
  </Button>
);

const meta = {
  title: 'Patterns/SectionHeader',
  component: SectionHeader,
  args: { title: 'Trending', count: '24 titles', action: seeAll },
} satisfies Meta<typeof SectionHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The one section heading row: heading, count and a ghost "See all". */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const heading = within(canvasElement).getByRole('heading', { level: 2, name: 'Trending' });
    await expect(heading).toHaveClass('type-heading');
  },
};

/** Without a count or an action; an h3 inside a larger section; a long title truncates. */
export const Variants: Story = {
  render: () => (
    <div className="flex max-w-sm flex-col gap-4">
      <SectionHeader title="Related titles" />
      <SectionHeader title="Chapters" level={3} count={142} />
      <SectionHeader
        title="Recently updated in every source you follow"
        count="99+"
        action={seeAll}
      />
    </div>
  ),
};

/** Loading: the skeleton holds the loaded row's height, so nothing jumps when it arrives. */
export const SkeletonPairing: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <SectionHeaderSkeleton action />
      <SectionHeader title="Trending" count="24 titles" action={seeAll} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const skeleton = canvasElement.querySelector<HTMLElement>(
      '[data-slot="section-header-skeleton"]',
    );
    const header = canvasElement.querySelector<HTMLElement>('[data-slot="section-header"]');
    await expect(skeleton?.offsetHeight).toBe(header?.offsetHeight);
  },
};

/** The header has no motion of its own; its skeleton's pulse stops under reduced motion. */
export const ReducedMotion: Story = {
  ...SkeletonPairing,
  play: async ({ canvasElement }) => {
    const bar = canvasElement.querySelector('[data-slot="section-header-skeleton"] > *');
    await expect(bar).toHaveClass('motion-reduce:animate-none');
  },
};

export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};
