import type { Meta, StoryObj } from '@storybook/react-vite';
import { Download, Palette, Puzzle, BookOpen, HardDrive } from '../src/icons/index.js';
import { expect, userEvent, within } from 'storybook/test';
import { NavList, NavRow } from '../src/components/nav-list.js';
import { Badge } from '../src/components/ui/badge.js';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../src/components/ui/sheet.js';
import { present } from './present.js';

function SettingsIndex({ current }: { current?: string }) {
  return (
    <nav aria-label="Settings" className="max-w-sm">
      <NavList>
        <NavRow
          href="#appearance"
          icon={<Palette />}
          title="Appearance"
          value="Hanko Pop, dark"
          current={current === 'appearance'}
        />
        <NavRow
          href="#reader"
          icon={<BookOpen />}
          title="Reader"
          value="Paged, right to left"
          current={current === 'reader'}
        />
        <NavRow
          href="#extensions"
          icon={<Puzzle />}
          title="Extensions"
          value="6 installed"
          trailing={<Badge>2 updates</Badge>}
          current={current === 'extensions'}
        />
        <NavRow
          href="#storage"
          icon={<HardDrive />}
          title="Storage"
          value="1.4 GB of images"
          current={current === 'storage'}
        />
      </NavList>
    </nav>
  );
}

const meta = {
  title: 'Patterns/NavList',
  component: NavList,
  render: () => <SettingsIndex />,
} satisfies Meta<typeof NavList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The settings index: one card, hairlines between rows, a one-line value summary per row. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const links = canvas.getAllByRole('link');
    await expect(links).toHaveLength(4);
    for (const link of links) {
      await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(56);
      // No per-row border: the card is the one resting outline.
      await expect(getComputedStyle(link).borderTopWidth).toBe('0px');
      await expect(link).not.toHaveAttribute('aria-current');
    }
    await expect(canvas.getByRole('link', { name: /Appearance\s*Hanko Pop, dark/ })).toBeVisible();
  },
};

/**
 * The split layout's selection: `current` sets `aria-current="page"` and the tinted, heavier row;
 * the hover fill and the inset focus ring belong to the other rows.
 */
export const States: Story = {
  render: () => <SettingsIndex current="reader" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const current = canvas.getByRole('link', { name: /Reader/ });
    await expect(current).toHaveAttribute('aria-current', 'page');
    const others = canvas.getAllByRole('link').filter((link) => link !== current);
    for (const link of others) await expect(link).not.toHaveAttribute('aria-current');
    await expect(getComputedStyle(current).backgroundColor).not.toBe(
      getComputedStyle(present(others[0])).backgroundColor,
    );
    const title = present(current.querySelector('.type-label'));
    await expect(Number(getComputedStyle(title).fontWeight)).toBeGreaterThanOrEqual(600);
  },
};

/** Tab walks the links in order (no roving: it stays a list of links); focus shows an inset ring. */
export const KeyboardFocus: Story = {
  play: async ({ canvasElement }) => {
    const links = within(canvasElement).getAllByRole('link');
    await userEvent.tab();
    await expect(links[0]).toHaveFocus();
    await expect(getComputedStyle(present(links[0])).boxShadow).toContain('inset');
    await userEvent.tab();
    await expect(links[1]).toHaveFocus();
  },
};

/** Inside a sheet the sheet is the surface, so the list drops its card (`surface="none"`). */
export const InSheet: Story = {
  render: () => (
    <Sheet open>
      <SheetContent side="bottom">
        <SheetHeader>
          <SheetTitle>More</SheetTitle>
          <SheetDescription>Everything not in the bottom bar.</SheetDescription>
        </SheetHeader>
        <NavList surface="none" aria-label="More">
          <NavRow href="#downloads" icon={<Download />} title="Downloads" value="3 in queue" />
          <NavRow href="#extensions" icon={<Puzzle />} title="Extensions" />
        </NavList>
      </SheetContent>
    </Sheet>
  ),
  play: async () => {
    const list = within(document.body).getByRole('list', { name: 'More' });
    await expect(list.closest('.rounded-box.border')).toBeNull();
  },
};

/** The selection under the dark token set. */
export const Dark: Story = { ...States, globals: { theme: 'dark' } };

/** Long titles and values in a 390px column truncate to one line each. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="max-w-xs">
      <NavList aria-label="Providers">
        <NavRow
          href="#p"
          icon={<Puzzle />}
          title="An exceptionally long provider name from a community registry"
          value="v12.4.0 · English, Español, Português, 日本語"
          trailing={<Badge>Update</Badge>}
        />
      </NavList>
    </div>
  ),
};
