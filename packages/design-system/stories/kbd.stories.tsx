import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { Kbd } from '../src/components/ui/kbd.js';

const meta = {
  title: 'Primitives/Kbd',
  component: Kbd,
  args: { keys: 'mod+k' },
  render: (args) => (
    <p className="flex items-center gap-2 type-body">
      Open the palette with <Kbd {...args} />
    </p>
  ),
} satisfies Meta<typeof Kbd>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A platform shortcut: `⌘K` on Apple platforms, `Ctrl+K` elsewhere; spelled out for screen readers. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const kbd = canvasElement.querySelector('kbd');
    await expect(kbd).not.toBeNull();
    await expect(kbd).toHaveTextContent(/⌘K|Ctrl\+K/);
  },
};

/** Literal keys and multi-key shortcuts, as the reader `?` help and the palette show them. */
export const Gallery: Story = {
  render: () => (
    <dl className="grid max-w-sm grid-cols-2 items-center gap-3 type-body">
      <dt>Help</dt>
      <dd>
        <Kbd>?</Kbd>
      </dd>
      <dt>Close</dt>
      <dd>
        <Kbd keys="escape" />
      </dd>
      <dt>Next page</dt>
      <dd>
        <Kbd keys="arrowright" />
      </dd>
      <dt>Search</dt>
      <dd>
        <Kbd keys="mod+shift+f" />
      </dd>
      <dt>Settings</dt>
      <dd>
        <Kbd keys="mod+," />
      </dd>
    </dl>
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('?').tagName).toBe('KBD');
  },
};

/** The same set under the dark token set. */
export const Dark: Story = { ...Gallery, globals: { theme: 'dark' } };
