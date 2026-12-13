import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { Button, EmptyNote } from '../src/index.js';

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

/** With an optional action at the end of the line: a muted fill, no border, one cue. */
export const WithAction: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-4">
      <EmptyNote
        action={
          <Button size="sm" variant="secondary">
            Show all chapters
          </Button>
        }
      >
        No unread chapters.
      </EmptyNote>
      <EmptyNote>This shelf is empty.</EmptyNote>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const action = canvas.getByRole('button', { name: 'Show all chapters' });
    await expect(action.closest('p')).toHaveTextContent('No unread chapters.');
    const note = canvas.getByText('This shelf is empty.');
    await expect(getComputedStyle(note).borderTopWidth).toBe('0px');
  },
};

/** The note under the dark token set. */
export const Dark: Story = { ...States, globals: { theme: 'dark' } };

/** The action note under the dark token set. */
export const WithActionDark: Story = { ...WithAction, globals: { theme: 'dark' } };

/** The low-end glass profile: the note is a solid muted fill, so nothing changes. */
export const CheapGlass: Story = { ...States, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...States, globals: { theme: 'dark', glass: 'solid' } };

/** A long note in a 390px column wraps inside its fill. */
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
