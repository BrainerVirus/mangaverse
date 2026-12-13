import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const READING_MODES = [
  { value: 'paged', label: 'Paged' },
  { value: 'double', label: 'Double page' },
  { value: 'webtoon', label: 'Webtoon' },
  { value: 'continuous', label: 'Continuous vertical' },
] as const;

function ReadingModeItems() {
  return (
    <SelectGroup>
      {READING_MODES.map((mode) => (
        <SelectItem key={mode.value} value={mode.value}>
          {mode.label}
        </SelectItem>
      ))}
    </SelectGroup>
  );
}

const meta = {
  title: 'Primitives/Select',
  component: Select,
  args: { defaultValue: 'paged', onValueChange: fn() },
  argTypes: { disabled: { control: 'boolean' } },
  render: (args) => (
    <div className="flex max-w-xs flex-col gap-2">
      <Select {...args}>
        <SelectTrigger aria-label="Reading mode">
          <SelectValue placeholder="Choose a reading mode" />
        </SelectTrigger>
        <SelectContent>
          <ReadingModeItems />
        </SelectContent>
      </Select>
    </div>
  ),
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Reader settings' mode picker. Keyboard: ArrowDown opens, arrows move, Enter picks; Escape
 * closes and focus returns to the trigger.
 */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const trigger = within(canvasElement).getByRole('combobox', { name: 'Reading mode' });
    // The label shows before the list ever opens.
    await expect(trigger).toHaveTextContent('Paged');

    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('listbox')).toBeVisible());
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Double page' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await userEvent.keyboard('{Enter}');
    await expect(args.onValueChange).toHaveBeenCalledWith('double');
    await expect(trigger).toHaveTextContent('Double page');

    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('listbox')).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
    await expect(trigger).toHaveFocus();
  },
};

/**
 * DESIGN.md §7.4 (O1a): the trigger is 40px on a fine pointer and at least 44px on a coarse one.
 * Emulate touch to see the coarse height; the play asserts whichever pointer it runs on.
 */
export const CoarsePointer: Story = {
  render: (args) => (
    <div className="flex max-w-xs flex-col gap-4">
      <Select {...args}>
        <SelectTrigger aria-label="Reading mode">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          <ReadingModeItems />
        </SelectContent>
      </Select>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('combobox', { name: 'Reading mode' });
    const height = trigger.getBoundingClientRect().height;
    if (window.matchMedia('(pointer: coarse)').matches)
      await expect(height).toBeGreaterThanOrEqual(44);
    else await expect(height).toBe(40);
  },
};

/** Both placements: `popper` beside the trigger and `item-aligned` over it. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex max-w-xs flex-col gap-4">
      <Select {...args}>
        <SelectTrigger aria-label="Reading mode (popper)">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          <ReadingModeItems />
        </SelectContent>
      </Select>
      <Select {...args}>
        <SelectTrigger aria-label="Reading mode (item-aligned)">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="item-aligned">
          <ReadingModeItems />
        </SelectContent>
      </Select>
    </div>
  ),
};

/** Placeholder, a disabled item, a disabled select, and the open list. */
export const States: Story = {
  render: (args) => (
    <div className="flex max-w-xs flex-col gap-4">
      <Select onValueChange={args.onValueChange}>
        <SelectTrigger aria-label="Target provider">
          <SelectValue placeholder="Select target provider" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="mangadex">MangaDex</SelectItem>
          <SelectItem value="legacy" disabled>
            Legacy source
          </SelectItem>
          <SelectItem value="local">Local files</SelectItem>
        </SelectContent>
      </Select>
      <Select defaultValue="webtoon" disabled>
        <SelectTrigger aria-label="Locked mode">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <ReadingModeItems />
        </SelectContent>
      </Select>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('combobox', { name: 'Target provider' })).toHaveTextContent(
      'Select target provider',
    );
    const locked = canvas.getByRole('combobox', { name: 'Locked mode' });
    await expect(locked).toBeDisabled();
    await expect(locked).toHaveTextContent('Webtoon');

    const trigger = canvas.getByRole('combobox', { name: 'Target provider' });
    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('listbox')).toBeVisible());
    await expect(screen.getByRole('option', { name: 'Legacy source' })).toHaveAttribute(
      'data-disabled',
    );
  },
};

/** The open list under the dark token set. */
export const Dark: Story = {
  ...States,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the popover is a solid fill either way. */
export const CheapGlass: Story = {
  ...States,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...States,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the popup opens and closes without its zoom and fade. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('combobox', { name: 'Reading mode' });
    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    const popup = await waitFor(async () => {
      const listbox = screen.getByRole('listbox');
      await expect(listbox).toBeVisible();
      return listbox.parentElement;
    });
    await expect(popup).toHaveClass(
      'motion-reduce:data-open:animate-none',
      'motion-reduce:data-closed:animate-none',
      // The exit holds its last frame until the popup hides (#542).
      'data-closed:fill-mode-forwards',
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
    await expect(trigger).toHaveFocus();
  },
};

/** A long list and long labels at 390px: the popup stays in the viewport and the list scrolls. */
export const Overflow: Story = {
  args: { defaultValue: 'o1' },
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <div className="flex max-w-xs flex-col gap-2">
      <Select {...args}>
        <SelectTrigger aria-label="Chapter">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Array.from({ length: 40 }, (_, index) => (
            <SelectItem key={index} value={`o${index + 1}`}>
              {`Chapter ${index + 1}: The very long title of a webtoon episode`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('combobox', { name: 'Chapter' });
    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    const listbox = await waitFor(async () => {
      const element = screen.getByRole('listbox');
      await expect(element).toBeVisible();
      return element;
    });
    await waitFor(() => expect(listbox.scrollHeight).toBeGreaterThan(listbox.clientHeight));
    await userEvent.keyboard('{End}');
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /^Chapter 40:/ })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await userEvent.keyboard('{Escape}');
    await expect(trigger).toHaveFocus();
  },
};
