import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  Button,
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const SECTIONS = [
  {
    label: 'Navigation',
    commands: [
      { value: 'discover', label: 'Go to Discover' },
      { value: 'library', label: 'Go to Library' },
      { value: 'search', label: 'Go to Search' },
    ],
  },
  {
    label: 'Settings',
    commands: [
      { value: 'settings-app', label: 'App settings' },
      { value: 'settings-reader', label: 'Reader settings' },
    ],
  },
] as const;

function GroupedCommands({ disabled }: { disabled?: string }) {
  return (
    <CommandList aria-label="Commands">
      {SECTIONS.map((section) => (
        <CommandGroup key={section.label}>
          <CommandGroupLabel>{section.label}</CommandGroupLabel>
          {section.commands.map((command) => (
            <CommandItem
              key={command.value}
              value={command.value}
              disabled={command.value === disabled}
            >
              {command.label}
            </CommandItem>
          ))}
        </CommandGroup>
      ))}
    </CommandList>
  );
}

const highlighted = (root: ParentNode) =>
  root.querySelector('[data-slot="command-item"][data-highlighted]')?.textContent;

const meta = {
  title: 'Primitives/Command',
  component: Command,
  args: { onAction: fn() },
  render: (args) => (
    <div className="max-w-md">
      <Command aria-label="Commands" {...args}>
        <CommandInput aria-label="Search commands" placeholder="Type a command..." />
        <CommandEmpty>No commands found.</CommandEmpty>
        <GroupedCommands />
      </Command>
    </div>
  ),
} satisfies Meta<typeof Command>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The grouped command panel. Typing filters, arrows move the highlight while focus stays in the
 * field, and Enter runs the highlighted command.
 */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole('combobox', { name: 'Search commands' });
    await expect(canvas.getByRole('listbox', { name: 'Commands' })).toBeVisible();
    await expect(canvas.getAllByRole('option')).toHaveLength(5);

    await userEvent.click(field);
    await userEvent.keyboard('settings');
    await waitFor(() => expect(canvas.getAllByRole('option')).toHaveLength(2));
    await waitFor(() => expect(highlighted(canvasElement)).toBe('App settings'));

    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(highlighted(canvasElement)).toBe('Reader settings'));
    await expect(field).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onAction).toHaveBeenCalledTimes(1);
    await expect(args.onAction).toHaveBeenCalledWith('settings-reader');
  },
};

/** Filtering (a typed query), empty (nothing matches) and a disabled command arrows skip. */
export const States: Story = {
  render: (args) => (
    <div className="flex max-w-md flex-col gap-4">
      <Command aria-label="Filtered commands" defaultQuery="lib" {...args}>
        <CommandInput aria-label="Filtered search" />
        <CommandEmpty>No commands found.</CommandEmpty>
        <GroupedCommands />
      </Command>
      <Command aria-label="Empty commands" defaultQuery="zzz" {...args}>
        <CommandInput aria-label="Empty search" />
        <CommandEmpty>No commands found.</CommandEmpty>
        <GroupedCommands />
      </Command>
      <Command aria-label="Commands with a disabled one" {...args}>
        <CommandInput aria-label="Disabled search" />
        <CommandEmpty>No commands found.</CommandEmpty>
        <GroupedCommands disabled="discover" />
      </Command>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [filtered, empty, withDisabled] = canvas.getAllByRole('listbox');
    if (filtered === undefined || empty === undefined || withDisabled === undefined) {
      throw new Error('three command lists expected');
    }

    await expect(canvas.getByRole('combobox', { name: 'Filtered search' })).toHaveValue('lib');
    await waitFor(() => expect(within(filtered).getAllByRole('option')).toHaveLength(1));
    await expect(within(filtered).getByRole('option')).toHaveTextContent('Go to Library');

    await expect(canvas.getByRole('combobox', { name: 'Empty search' })).toHaveValue('zzz');
    await waitFor(() => expect(canvas.getByText('No commands found.')).toBeVisible());
    await expect(within(empty).queryAllByRole('option')).toHaveLength(0);

    const disabled = within(withDisabled).getByRole('option', { name: 'Go to Discover' });
    await expect(disabled).toHaveAttribute('data-disabled');
    await expect(disabled).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Disabled search' }));
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(highlighted(withDisabled)).not.toBe('Go to Discover'));
  },
};

/** The three panels under the dark token set. */
export const Dark: Story = {
  ...States,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the thick glass falls back to its cheap fill. */
export const CheapGlass: Story = {
  ...States,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...States,
  globals: { theme: 'dark', glass: 'solid' },
};

function PaletteDemo({ onAction }: { onAction?: ((value: string) => unknown) | undefined }) {
  const [open, setOpen] = React.useReducer((_: boolean, next: boolean) => next, false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open palette</Button>
      <CommandDialog open={open} onOpenChange={setOpen} aria-label="Command palette">
        <Command
          aria-label="Commands"
          onAction={(value) => {
            onAction?.(value);
            setOpen(false);
          }}
        >
          <CommandInput aria-label="Search commands" placeholder="Type a command..." />
          <CommandEmpty>No commands found.</CommandEmpty>
          <GroupedCommands />
        </Command>
      </CommandDialog>
    </>
  );
}

async function runPalette(canvasElement: HTMLElement, onAction: unknown) {
  const opener = within(canvasElement).getByRole('button', { name: 'Open palette' });
  // Nothing is mounted while the palette is closed.
  await expect(screen.queryByRole('dialog')).toBeNull();

  await userEvent.click(opener);
  const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
  await expect(dialog.parentElement).toBe(document.body);
  const field = within(dialog).getByRole('combobox', { name: 'Search commands' });
  await waitFor(() => expect(field).toHaveFocus());

  await userEvent.keyboard('lib');
  await waitFor(() => expect(highlighted(dialog)).toBe('Go to Library'));
  await userEvent.keyboard('{Enter}');
  await expect(onAction).toHaveBeenCalledWith('library');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(opener).toHaveFocus());

  // Escape closes at once, typed text or not, and focus returns to the opener.
  await userEvent.click(opener);
  const reopened = await screen.findByRole('dialog', { name: 'Command palette' });
  await waitFor(() =>
    expect(within(reopened).getByRole('combobox', { name: 'Search commands' })).toHaveFocus(),
  );
  await userEvent.keyboard('set');
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(opener).toHaveFocus());
}

/**
 * The palette: a top-layer modal mounted into `document.body` only while open. Enter runs a
 * command and the caller closes it; Escape closes it; focus returns to the opener either way.
 */
export const Palette: Story = {
  render: (args) => (
    <div className="flex gap-2">
      <PaletteDemo onAction={args.onAction} />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    await runPalette(canvasElement, args.onAction);
  },
};

/**
 * With reduced motion on, the palette opens, runs and closes the same way; the panel's own exit
 * and enter motion lives with the app and is skipped there.
 */
export const ReducedMotion: Story = {
  ...Palette,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
};

/** Many commands with long labels at 390px: the list scrolls and labels wrap inside the glass. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <Command aria-label="Chapters" {...args}>
      <CommandInput aria-label="Search chapters" />
      <CommandEmpty>No chapters found.</CommandEmpty>
      <CommandList aria-label="Chapters">
        {Array.from({ length: 40 }, (_, index) => (
          <CommandItem key={index} value={`c${index + 1}`}>
            {`Chapter ${index + 1}: The very long title of a webtoon episode that keeps going`}
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const listbox = canvas.getByRole('listbox', { name: 'Chapters' });
    await waitFor(() => expect(listbox.scrollHeight).toBeGreaterThan(listbox.clientHeight));
    await expect(listbox.scrollWidth).toBeLessThanOrEqual(listbox.clientWidth);

    await userEvent.click(canvas.getByRole('combobox', { name: 'Search chapters' }));
    await userEvent.keyboard('Chapter 40:');
    await waitFor(() => expect(highlighted(listbox)).toMatch(/^Chapter 40:/));
    await userEvent.keyboard('{Enter}');
    await expect(args.onAction).toHaveBeenCalledWith('c40');
  },
};
