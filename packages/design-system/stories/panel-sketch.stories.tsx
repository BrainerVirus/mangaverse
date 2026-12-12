import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, waitFor } from 'storybook/test';
import { PanelSketch } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

/**
 * A page box on a stand-in stage. The sketch's ink is `--stage-ink`, which the reader stage sets
 * per stage colour; the light token set has a light stage, so the box marks itself
 * `data-stage-tone="light"` there, as the stage does. The reader stage itself is not used.
 */
function StageBox({
  light,
  sizeClass,
  children,
}: {
  light: boolean;
  sizeClass: string;
  children: ReactNode;
}) {
  return (
    <div
      data-stage-tone={light ? 'light' : undefined}
      className={`relative shrink-0 overflow-hidden rounded-box bg-reader-background ${sizeClass}`}
    >
      {children}
    </div>
  );
}

const PAGES = [
  { kind: 'portrait', width: 192, height: 256, sizeClass: 'h-64 w-48' },
  { kind: 'wide', width: 320, height: 192, sizeClass: 'h-48 w-80' },
  { kind: 'strip', width: 160, height: 480, sizeClass: 'h-120 w-40' },
] as const;

const SEEDS = [
  { id: 'first', seed: 'chapter-12:page-4' },
  { id: 'again', seed: 'chapter-12:page-4' },
  { id: 'next', seed: 'chapter-12:page-5' },
] as const;

function sketch(canvasElement: HTMLElement): HTMLElement {
  const root = canvasElement.querySelector<HTMLElement>('[data-panel-sketch]');
  if (root === null) throw new Error('no sketch');
  return root;
}

const meta = {
  title: 'Feedback/PanelSketch',
  component: PanelSketch,
  args: { seed: 'chapter-12:page-4', width: 192, height: 256, animate: true, revealed: false },
  render: (args, { globals }) => (
    <StageBox light={globals['theme'] !== 'dark'} sizeClass="h-64 w-48">
      <PanelSketch {...args} />
    </StageBox>
  ),
} satisfies Meta<typeof PanelSketch>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A page that has not arrived: panel borders drawn on a loop. Decorative and hidden from AT. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const root = sketch(canvasElement);
    await expect(root).toHaveAttribute('aria-hidden', 'true');
    await expect(root).toHaveAttribute('data-sketch-animate');
    await expect(root.querySelectorAll('[data-sketch-stroke]').length).toBeGreaterThan(2);
  },
};

/** The three layouts the box shape picks: portrait, wide and strip. */
export const Variants: Story = {
  render: (args, { globals }) => (
    <div className="flex flex-wrap items-start gap-4">
      {PAGES.map((page) => (
        <StageBox key={page.kind} light={globals['theme'] !== 'dark'} sizeClass={page.sizeClass}>
          <PanelSketch {...args} width={page.width} height={page.height} />
        </StageBox>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const kinds = Array.from(
      canvasElement.querySelectorAll<HTMLElement>('[data-panel-sketch]'),
    ).map((root) => root.dataset['sketchKind']);
    await expect(kinds).toEqual(PAGES.map((page) => page.kind));
  },
};

/** Still (off screen: the finished drawing held), and revealed (the page arrived; it dissolves). */
export const States: Story = {
  render: (args, { globals }) => (
    <div className="flex flex-wrap gap-4">
      <StageBox light={globals['theme'] !== 'dark'} sizeClass="h-64 w-48">
        <PanelSketch {...args} animate={false} />
      </StageBox>
      <StageBox light={globals['theme'] !== 'dark'} sizeClass="h-64 w-48">
        <PanelSketch {...args} revealed />
      </StageBox>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const [still, revealed] = Array.from(
      canvasElement.querySelectorAll<HTMLElement>('[data-panel-sketch]'),
    );
    await expect(still).not.toHaveAttribute('data-sketch-animate');
    await expect(revealed).toHaveAttribute('data-sketch-revealed');
  },
};

/** The same seed always sketches the same page; another seed sketches a different one. */
export const Deterministic: Story = {
  render: (args, { globals }) => (
    <div className="flex flex-wrap gap-4">
      {SEEDS.map(({ id, seed }) => (
        <StageBox key={id} light={globals['theme'] !== 'dark'} sizeClass="h-64 w-48">
          <PanelSketch {...args} seed={seed} animate={false} />
        </StageBox>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const paths = Array.from(canvasElement.querySelectorAll('[data-panel-sketch]')).map((root) =>
      Array.from(root.querySelectorAll('[data-sketch-stroke]'))
        .map((path) => path.getAttribute('d'))
        .join('|'),
    );
    await expect(paths[0]).toBe(paths[1]);
    await expect(paths[0]).not.toBe(paths[2]);
  },
};

/** The dark token set: a dark stage with light ink. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: the sketch is ink on the stage, so nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/** With reduced motion the finished drawing shows at once and does not loop. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const root = sketch(canvasElement);
    await expect(root).not.toHaveAttribute('data-sketch-animate');
    await waitFor(() =>
      expect(root.querySelectorAll('[data-sketch-stroke]').length).toBeGreaterThan(2),
    );
  },
};

/** In a 390px column the boxes wrap; each sketch fills its own box exactly. */
export const Overflow: Story = {
  ...Variants,
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    const roots = Array.from(canvasElement.querySelectorAll<HTMLElement>('[data-panel-sketch]'));
    const size = (rect: DOMRect | undefined) => `${rect?.width}x${rect?.height}`;
    await expect(roots.map((root) => size(root.getBoundingClientRect()))).toEqual(
      roots.map((root) => size(root.parentElement?.getBoundingClientRect())),
    );
  },
};
