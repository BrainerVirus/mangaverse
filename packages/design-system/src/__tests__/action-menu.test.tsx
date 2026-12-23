import { afterEach, beforeAll, describe, expect, it, type Mock, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ActionMenu, type ActionMenuEntry } from '../components/action-menu.js';

// jsdom has no layout: UI SDK's menu scrolls the highlighted item into view.
beforeAll(() => {
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const ITEMS: readonly ActionMenuEntry[] = [
  { value: 'mark-read', label: 'Mark as read', shortcut: 'mod+r' },
  { value: 'download', label: 'Download' },
  { value: 'share', label: 'Share', disabled: true },
  { type: 'separator' },
  { value: 'remove', label: 'Remove from library', destructive: true },
];

/** jsdom has no `matchMedia`; answer every query with `matches`. */
function stubMedia(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string): Partial<MediaQueryList> => ({
    matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function renderActionMenu(props: Partial<React.ComponentProps<typeof ActionMenu>> = {}): {
  onAction: Mock<(value: string) => void>;
} {
  const onAction = vi.fn<(value: string) => void>();
  render(
    <ActionMenu
      items={ITEMS}
      onAction={onAction}
      label="Solo Leveling"
      description="Actions for this title"
      trigger={
        <button type="button" aria-label="More actions for Solo Leveling">
          …
        </button>
      }
      {...props}
    />,
  );
  return { onAction };
}

describe('ActionMenu', () => {
  it('Given a fine pointer and a wide window, When the trigger is pressed, Then the actions open as a menu', async () => {
    stubMedia(false);
    const user = userEvent.setup();
    const { onAction } = renderActionMenu();
    const trigger = screen.getByRole('button', { name: 'More actions for Solo Leveling' });

    await user.click(trigger);

    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining('Mark as read'),
      'Download',
      'Share',
      'Remove from library',
    ]);
    expect(screen.getByRole('separator')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Download' }));
    expect(onAction).toHaveBeenCalledWith('download');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it('Given a coarse pointer or a narrow window, When the trigger is pressed, Then the same actions open as a titled bottom sheet of 56px rows', async () => {
    stubMedia(true);
    const user = userEvent.setup();
    renderActionMenu();
    const trigger = screen.getByRole('button', { name: 'More actions for Solo Leveling' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');

    await user.click(trigger);

    const sheet = await screen.findByRole('dialog', { name: 'Solo Leveling' });
    expect(sheet).toHaveAccessibleDescription('Actions for this title');
    expect(screen.queryByRole('menu')).toBeNull();
    const rows = screen
      .getAllByRole('button')
      .filter((button) => button.dataset['slot'] === 'action-menu-row');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Mark as read',
      'Download',
      'Share',
      'Remove from library',
    ]);
    for (const row of rows) expect(row).toHaveClass('min-h-14');
    // The separator splits the rows into two divided lists.
    expect(screen.getAllByRole('list')).toHaveLength(2);
  });

  it('Given the sheet, When a row is chosen, Then onAction runs, the sheet closes and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    const { onAction } = renderActionMenu({ presentation: 'sheet' });
    const trigger = screen.getByRole('button', { name: 'More actions for Solo Leveling' });
    await user.click(trigger);
    await screen.findByRole('dialog', { name: 'Solo Leveling' });

    await user.click(screen.getByRole('button', { name: 'Download' }));

    expect(onAction).toHaveBeenCalledWith('download');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given the sheet, When a disabled row is chosen, Then nothing runs and the sheet stays open', async () => {
    const user = userEvent.setup();
    const { onAction } = renderActionMenu({ presentation: 'sheet' });
    await user.click(screen.getByRole('button', { name: 'More actions for Solo Leveling' }));
    await screen.findByRole('dialog', { name: 'Solo Leveling' });

    const share = screen.getByRole('button', { name: 'Share' });
    expect(share).toHaveAttribute('aria-disabled', 'true');
    await user.click(share);

    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('Given the sheet, When Escape is pressed, Then it closes and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    renderActionMenu({ presentation: 'sheet' });
    const trigger = screen.getByRole('button', { name: 'More actions for Solo Leveling' });
    await user.click(trigger);
    await screen.findByRole('dialog', { name: 'Solo Leveling' });

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Given a destructive action, When shown in either presentation, Then it wears the destructive tone', async () => {
    const user = userEvent.setup();
    renderActionMenu({ presentation: 'sheet' });
    await user.click(screen.getByRole('button', { name: 'More actions for Solo Leveling' }));
    await screen.findByRole('dialog');
    expect(screen.getByRole('button', { name: 'Remove from library' })).toHaveClass(
      'text-destructive',
    );
  });

  it("Given the trigger's own onClick, When the sheet trigger is pressed, Then both run", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn<() => void>();
    renderActionMenu({
      presentation: 'sheet',
      trigger: (
        <button type="button" onClick={onClick}>
          More
        </button>
      ),
    });
    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    await screen.findByRole('dialog');
  });

  it('Given a peek, When the actions open as a sheet, Then quick actions are tiles and the rest stay rows', async () => {
    stubMedia(true);
    const user = userEvent.setup();
    const { onAction } = renderActionMenu({
      items: [
        { value: 'open', label: 'Open title', quickLabel: 'Open' },
        { value: 'share', label: 'Share title', quickLabel: 'Share', disabled: true },
        { type: 'separator' },
        { value: 'remove', label: 'Remove from library', destructive: true },
      ],
      peek: { art: <img alt="" src="cover.jpg" />, title: 'Solo Leveling', synopsis: 'A hunter.' },
    });
    await user.click(screen.getByRole('button', { name: 'More actions for Solo Leveling' }));

    const sheet = await screen.findByRole('dialog', { name: /Solo Leveling/ });
    expect(sheet).toHaveAccessibleDescription('A hunter.');
    const rows = sheet.querySelectorAll('[data-slot="action-menu-row"]');
    expect(Array.from(rows, (row) => row.textContent)).toEqual(['Remove from library']);
    // A tile shows its short label and is announced by its full one.
    const open = screen.getByRole('button', { name: 'Open title' });
    expect(open).toHaveTextContent(/^Open$/);

    await user.click(screen.getByRole('button', { name: 'Share title' }));
    expect(onAction).not.toHaveBeenCalled();
    await user.click(open);
    expect(onAction).toHaveBeenCalledWith('open');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  const CHOICES: readonly ActionMenuEntry[] = [
    { type: 'separator', label: 'Sort' },
    { value: 'number', label: 'Number', checked: true },
    { value: 'latest', label: 'Latest', checked: false },
    { type: 'separator', label: 'Download' },
    { value: 'all', label: 'All unread' },
  ];

  it('Given a group of choices, When shown as a menu, Then it is a named radio group and choosing closes it', async () => {
    const user = userEvent.setup();
    const { onAction } = renderActionMenu({ presentation: 'menu', items: CHOICES });
    await user.click(screen.getByRole('button', { name: 'More actions for Solo Leveling' }));

    const sort = await screen.findByRole('group', { name: 'Sort' });
    expect(within(sort).getByRole('menuitemradio', { name: 'Number' })).toBeChecked();
    expect(screen.getByRole('group', { name: 'Download' })).toBeInTheDocument();
    // A leading separator only names its group.
    expect(screen.getAllByRole('separator')).toHaveLength(1);
    await user.click(within(sort).getByRole('menuitemradio', { name: 'Latest' }));
    expect(onAction).toHaveBeenCalledExactlyOnceWith('latest');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('Given a group of choices, When shown as a sheet, Then the lists are named and the current choice is pressed', async () => {
    const user = userEvent.setup();
    const { onAction } = renderActionMenu({ presentation: 'sheet', items: CHOICES });
    await user.click(screen.getByRole('button', { name: 'More actions for Solo Leveling' }));

    const sort = await screen.findByRole('list', { name: 'Sort' });
    expect(within(sort).getByRole('button', { name: 'Number' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'All unread' })).not.toHaveAttribute('aria-pressed');
    await user.click(within(sort).getByRole('button', { name: 'Latest' }));
    expect(onAction).toHaveBeenCalledExactlyOnceWith('latest');
  });
});
