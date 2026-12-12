import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { EmptyState } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { keysOf } from './keys-of.js';
import { present } from './present.js';

type EmptyType = ComponentProps<typeof EmptyState>['type'];
// The copy map is private; this record fails the typecheck when a new type is added unshown.
const TYPES: Record<EmptyType, true> = {
  'no-library': true,
  'no-provider': true,
  'no-results': true,
  'search-prompt': true,
  'manga-not-found': true,
  'chapter-not-found': true,
  'provider-not-found': true,
  'no-chapters': true,
  'no-backups': true,
};
const types = keysOf(TYPES);

const onAction = fn();

/** Waits out the mount fade, so the a11y pass measures contrast on the settled state. */
async function faded(canvasElement: HTMLElement): Promise<void> {
  const frames = Array.from(canvasElement.querySelectorAll<HTMLElement>('[data-state-frame]'));
  await waitFor(() =>
    expect(frames.map((frame) => getComputedStyle(frame).opacity)).toEqual(frames.map(() => '1')),
  );
}

const meta = {
  title: 'Feedback/EmptyState',
  component: EmptyState,
  args: { type: 'no-library', action: { label: 'Browse sources', onClick: onAction } },
  argTypes: { type: { control: 'select', options: types } },
  beforeEach: () => {
    onAction.mockClear();
  },
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An empty library with the action that fills it; it fades in on mount (hidden until then). */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    await faded(canvasElement);
    await expect(
      within(canvasElement).getByRole('heading', { level: 2, name: 'Your library is empty' }),
    ).toBeVisible();
  },
};

/** Every `type`, iterated from the record that mirrors the copy map. */
export const Variants: Story = {
  render: () => (
    <div className="grid gap-4 md:grid-cols-2">
      {types.map((type) => (
        <EmptyState key={type} type={type} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    await faded(canvasElement);
    await expect(within(canvasElement).getAllByRole('heading', { level: 2 })).toHaveLength(
      types.length,
    );
  },
};

/** With and without an action. */
export const States: Story = {
  render: (args) => (
    <div className="grid gap-4 md:grid-cols-2">
      <EmptyState {...args} />
      <EmptyState type="no-results" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await faded(canvasElement);
  },
};

/** Tab reaches the action and Enter runs it. */
export const KeyboardAction: Story = {
  play: async ({ canvasElement }) => {
    // The fade animates `autoAlpha`: until it ends the state is `visibility: hidden`, so neither
    // assistive technology nor Tab can reach it.
    await faded(canvasElement);
    const button = within(canvasElement).getByRole('button', { name: 'Browse sources' });
    await userEvent.tab();
    await expect(button).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(onAction).toHaveBeenCalledOnce();
  },
};

/** Every type under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: no glass involved, nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/** With reduced motion the state is fully opaque on its first frame, with no fade. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const frame = canvasElement.querySelector<HTMLElement>('[data-state-frame]');
    await expect(frame).toHaveClass('opacity-100');
    await expect(getComputedStyle(present(frame)).opacity).toBe('1');
  },
};

/** The longest copy in a 390px column stays centred and wraps. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    type: 'provider-not-found',
    action: { label: 'Open extension settings', onClick: onAction },
  },
  render: (args) => (
    <div className="max-w-sm">
      <EmptyState {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await faded(canvasElement);
  },
};
