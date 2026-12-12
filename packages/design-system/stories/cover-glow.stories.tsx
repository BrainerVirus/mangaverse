import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { CoverGlow } from '../src/index.js';
import { tokenCoverUrl } from './token-cover.js';
import { present } from './present.js';

/** The details header the glow sits behind: a positioned box that clips it. */
function DetailHeader({ src, title }: { src?: string; title: string }) {
  return (
    <div className="relative isolate overflow-hidden rounded-box border border-border">
      <CoverGlow src={src} className="-z-10" />
      <div className="flex items-end gap-4 p-6">
        {src === undefined ? null : (
          <img src={src} alt="" className="h-40 w-30 shrink-0 rounded-box shadow-md" />
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="type-display-lg break-words">{title}</h2>
          <p className="type-body text-muted-foreground">Ongoing · 142 chapters</p>
        </div>
      </div>
    </div>
  );
}

/** The glow element's computed display, or null when nothing rendered. */
function glowDisplay(canvasElement: HTMLElement): string | null {
  const glow = canvasElement.querySelector<HTMLElement>('[data-cover-glow]');
  return glow === null ? null : getComputedStyle(glow).display;
}

const meta = {
  title: 'Glass/CoverGlow',
  component: CoverGlow,
  render: () => (
    <div className="max-w-2xl">
      <DetailHeader src={tokenCoverUrl()} title="The Lighthouse Keeper" />
    </div>
  ),
} satisfies Meta<typeof CoverGlow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A blurred enlargement of the cover behind a details header; decorative and hidden from AT. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const glow = canvasElement.querySelector<HTMLElement>('[data-cover-glow]');
    await expect(glow).toHaveAttribute('aria-hidden', 'true');
    await expect(glowDisplay(canvasElement)).not.toBe('none');
    await expect(getComputedStyle(present(glow)).pointerEvents).toBe('none');
  },
};

/** Before the cover resolves (`src` undefined) nothing renders; once it resolves the glow appears. */
export const States: Story = {
  render: () => (
    <div className="flex max-w-2xl flex-col gap-4">
      <DetailHeader title="Cover loading" />
      <DetailHeader src={tokenCoverUrl()} title="Cover resolved" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-cover-glow]')).toHaveLength(1);
    await expect(
      within(canvasElement).getByRole('heading', { name: 'Cover loading' }),
    ).toBeVisible();
  },
};

/** The glow under the dark token set. */
export const Dark: Story = {
  globals: { theme: 'dark' },
  play: async ({ canvasElement }) => {
    await expect(glowDisplay(canvasElement)).not.toBe('none');
  },
};

/** The low-end profile hides the glow entirely. */
export const CheapGlass: Story = {
  globals: { glass: 'cheap' },
  play: async ({ canvasElement }) => {
    await expect(glowDisplay(canvasElement)).toBe('none');
  },
};

/** Reduced transparency hides it too. */
export const SolidDark: Story = {
  globals: { theme: 'dark', glass: 'solid' },
  play: async ({ canvasElement }) => {
    await expect(glowDisplay(canvasElement)).toBe('none');
  },
};

/** At 390px the glow stays clipped by its header: no sideways scroll. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="max-w-sm">
      <DetailHeader src={tokenCoverUrl()} title="The Lighthouse Keeper Who Reads Every Tide" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const header = canvasElement.querySelector<HTMLElement>('[data-cover-glow]')?.parentElement;
    await expect(header?.scrollWidth).toBeLessThanOrEqual(header?.clientWidth ?? 0);
  },
};
