import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect } from 'storybook/test';
import { RefractionLayer } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { present } from './present.js';

/**
 * Internals: `GlassSurface` renders this layer itself. It is exported for surfaces that compose
 * their own glass; feature code should reach for `GlassSurface` or `GlassPanel` instead.
 */
function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="relative isolate h-24 overflow-hidden rounded-glass bg-primary">
        {children}
      </div>
      <p className="text-sm">{label}</p>
    </div>
  );
}

function refractions(canvasElement: HTMLElement): string[] {
  return Array.from(canvasElement.querySelectorAll<HTMLElement>('[data-refraction]')).map(
    (layer) => layer.dataset['refraction'] ?? '',
  );
}

const meta = {
  title: 'Glass/Internals/RefractionLayer',
  component: RefractionLayer,
  args: { variant: 'sheen', edge: true },
  argTypes: { variant: { control: 'inline-radio', options: ['sheen', 'displacement'] } },
  render: (args) => (
    <div className="max-w-xs">
      <Tile label="Sheen with edge">
        <RefractionLayer {...args} />
      </Tile>
    </div>
  ),
} satisfies Meta<typeof RefractionLayer>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The light layer alone: sheen, specular edge, inner shadow and hairline; always aria-hidden. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const layer = canvasElement.querySelector<HTMLElement>('[data-refraction]');
    await expect(layer).toHaveAttribute('aria-hidden', 'true');
    await expect(layer).toHaveClass('glass-refraction-edge');
  },
};

/**
 * Sheen, no edge, and displacement. A standalone displacement layer has no owning surface (no
 * `filterId`), so it falls back to sheen.
 */
export const Variants: Story = {
  render: () => (
    <div className="grid max-w-2xl gap-4 sm:grid-cols-3">
      <Tile label="Sheen">
        <RefractionLayer />
      </Tile>
      <Tile label="No edge">
        <RefractionLayer edge={false} />
      </Tile>
      <Tile label="Displacement, standalone">
        <RefractionLayer variant="displacement" />
      </Tile>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(refractions(canvasElement)).toEqual(['sheen', 'sheen', 'sheen']);
  },
};

/** With a `filterId` (as `GlassSurface` passes) displacement renders its SVG filter. */
export const States: Story = {
  render: () => (
    <div className="max-w-xs">
      <Tile label="Displacement with a filter id">
        <RefractionLayer variant="displacement" filterId="refraction-story-filter" />
      </Tile>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(refractions(canvasElement)).toEqual(['displacement']);
    await expect(canvasElement.querySelector('#refraction-story-filter')).not.toBeNull();
  },
};

/** The layer under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end profile strips the decoration and falls back from displacement. */
export const CheapGlass: Story = {
  ...States,
  globals: { glass: 'cheap' },
  play: async ({ canvasElement }) => {
    await expect(refractions(canvasElement)).toEqual(['sheen']);
    const layer = canvasElement.querySelector<HTMLElement>('[data-refraction]');
    await expect(getComputedStyle(present(layer)).backgroundImage).toBe('none');
  },
};

/** Reduced transparency in the dark theme: the same fallback. */
export const SolidDark: Story = { ...CheapGlass, globals: { theme: 'dark', glass: 'solid' } };

/** Reduced motion falls back from displacement to sheen even with a filter id. */
export const ReducedMotion: Story = {
  ...States,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    await expect(refractions(canvasElement)).toEqual(['sheen']);
  },
};

/** At 390px the layer fills its tile and never overflows it. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    const layer = canvasElement.querySelector<HTMLElement>('[data-refraction]');
    const tile = layer?.parentElement;
    await expect(layer?.getBoundingClientRect().width).toBeLessThanOrEqual(
      tile?.getBoundingClientRect().width ?? 0,
    );
  },
};
