import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { EmptyNote } from '../src/index.js';

const meta = {
  title: 'Feedback/EmptyNote',
  component: EmptyNote,
  args: { children: 'No sources match this filter.' },
  render: (args) => (
    <div className="max-w-xl">
      <EmptyNote {...args} />
    </div>
  ),
} satisfies Meta<typeof EmptyNote>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The inline empty line for a filtered list with no matches. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    // A paragraph, not a status region: it is static content, announced in reading order.
    await expect(within(canvasElement).getByText('No sources match this filter.').tagName).toBe(
      'P',
    );
  },
};

/** The places the app uses it: an empty list, a provider without sources, no search matches. */
export const States: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-4">
      <EmptyNote>This list is empty.</EmptyNote>
      <EmptyNote>This provider has no sources for your languages.</EmptyNote>
      <EmptyNote>No chapters match “extra”.</EmptyNote>
    </div>
  ),
};

/** The note under the dark token set. */
export const Dark: Story = { ...States, globals: { theme: 'dark' } };

/** The low-end glass profile: the note is outlined only, so nothing changes. */
export const CheapGlass: Story = { ...States, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...States, globals: { theme: 'dark', glass: 'solid' } };

/** A long note in a 390px column wraps inside its outline. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    children:
      'No chapters match “an extraordinarily specific search term that keeps going past the column”.',
  },
  render: (args) => (
    <div className="max-w-sm">
      <EmptyNote {...args} />
    </div>
  ),
};
