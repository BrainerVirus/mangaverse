import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { AmbientBackdrop, Card, CardDescription, CardHeader, CardTitle } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { present } from './present.js';

/**
 * The wash is `position: fixed` at `z-index: -1` behind the whole shell. The story frame is a
 * transformed, isolated box so the wash is contained in it and paints above the frame's own fill.
 */
function ShellFrame() {
  return (
    <div className="relative isolate h-96 max-w-3xl transform-gpu overflow-hidden rounded-box border border-border">
      <AmbientBackdrop />
      <div className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <Card>
            <CardHeader>
              <CardTitle level={2}>Continue reading</CardTitle>
              <CardDescription>Chapter 142 · page 7 of 31</CardDescription>
            </CardHeader>
          </Card>
        </div>
      </div>
    </div>
  );
}

/** The wash is shown only for the default palette, which marks the root `data-wash="on"`. */
function washOn(): () => void {
  document.documentElement.dataset['wash'] = 'on';
  return () => {
    delete document.documentElement.dataset['wash'];
  };
}

function washDisplay(canvasElement: HTMLElement): string {
  const wash = canvasElement.querySelector<HTMLElement>('[data-ambient-backdrop]');
  return wash === null ? 'missing' : getComputedStyle(wash).display;
}

const meta = {
  title: 'Glass/AmbientBackdrop',
  component: AmbientBackdrop,
  beforeEach: washOn,
  render: () => <ShellFrame />,
} satisfies Meta<typeof AmbientBackdrop>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The shell's colour wash behind content: decorative, hidden from AT, fades in once. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const wash = canvasElement.querySelector<HTMLElement>('[data-ambient-backdrop]');
    await expect(wash).toHaveAttribute('aria-hidden', 'true');
    await expect(washDisplay(canvasElement)).not.toBe('none');
    await waitFor(() => expect(getComputedStyle(present(wash)).opacity).toBe('1'));
  },
};

/** A theme without a wash of its own (no `data-wash="on"`) keeps its plain canvas. */
export const States: Story = {
  beforeEach: () => {
    delete document.documentElement.dataset['wash'];
  },
  play: async ({ canvasElement }) => {
    await expect(washDisplay(canvasElement)).toBe('none');
  },
};

/** The wash under the dark token set. */
export const Dark: Story = {
  globals: { theme: 'dark' },
  play: async ({ canvasElement }) => {
    await expect(washDisplay(canvasElement)).not.toBe('none');
  },
};

/** The low-end profile turns the wash off. */
export const CheapGlass: Story = {
  globals: { glass: 'cheap' },
  play: async ({ canvasElement }) => {
    await expect(washDisplay(canvasElement)).toBe('none');
  },
};

/** Reduced transparency turns it off too. */
export const SolidDark: Story = {
  globals: { theme: 'dark', glass: 'solid' },
  play: async ({ canvasElement }) => {
    await expect(washDisplay(canvasElement)).toBe('none');
  },
};

/**
 * With the in-app reduced-motion preference the entrance fade is skipped. The wash itself is
 * hidden only by the system `prefers-reduced-motion` query (DESIGN.md §2.3), which this
 * preference does not set, so it stays painted here.
 */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    const restoreWash = washOn();
    return () => {
      setInAppReducedMotionPreference(false);
      restoreWash();
    };
  },
  play: async ({ canvasElement }) => {
    const wash = canvasElement.querySelector<HTMLElement>('[data-ambient-backdrop]');
    await expect(getComputedStyle(present(wash)).opacity).toBe('1');
  },
};

/** At 390px the wash still fills its frame and never adds a scrollbar. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    const frame =
      canvasElement.querySelector<HTMLElement>('[data-ambient-backdrop]')?.parentElement;
    await expect(frame?.scrollWidth).toBeLessThanOrEqual(frame?.clientWidth ?? 0);
  },
};
