import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from '../../components/ui/command.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select.js';

const commands = [
  { value: 'library', label: 'View Library' },
  { value: 'add', label: 'Add Manga' },
  { value: 'search', label: 'Search' },
  { value: 'settings', label: 'Settings' },
];

function Palette({ onAction }: { onAction?: (value: string) => void }) {
  return (
    <Command aria-label="Commands" {...(onAction === undefined ? {} : { onAction })}>
      <CommandInput aria-label="Search commands" placeholder="Type a command..." />
      <CommandEmpty>No commands found.</CommandEmpty>
      <CommandList aria-label="Commands">
        <CommandGroup>
          <CommandGroupLabel>Go</CommandGroupLabel>
          {commands.map((command) => (
            <CommandItem key={command.value} value={command.value}>
              {command.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

/** The SDK sets the `inert` property; jsdom has no attribute reflection for it. */
const isInert = (element: Element): boolean => {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if ((node as HTMLElement).inert) return true;
  }
  return false;
};

const highlighted = () =>
  document.querySelector('[data-slot="command-item"][data-highlighted]')?.textContent;

describe('Command keyboard, pointer and filtering', () => {
  it('Given a command list, When it renders, Then the field is a combobox over a named listbox of options', () => {
    render(<Palette />);

    const field = screen.getByRole('combobox', { name: 'Search commands' });
    expect(field).toHaveAttribute('placeholder', 'Type a command...');
    expect(field).toHaveClass('text-base', 'md:pointer-fine:text-sm');
    expect(screen.getByRole('listbox', { name: 'Commands' })).toBeInTheDocument();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'View Library',
      'Add Manga',
      'Search',
      'Settings',
    ]);
    expect(screen.getByRole('group')).toHaveTextContent('Go');
  });

  it('Given the field holds focus, When arrows move and Enter is pressed, Then the highlighted command runs once and focus stays in the field', async () => {
    const onAction = vi.fn<(value: string) => void>();
    render(<Palette onAction={onAction} />);
    const field = screen.getByRole('combobox', { name: 'Search commands' });
    field.focus();

    await waitFor(() => expect(highlighted()).toBe('View Library'));
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(highlighted()).toBe('Search');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(highlighted()).toBe('Add Manga');
    expect(field).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Add Manga' }).id,
    );

    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('add');
    expect(field).toHaveFocus();
  });

  it('Given a command, When it is pressed, Then it runs with its value', () => {
    const onAction = vi.fn<(value: string) => void>();
    render(<Palette onAction={onAction} />);

    fireEvent.click(screen.getByRole('option', { name: 'Settings' }));

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('settings');
  });

  it('Given typed text, When nothing matches, Then the empty message shows; When text matches, Then only matches show and the first is highlighted', async () => {
    render(<Palette />);
    const field = screen.getByRole('combobox', { name: 'Search commands' });

    fireEvent.change(field, { target: { value: 'zzz' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(await screen.findByText('No commands found.')).toBeVisible();

    fireEvent.change(field, { target: { value: 'sett' } });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Settings']);
    await waitFor(() => expect(highlighted()).toBe('Settings'));
  });

  it('Given a command panel, When rendered, Then the panel is thick glass around the command behavior', () => {
    const { container } = render(<Palette />);
    const panel = container.firstElementChild;

    expect(panel).toHaveClass('glass-thick');
    expect(panel?.querySelector('[data-slot="command"]')).not.toBeNull();
  });
});

function PaletteDialog({
  onOpenChange,
  children,
}: {
  onOpenChange: (open: boolean) => void;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open palette
      </button>
      <CommandDialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
        aria-label="Command palette"
      >
        <Command aria-label="Commands">
          <CommandInput aria-label="Search commands" />
          {children}
          <CommandList aria-label="Commands">
            <CommandItem value="library">View Library</CommandItem>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}

describe('CommandDialog', () => {
  it('Given the palette opens, Then the field has focus, the page behind is inert, and it is mounted after the app tree', async () => {
    const { container } = render(<PaletteDialog onOpenChange={() => {}} />);
    const opener = screen.getByRole('button', { name: 'Open palette' });
    opener.focus();
    // Nothing is mounted while the palette is closed.
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();

    fireEvent.click(opener);

    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    // A top-layer popover host: it paints above an open sheet's z-index, and the
    // Escape layering finds its own layer through `[popover]`.
    expect(dialog).toHaveAttribute('popover');
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Search commands' })).toHaveFocus(),
    );
    await waitFor(() => expect(isInert(opener)).toBe(true));
    expect(isInert(dialog)).toBe(false);
    // Mounted into the body, outside the app tree and after it, when it opens:
    // an overlay that marked the page inert earlier never saw this node.
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.parentElement).toBe(document.body);
    expect(
      container.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('Given text is typed, When Escape is pressed, Then the palette asks to close at once, nothing beneath hears it, and focus returns to the opener', async () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    const beneath = vi.fn<(event: KeyboardEvent) => void>();
    document.addEventListener('keydown', beneath);
    try {
      render(<PaletteDialog onOpenChange={onOpenChange} />);
      const opener = screen.getByRole('button', { name: 'Open palette' });
      opener.focus();
      fireEvent.click(opener);
      const field = await screen.findByRole('combobox', { name: 'Search commands' });
      await waitFor(() => expect(field).toHaveFocus());
      fireEvent.change(field, { target: { value: 'lib' } });

      fireEvent.keyDown(field, { key: 'Escape' });

      expect(onOpenChange).toHaveBeenCalledTimes(1);
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(beneath).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(opener).toHaveFocus());
      expect(isInert(opener)).toBe(false);
    } finally {
      document.removeEventListener('keydown', beneath);
    }
  });

  it('Given a select is open inside the palette, When Escape is pressed, Then only the select closes', async () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <PaletteDialog onOpenChange={onOpenChange}>
        <Select defaultValue="all">
          <SelectTrigger aria-label="Scope">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="recent">Recent</SelectItem>
          </SelectContent>
        </Select>
      </PaletteDialog>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open palette' }));
    const trigger = await screen.findByRole('combobox', { name: 'Scope' });

    await act(async () => {
      trigger.focus();
      fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    });
    const listbox = await screen.findByRole('listbox', { name: 'Scope' });
    const option = await screen.findByRole('option', { name: 'All' });
    await waitFor(() => expect(listbox.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document.activeElement ?? option, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Scope' })).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  });

  it('Given the select trigger was just clicked, When Escape follows before focus moves, Then only the select closes', async () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <PaletteDialog onOpenChange={onOpenChange}>
        <Select defaultValue="all">
          <SelectTrigger aria-label="Scope">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="recent">Recent</SelectItem>
          </SelectContent>
        </Select>
      </PaletteDialog>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open palette' }));
    const trigger = await screen.findByRole('combobox', { name: 'Scope' });

    // The click opens the select and leaves focus on the trigger; Escape fires
    // before the popup owns focus.
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(trigger, { key: 'Escape' });

    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  });
});
