import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { ExpandableText } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { present } from './present.js';

const SYNOPSIS = [
  'On an island at the edge of the charted sea, a lighthouse keeper keeps a ledger of every tide.',
  'The entries begin to describe tides that have not happened yet, and the ships that follow them.',
  'When a stranger washes ashore carrying a page torn from that same ledger, the keeper has to decide whether to read ahead.',
  'Serialized weekly since 2019, the series follows the keeper across four winters, three storms and one impossible summer.',
];

function Synopsis() {
  return (
    <div className="flex flex-col gap-3">
      {SYNOPSIS.map((paragraph) => (
        <p key={paragraph} className="type-body">
          {paragraph}
        </p>
      ))}
    </div>
  );
}

const meta = {
  title: 'Patterns/ExpandableText',
  component: ExpandableText,
  args: { children: <Synopsis />, collapsedRem: 5 },
  render: (args) => (
    <div className="max-w-md">
      <ExpandableText {...args} />
    </div>
  ),
} satisfies Meta<typeof ExpandableText>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A series synopsis clamped behind a fade, with the toggle below. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const toggle = await within(canvasElement).findByRole('button', { name: 'Show more' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(canvasElement.querySelector('[data-clamped]')).not.toBeNull();
  },
};

/** Custom labels, a taller clamp, and copy short enough that no toggle renders at all. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex max-w-md flex-col gap-8">
      <ExpandableText {...args} moreLabel="Read the full synopsis" lessLabel="Collapse synopsis" />
      <ExpandableText {...args} collapsedRem={10} />
      <ExpandableText>
        <p className="type-body">A short synopsis that already fits.</p>
      </ExpandableText>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole('button', { name: 'Read the full synopsis' }),
    ).toBeVisible();
    // Only the two clamped boxes get a toggle; the short one is left alone.
    await waitFor(() => expect(canvas.getAllByRole('button')).toHaveLength(2));
  },
};

/** Collapsed and expanded side by side. */
export const States: Story = {
  render: (args) => (
    <div className="grid max-w-3xl gap-8 md:grid-cols-2">
      <ExpandableText {...args} moreLabel="Show more (collapsed)" />
      <ExpandableText
        {...args}
        moreLabel="Show more (to expand)"
        lessLabel="Show less (expanded)"
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: 'Show more (to expand)' }));
    await expect(canvas.getByRole('button', { name: 'Show less (expanded)' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  },
};

/** Tab reaches the toggle; Enter grows the box to its content and Space folds it back. */
export const KeyboardToggle: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggle = await canvas.findByRole('button', { name: 'Show more' });
    const box = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    await expect(box).not.toBeNull();
    const collapsed = present(box).getBoundingClientRect().height;

    await userEvent.tab();
    await expect(toggle).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveTextContent('Show less');
    await waitFor(() =>
      expect(present(box).getBoundingClientRect().height).toBeGreaterThan(collapsed),
    );

    await userEvent.keyboard(' ');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveFocus();
  },
};

/** The fade and toggle under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: no glass involved, nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/**
 * The height ease is CSS: it snaps under the system `prefers-reduced-motion` query. The in-app
 * preference does not reach it (a recorded follow-up); the toggle still works with it on.
 */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const toggle = await within(canvasElement).findByRole('button', { name: 'Show more' });
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(canvasElement.querySelector('[data-clamped]')).toBeNull();
  },
};

/** At 390px the clamp holds and the text wraps inside it. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <div className="max-w-sm">
      <ExpandableText {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Show more' });
    const box = canvasElement.querySelector<HTMLElement>('.expandable-box');
    await expect(box?.scrollWidth).toBeLessThanOrEqual(box?.clientWidth ?? 0);
  },
};
