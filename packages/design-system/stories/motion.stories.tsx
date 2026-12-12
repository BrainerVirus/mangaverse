import type { Meta, StoryObj } from '@storybook/react-vite';
import { useReducer } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { Button } from '../src/index.js';
import {
  CSS_EASING,
  DURATION,
  STAGGER,
  setInAppReducedMotionPreference,
  useGridStaggerReveal,
  useReducedMotion,
} from '../src/motion/index.js';
import { keysOf } from './keys-of.js';

const kebab = (key: string) => key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);

/** The CSS twins (the reader's own pair has none). */
const durationKeys = keysOf(DURATION).filter((key) => !key.startsWith('reader'));
const easingKeys = keysOf(CSS_EASING).filter((key) => key !== 'readerRail');

function resolved(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** `cubic-bezier(a, b, c, d)` drawn in a 1×1 box, y up, with room for the stamp's overshoot. */
function curvePath(curve: string): string {
  const [x1, y1, x2, y2] = /\(([^)]+)\)/
    .exec(curve)![1]!
    .split(',')
    .map((value) => Number(value));
  return `M0,1 C${x1},${1 - y1!} ${x2},${1 - y2!} 1,0`;
}

function TokenScale() {
  // Re-reads the resolved CSS values when either motion preference changes.
  const reduced = useReducedMotion();
  return (
    <section aria-labelledby="motion-scale" className="flex flex-col gap-3">
      <h2 id="motion-scale" className="type-heading">
        Token scale {reduced ? '(reduced: every duration resolves to 0ms)' : ''}
      </h2>
      <table className="type-meta w-full max-w-xl text-left tabular-nums">
        <thead>
          <tr>
            <th scope="col">Token</th>
            <th scope="col">DURATION (GSAP)</th>
            <th scope="col">CSS, resolved</th>
          </tr>
        </thead>
        <tbody>
          {durationKeys.map((key) => (
            <tr key={key} data-duration={key}>
              <td>duration-{kebab(key)}</td>
              <td>{DURATION[key]}ms</td>
              <td data-resolved>{resolved(`--transition-duration-${kebab(key)}`)}</td>
            </tr>
          ))}
          <tr>
            <td>stagger step × cap</td>
            <td>
              {STAGGER.step}ms × {STAGGER.cap}
            </td>
            <td data-stagger-step>
              {resolved('--motion-stagger-step')} × {resolved('--motion-stagger-cap')}
            </td>
          </tr>
        </tbody>
      </table>
      <ul className="flex flex-wrap gap-4">
        {easingKeys.map((key) => (
          <li key={key} className="flex flex-col items-center gap-1">
            <svg viewBox="-0.1 -0.6 1.2 1.8" className="size-20" aria-hidden="true">
              <path
                d="M0,1 L1,1 M0,0 L1,0"
                className="fill-none stroke-border"
                strokeWidth="0.02"
              />
              <path
                d={curvePath(CSS_EASING[key])}
                className="fill-none stroke-primary"
                strokeWidth="0.05"
              />
            </svg>
            <span className="type-meta">ease-{kebab(key)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PressFeedback() {
  return (
    <section aria-labelledby="motion-press" className="flex flex-col gap-3">
      <h2 id="motion-press" className="type-heading">
        Ink-stamp press (hold a pointer down)
      </h2>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          data-press="stamp"
          className="press-stamp edge h-10 rounded-btn bg-primary px-4 type-label text-primary-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          press-stamp
        </button>
        <button
          type="button"
          data-press="card"
          className="press-card edge flex size-24 items-end rounded-box bg-card p-2 type-meta text-card-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          press-card
        </button>
        <button
          type="button"
          data-press="soft"
          className="press-soft h-10 rounded-btn px-4 type-label text-foreground active:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          press-soft
        </button>
        <button
          type="button"
          aria-disabled="true"
          data-press="disabled"
          className="press-stamp edge h-10 rounded-btn bg-primary px-4 type-label text-primary-foreground opacity-50 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          aria-disabled stays still
        </button>
      </div>
    </section>
  );
}

const tiles = Array.from({ length: 12 }, (_, index) => index + 1);

function CappedStagger() {
  const [round, replay] = useReducer((count: number) => count + 1, 0);
  const gridRef = useGridStaggerReveal(String(round), true, '[data-tile]');
  return (
    <section aria-labelledby="motion-stagger" className="flex flex-col gap-3">
      <h2 id="motion-stagger" className="type-heading">
        Capped stagger: 30ms a step, items 9–12 land with the 8th
      </h2>
      <Button className="self-start" variant="outline" onClick={replay}>
        Replay reveal
      </Button>
      <section ref={gridRef}>
        <ol aria-label="Revealed result set" className="grid max-w-xl grid-cols-6 gap-2">
          {tiles.map((tile) => (
            <li
              key={tile}
              data-tile={tile}
              className="edge flex h-14 items-center justify-center rounded-box bg-surface type-label text-foreground shadow-sm"
            >
              {tile}
            </li>
          ))}
        </ol>
      </section>
    </section>
  );
}

function MotionFoundations() {
  return (
    <div className="flex flex-col gap-8">
      <TokenScale />
      <PressFeedback />
      <CappedStagger />
    </div>
  );
}

const meta = {
  title: 'Foundations/Motion',
  component: MotionFoundations,
} satisfies Meta<typeof MotionFoundations>;

export default meta;
type Story = StoryObj<typeof meta>;

const opacity = (element: Element) => Number(getComputedStyle(element).opacity);
const tile = (canvas: HTMLElement, n: number) => canvas.querySelector(`[data-tile="${n}"]`)!;
const pressButton = (canvas: HTMLElement, kind: string) =>
  canvas.querySelector(`[data-press="${kind}"]`)!;

/** Full motion: the token scale resolves to its values and a replayed set staggers with the cap. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expect(resolved('--transition-duration-standard')).toBe('220ms');
    await expect(resolved('--transition-duration-press')).toBe('60ms');
    await expect(resolved('--press-depth')).toBe('2px');

    const stamp = getComputedStyle(pressButton(canvasElement, 'stamp'));
    await expect(stamp.transitionDuration).toBe('0.09s');
    await expect(stamp.transitionProperty).toContain('translate');
    await expect(stamp.transitionProperty).not.toContain('box-shadow');

    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Replay reveal' }));
    // Mid-reveal, the 12th tile is on the same frame as the 8th: the cap, not a longer queue.
    await waitFor(async () => {
      const eighth = opacity(tile(canvasElement, 8));
      await expect(eighth).toBeGreaterThan(0);
      await expect(eighth).toBeLessThan(1);
      await expect(opacity(tile(canvasElement, 12))).toBe(eighth);
    });
    await waitFor(() => expect(opacity(tile(canvasElement, 12))).toBe(1));
  },
};

/**
 * The in-app reduced-motion preference (the emulated reduced mode): the root carries
 * `data-motion="reduce"`, every token resolves to 0ms, the press keeps its state change without
 * travel and a replayed set shows at once.
 */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    await expect(document.documentElement.dataset['motion']).toBe('reduce');
    await expect(resolved('--transition-duration-standard')).toBe('0ms');
    await expect(resolved('--motion-stagger-step')).toBe('0ms');
    await expect(resolved('--press-depth')).toBe('0px');
    await expect(getComputedStyle(pressButton(canvasElement, 'stamp')).transitionDuration).toBe(
      '0s',
    );

    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Replay reveal' }));
    // Full motion needs 430ms to land the 12th tile; reduced motion lands it at once.
    await waitFor(() => expect(opacity(tile(canvasElement, 12))).toBe(1), { timeout: 100 });
    await expect(tiles.map((n) => opacity(tile(canvasElement, n)))).toEqual(tiles.map(() => 1));
  },
};

/** The dark theme: the stamp's offset and the tiles' elevation repaint from the same tokens. */
export const Dark: Story = {
  globals: { theme: 'dark' },
};
