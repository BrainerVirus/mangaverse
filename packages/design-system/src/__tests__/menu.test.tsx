import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuContextTrigger,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from '../components/ui/menu.js';

// jsdom has no layout: UI SDK's menu scrolls the highlighted item into view.
beforeAll(() => {
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

function TitleActions({
  onAction,
  onSelect,
}: {
  onAction?: (value: string) => void;
  onSelect?: () => void;
}) {
  return (
    <>
      <Menu {...(onAction !== undefined ? { onAction } : {})}>
        <MenuTrigger>More actions</MenuTrigger>
        <MenuContent>
          <MenuGroup>
            <MenuLabel>Title</MenuLabel>
            <MenuItem value="mark-read" shortcut="mod+r">
              Mark as read
            </MenuItem>
            <MenuItem value="download" {...(onSelect !== undefined ? { onSelect } : {})}>
              Download
            </MenuItem>
            <MenuItem value="share" disabled>
              Share
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem value="remove" variant="destructive">
            Remove from library
          </MenuItem>
        </MenuContent>
      </Menu>
      <button type="button">After menu</button>
    </>
  );
}

async function openWithKeyboard(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.getByRole('button', { name: 'More actions' });
  trigger.focus();
  await user.keyboard('{ArrowDown}');
  await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
  return trigger;
}

describe('Menu', () => {
  it('Given a closed menu, When the trigger is clicked, Then the menu opens and the trigger advertises it', async () => {
    const user = userEvent.setup();
    render(<TitleActions />);
    const trigger = screen.getByRole('button', { name: 'More actions' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);

    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('Given the open menu, When arrows move, Then the highlight walks the items and skips the label and separator', async () => {
    const user = userEvent.setup();
    render(<TitleActions />);
    await openWithKeyboard(user);

    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Mark as read' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Download' })).toHaveAttribute('data-highlighted');
    // Disabled items stay focusable, as the menu pattern asks.
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Share' })).toHaveAttribute('data-highlighted');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Remove from library' })).toHaveAttribute(
      'data-highlighted',
    );
    // It wraps.
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Mark as read' })).toHaveAttribute(
      'data-highlighted',
    );
  });

  it('Given the open menu, When a letter is typed, Then typeahead highlights the matching item', async () => {
    const user = userEvent.setup();
    render(<TitleActions />);
    await openWithKeyboard(user);

    await user.keyboard('r');

    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Remove from library' })).toHaveAttribute(
        'data-highlighted',
      ),
    );
  });

  it('Given the open menu, When Enter runs an item, Then onAction gets its value, the menu closes and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn<(value: string) => void>();
    render(<TitleActions onAction={onAction} />);
    const trigger = await openWithKeyboard(user);

    await user.keyboard('{ArrowDown}{Enter}');

    expect(onAction).toHaveBeenCalledWith('download');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it('Given the open menu, When Escape is pressed, Then it closes and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    render(<TitleActions />);
    const trigger = await openWithKeyboard(user);

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it('Given a disabled item, When it is clicked, Then nothing runs', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn<(value: string) => void>();
    render(<TitleActions onAction={onAction} />);
    await openWithKeyboard(user);

    const share = screen.getByRole('menuitem', { name: 'Share' });
    expect(share).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(share);

    expect(onAction).not.toHaveBeenCalled();
  });

  it('Given an item with a shortcut, When rendered, Then it shows a Kbd hint hidden from the accessible name and sets aria-keyshortcuts', async () => {
    vi.spyOn(globalThis.navigator, 'platform', 'get').mockReturnValue('Win32');
    const user = userEvent.setup();
    render(<TitleActions />);
    await openWithKeyboard(user);

    const item = screen.getByRole('menuitem', { name: 'Mark as read' });
    expect(item).toHaveAttribute('aria-keyshortcuts', 'Control+R');
    const hint = item.querySelector('kbd');
    expect(hint).toHaveAttribute('aria-hidden', 'true');
    expect(hint).toHaveAttribute('data-slot', 'menu-shortcut');
    expect(hint).toHaveTextContent('Ctrl+R');
  });

  it('Given the popup and items, When rendered, Then they carry the SelectContent material, the item radius, the accent highlight and the destructive tone', async () => {
    const user = userEvent.setup();
    render(<TitleActions />);
    await openWithKeyboard(user);

    expect(screen.getByRole('menu')).toHaveClass(
      'bg-popover',
      'edge',
      'rounded-control',
      'shadow-lg',
      'motion-reduce:data-open:animate-none',
      'motion-reduce:data-closed:animate-none',
      'data-closed:fill-mode-forwards',
    );
    const item = screen.getByRole('menuitem', { name: 'Download' });
    expect(item).toHaveClass(
      'rounded-control-sm',
      'data-highlighted:bg-accent',
      // The accent fill is too faint against the popover to be the only keyboard focus cue.
      'focus-visible:ring-2',
      'focus-visible:ring-inset',
    );
    const destructive = screen.getByRole('menuitem', { name: 'Remove from library' });
    expect(destructive).toHaveAttribute('data-destructive');
    expect(destructive).toHaveClass('text-destructive');
    expect(screen.getByRole('group', { name: 'Title' })).toBeInTheDocument();
    expect(screen.getByRole('separator')).toBeInTheDocument();
  });

  it('Given checkbox and radio items, When chosen, Then they toggle and select while the menu stays open', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn<(checked: boolean) => void>();
    const onValueChange = vi.fn<(value: string) => void>();
    render(
      <Menu>
        <MenuTrigger>View</MenuTrigger>
        <MenuContent>
          <MenuCheckboxItem value="unread-only" onCheckedChange={onCheckedChange}>
            Unread only
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuRadioGroup defaultValue="newest" onValueChange={onValueChange}>
            <MenuLabel>Sort</MenuLabel>
            <MenuRadioItem value="newest">Newest first</MenuRadioItem>
            <MenuRadioItem value="oldest">Oldest first</MenuRadioItem>
          </MenuRadioGroup>
        </MenuContent>
      </Menu>,
    );
    await user.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());

    const checkbox = screen.getByRole('menuitemcheckbox', { name: 'Unread only' });
    expect(checkbox).toHaveAttribute('aria-checked', 'false');
    await user.click(checkbox);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
    expect(checkbox).toHaveAttribute('aria-checked', 'true');

    expect(screen.getByRole('menuitemradio', { name: 'Newest first' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.click(screen.getByRole('menuitemradio', { name: 'Oldest first' }));
    expect(onValueChange).toHaveBeenCalledWith('oldest');
    expect(screen.getByRole('menuitemradio', { name: 'Oldest first' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('menu')).toBeVisible();
  });

  it('Given a literal MenuShortcut, When rendered, Then it is a Kbd with the label', async () => {
    const user = userEvent.setup();
    render(
      <Menu>
        <MenuTrigger>Help</MenuTrigger>
        <MenuContent>
          <MenuItem value="keys">
            Keyboard shortcuts
            <MenuShortcut>?</MenuShortcut>
          </MenuItem>
        </MenuContent>
      </Menu>,
    );
    await user.click(screen.getByRole('button', { name: 'Help' }));
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    expect(
      screen.getByRole('menuitem', { name: 'Keyboard shortcuts' }).querySelector('kbd'),
    ).toHaveTextContent('?');
  });

  it('Given an asChild trigger, When rendered, Then the child element is the trigger', () => {
    render(
      <Menu>
        <MenuTrigger asChild>
          <a href="#actions" className="underline">
            Actions
          </a>
        </MenuTrigger>
        <MenuContent>
          <MenuItem value="a">A</MenuItem>
        </MenuContent>
      </Menu>,
    );
    const link = screen.getByText('Actions');
    expect(link.tagName).toBe('A');
    expect(link).toHaveClass('underline');
    expect(link).toHaveAttribute('aria-haspopup', 'menu');
    expect(link).not.toHaveAttribute('type');
  });
});

describe('MenuContextTrigger', () => {
  function ChapterRow({ onAction }: { onAction?: (value: string) => void }) {
    return (
      <Menu {...(onAction !== undefined ? { onAction } : {})}>
        <MenuContextTrigger>Chapter 12</MenuContextTrigger>
        <MenuContent>
          <MenuItem value="mark-read">Mark as read</MenuItem>
          <MenuItem value="download">Download</MenuItem>
        </MenuContent>
      </Menu>
    );
  }

  it('Given an area, When rendered, Then it takes a tab stop so the keyboard can reach it', () => {
    render(<ChapterRow />);
    expect(screen.getByText('Chapter 12')).toHaveAttribute('tabindex', '0');
  });

  it('Given an area, When it is right-clicked, Then the menu opens', async () => {
    render(<ChapterRow />);
    fireEvent.contextMenu(screen.getByText('Chapter 12'), { button: 2, clientX: 20, clientY: 20 });
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
  });

  it('Given the focused area, When Shift+F10 is pressed, Then the menu opens and Escape returns focus to the area', async () => {
    const user = userEvent.setup();
    render(<ChapterRow />);
    const area = screen.getByText('Chapter 12');
    area.focus();

    await user.keyboard('{Shift>}{F10}{/Shift}');

    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(area).toHaveFocus();
  });

  it('Given the focused area, When the ContextMenu key is pressed, Then the menu opens', async () => {
    const user = userEvent.setup();
    render(<ChapterRow />);
    screen.getByText('Chapter 12').focus();

    await user.keyboard('{ContextMenu}');

    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
  });

  it('Given a disabled area, When Shift+F10 is pressed, Then the menu stays closed', async () => {
    const user = userEvent.setup();
    render(
      <Menu>
        <MenuContextTrigger disabled>Locked</MenuContextTrigger>
        <MenuContent>
          <MenuItem value="a">A</MenuItem>
        </MenuContent>
      </Menu>,
    );
    screen.getByText('Locked').focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('Menu hydration', () => {
  it('Given server HTML for a closed menu, When it hydrates, Then React reports no mismatch', async () => {
    const tree = <TitleActions />;
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: undefined });
    let html: string;
    try {
      html = renderToString(tree);
    } finally {
      if (descriptor !== undefined) Object.defineProperty(globalThis, 'document', descriptor);
    }
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const recoverable = vi.fn<(error: unknown) => void>();

    await act(async () => {
      hydrateRoot(host, tree, { onRecoverableError: recoverable });
    });

    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(host.querySelector('[data-slot="menu-trigger"]')).not.toBeNull();
    host.remove();
  });
});
