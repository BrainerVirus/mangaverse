import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { Input, Label } from '../src/index.js';

const meta = {
  title: 'Primitives/Label',
  component: Label,
  args: { children: 'Library name', htmlFor: 'label-story-name' },
  render: (args) => (
    <div className="flex max-w-sm flex-col gap-2">
      <Label {...args} />
      <Input id="label-story-name" defaultValue="Weekend reads" />
    </div>
  ),
} satisfies Meta<typeof Label>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A field label tied to its input by `htmlFor`. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('textbox', { name: 'Library name' }),
    ).toBeVisible();
  },
};

/**
 * Enabled, a disabled field with a plain label (full strength), and a disabled `peer` field whose
 * following label dims. The dimming needs `className="peer"` on the field and the label after it
 * in DOM order, which app code cannot write under `no-restyle` (a recorded follow-up).
 */
export const States: Story = {
  render: () => (
    <div className="flex max-w-sm flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Label htmlFor="label-story-enabled">Enabled</Label>
        <Input id="label-story-enabled" defaultValue="Editable" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="label-story-disabled">Disabled field</Label>
        <Input id="label-story-disabled" defaultValue="Locked" disabled />
      </div>
      <div className="flex flex-col-reverse gap-2">
        <Input id="label-story-peer" className="peer" defaultValue="Locked" disabled />
        <Label htmlFor="label-story-peer">Disabled peer field</Label>
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const peerLabel = within(canvasElement).getByText('Disabled peer field');
    await expect(Number(getComputedStyle(peerLabel).opacity)).toBeLessThan(1);
  },
};

/** Clicking the label moves focus into its field. */
export const ClickFocusesField: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('Library name'));
    await expect(canvas.getByRole('textbox', { name: 'Library name' })).toHaveFocus();
  },
};

/** The label under the dark token set. */
export const Dark: Story = { ...States, globals: { theme: 'dark' } };

/** The low-end glass profile: no glass involved, nothing changes. */
export const CheapGlass: Story = { ...States, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...States, globals: { theme: 'dark', glass: 'solid' } };

/** A long label in a 390px column wraps above its field. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    children: 'Folder used for downloaded chapters, backups and the image cache on this device',
  },
};
