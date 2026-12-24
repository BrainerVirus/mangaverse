import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import { DockPicker } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const names = ['MangaDex', 'Weeb Central', 'Señal', 'Tanuki', 'Hanabi', 'Ember', 'Lantern'];
const optionsOf = (labels: readonly string[]) => labels.map((label) => ({ value: label, label }));

const meta = {
  title: 'Patterns/DockPicker',
  component: DockPicker,
  args: {
    value: 'MangaDex',
    options: optionsOf(names.slice(0, 3)),
    onValueChange: fn(),
    labels: { name: 'Source', search: 'Search sources…', empty: 'No source matches' },
    action: { label: 'More in the store', onSelect: fn() },
  },
  render: (args) => (
    <div className="flex min-h-150 items-end justify-center">
      <DockPicker {...args} />
    </div>
  ),
} satisfies Meta<typeof DockPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

const openList = async (canvasElement: HTMLElement) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Source: MangaDex' }));
  return within(await screen.findByRole('dialog', { name: 'Source' }));
};

/** At rest: one pill with the current choice, in the theme's colour. */
export const Default: Story = {};

/** Open: the list rises over a dimmed page; Escape closes it and focus returns to the pill. */
export const Open: Story = {
  play: async ({ args, canvasElement }) => {
    const pill = within(canvasElement).getByRole('button', { name: 'Source: MangaDex' });
    await openList(canvasElement);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(pill).toHaveFocus();
    const list = await openList(canvasElement);
    await expect(list.getByRole('button', { name: 'MangaDex' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(args.onValueChange).not.toHaveBeenCalled();
  },
};

/** The open list under the dark token set. */
export const OpenDark: Story = { ...Open, globals: { theme: 'dark' } };

/** More than five choices: the list scrolls above a search field. */
export const Search: Story = {
  args: { options: optionsOf(names) },
  play: async ({ canvasElement }) => {
    const list = await openList(canvasElement);
    await userEvent.type(list.getByRole('searchbox'), 'sen');
    // The list fades in as it rises.
    await waitFor(() => expect(list.getByRole('button', { name: 'Señal' })).toBeVisible());
    await expect(list.queryByRole('button', { name: 'Tanuki' })).toBeNull();
  },
};

/** Reduced motion: one plain fade, and no line of light being drawn. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    await openList(canvasElement);
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Source' })).toBeVisible());
  },
};
