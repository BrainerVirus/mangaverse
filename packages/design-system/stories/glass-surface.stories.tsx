import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { Button, GlassSurface } from '../src/index.js';
import type { GlassElevation, GlassLevel, GlassTone } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { keysOf } from './keys-of.js';

// `cva` keeps its variant maps private, so the stories iterate exhaustive records instead: adding a
// tier, step or tone to the union fails the typecheck here until the story shows it.
const LEVELS: Record<GlassLevel, true> = { thin: true, regular: true, thick: true, stage: true };
const ELEVATIONS: Record<GlassElevation, true> = { 0: true, 1: true, 2: true, 3: true, 4: true };
const TONES: Record<GlassTone, true> = { default: true, raised: true, reader: true };
const levels = keysOf(LEVELS);
const elevations = keysOf(ELEVATIONS);
const tones = keysOf(TONES);

/** A token-coloured mosaic standing in for cover art, so the tiers have something to blur. */
function Backdrop({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate overflow-hidden rounded-box">
      <div aria-hidden className="absolute inset-0 -z-10 grid grid-cols-4">
        <div className="bg-primary" />
        <div className="bg-accent" />
        <div className="bg-secondary" />
        <div className="bg-destructive" />
      </div>
      <div className="flex flex-col gap-4 p-6">{children}</div>
    </div>
  );
}

/** The computed backdrop filter of each rendered tier, in render order; never empty. */
async function tierFilters(canvasElement: HTMLElement): Promise<string[]> {
  const tiers = Array.from(canvasElement.querySelectorAll<HTMLElement>('[data-glass-tier]'));
  await expect(tiers).toHaveLength(levels.length);
  return tiers.map((tier) => getComputedStyle(tier).backdropFilter);
}

function SurfaceCopy({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex flex-col gap-1 p-4">
      <p className="type-label">{title}</p>
      <p className="text-sm text-muted-foreground">{detail}</p>
    </div>
  );
}

const meta = {
  title: 'Glass/GlassSurface',
  component: GlassSurface,
  args: { level: 'regular', tone: 'default', edge: true, plate: true, refraction: 'sheen' },
  argTypes: {
    level: { control: 'inline-radio', options: levels },
    tone: { control: 'inline-radio', options: tones },
    elevation: { control: 'inline-radio', options: elevations },
    refraction: { control: 'inline-radio', options: ['sheen', 'displacement'] },
  },
  render: (args) => (
    <Backdrop>
      <GlassSurface {...args}>
        <SurfaceCopy title="Chapter 142 · Page 7 of 31" detail="Swipe or use the arrow keys" />
      </GlassSurface>
    </Backdrop>
  ),
} satisfies Meta<typeof GlassSurface>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A regular floating toolbar over cover art, with the §3.5 plate under its text. */
export const Default: Story = {};

/** Every §2.1 tier from `glassLevels`, each at its default elevation. */
export const Variants: Story = {
  play: async ({ canvasElement }) => {
    await expect(document.documentElement.dataset['glass']).toBe('full');
    // Full glass: the regular and thick tiers blur what sits behind them.
    await expect((await tierFilters(canvasElement)).some((filter) => filter.includes('blur'))).toBe(
      true,
    );
  },
  render: (args) => (
    <Backdrop>
      {levels.map((level) => (
        <GlassSurface key={level} {...args} level={level}>
          <SurfaceCopy title={`${level} tier`} detail="Default elevation for the tier" />
        </GlassSurface>
      ))}
    </Backdrop>
  ),
};

/** Elevation steps, opaque tones, and the edge and plate switches off. */
export const States: Story = {
  render: (args) => (
    <Backdrop>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        {elevations.map((elevation) => (
          <GlassSurface key={elevation} {...args} elevation={elevation}>
            <SurfaceCopy title={`Elevation ${elevation}`} detail="§2.4 step" />
          </GlassSurface>
        ))}
      </div>
      {tones.map((tone) => (
        <GlassSurface key={tone} {...args} tone={tone}>
          <SurfaceCopy title={`Tone: ${tone}`} detail="The opaque resolution when blur is off" />
        </GlassSurface>
      ))}
      <GlassSurface {...args} edge={false}>
        <SurfaceCopy title="No edge" detail="Without the §2.2 hairline" />
      </GlassSurface>
      <GlassSurface {...args} refraction="displacement" level="thick">
        <SurfaceCopy title="Displacement" detail="Hero surfaces only; falls back to sheen" />
      </GlassSurface>
    </Backdrop>
  ),
};

/** Glass holding controls: Tab moves through them in order and focus stays visible. */
export const KeyboardFocus: Story = {
  render: (args) => (
    <Backdrop>
      <GlassSurface {...args}>
        <div className="flex items-center gap-2 p-2">
          <Button variant="ghost">Previous</Button>
          <Button variant="ghost">Next</Button>
        </div>
      </GlassSurface>
    </Backdrop>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Previous' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Next' })).toHaveFocus();
  },
};

/** The tiers under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
  play: async () => {
    await expect(document.documentElement).toHaveClass('dark');
  },
};

/** The low-end profile (`data-glass="cheap"`): no blur, tiers resolve to opaque surfaces. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
  play: async ({ canvasElement }) => {
    await expect(document.documentElement.dataset['glass']).toBe('cheap');
    await expect(await tierFilters(canvasElement)).toEqual(levels.map(() => 'none'));
  },
};

/** Reduced transparency (`data-transparency="solid"`): no tint or decoration from the backdrop. */
export const Solid: Story = {
  ...Variants,
  globals: { glass: 'solid' },
  play: async ({ canvasElement }) => {
    await expect(document.documentElement.dataset['transparency']).toBe('solid');
    await expect(await tierFilters(canvasElement)).toEqual(levels.map(() => 'none'));
  },
};

/** Solid glass in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
  play: async ({ canvasElement }) => {
    await expect(document.documentElement).toHaveClass('dark');
    await expect(document.documentElement.dataset['transparency']).toBe('solid');
    await expect(await tierFilters(canvasElement)).toEqual(levels.map(() => 'none'));
  },
};

/** Reduced motion turns displacement refraction off; the surface ends on its sheen layer. */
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

/** Long copy in a 390px column wraps inside the surface instead of overflowing it. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <div className="max-w-sm">
      <Backdrop>
        <GlassSurface {...args}>
          <SurfaceCopy
            title="The Lighthouse Keeper Who Reads Every Tide: an extraordinarily long subtitle"
            detail="Chapter 1,204.5 · Volume 32 · Translated by a scanlation group with a long name"
          />
        </GlassSurface>
      </Backdrop>
    </div>
  ),
};
