import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '../src/index.js';
import { present } from './present.js';

const restoreSpy = fn();

/** A backup summary: the shape the backup and storage settings use. */
function BackupCard({
  title = 'Last backup',
  description = 'Library, reading progress and settings, saved to this device.',
  level,
  size,
  onRestore,
}: {
  title?: string;
  description?: string;
  level?: 2 | 3;
  size?: 'title' | 'heading';
  onRestore?: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle {...(level === undefined ? {} : { level })} {...(size ? { size } : {})}>
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <p className="type-body">12 Dec 2026 · 214 series · 3.2 MB</p>
      </CardContent>
      <CardFooter>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline">Export</Button>
          <Button onClick={onRestore}>Restore</Button>
        </div>
      </CardFooter>
    </Card>
  );
}

const meta = {
  title: 'Primitives/Card',
  component: Card,
  render: () => (
    <div className="max-w-md">
      <BackupCard />
    </div>
  ),
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A content card with header, body and footer actions. */
export const Default: Story = {};

/** `CardTitle` sizes (`title`, `heading`) and heading levels (3 by default, 2 under the page h1). */
export const Variants: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
      <BackupCard title="Title size, level 2" level={2} size="title" />
      <BackupCard title="Heading size, level 2" level={2} size="heading" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole('heading', { level: 2, name: 'Title size, level 2' }),
    ).toHaveClass('type-title');
    await expect(
      canvas.getByRole('heading', { level: 2, name: 'Heading size, level 2' }),
    ).toHaveClass('type-heading');
    await expect(canvas.getAllByRole('heading', { level: 2 })).toHaveLength(2);
  },
};

/** Header only, body only, and the full composition. */
export const States: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle level={2}>Header only</CardTitle>
          <CardDescription>No body or footer: the header carries its own padding.</CardDescription>
        </CardHeader>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle level={2}>Body below a header</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="type-body">The body drops its top padding under the header.</p>
        </CardContent>
      </Card>
      <BackupCard level={2} />
    </div>
  ),
};

/**
 * The density budget and the theme frame: 16px interiors on every part, and a border drawn at
 * the theme's `--edge-width` in its `--edge` colour (3px ink in Hanko Pop, the default theme).
 */
export const Density: Story = {
  play: async ({ canvasElement }) => {
    const card = canvasElement.querySelector<HTMLElement>('.rounded-box');
    await expect(card).not.toBeNull();
    const surface = present(card);
    const root = getComputedStyle(document.documentElement);
    const style = getComputedStyle(surface);
    await expect(style.borderTopWidth).toBe(root.getPropertyValue('--edge-width').trim());
    await expect(surface).toHaveClass('border', 'border-edge');
    // Header, content and footer.
    await expect(Array.from(surface.children, (part) => getComputedStyle(part).padding)).toEqual([
      '16px',
      '0px 16px 16px',
      '0px 16px 16px',
    ]);
  },
};

/** Tab walks the footer actions in reading order; Enter activates the focused one. */
export const KeyboardFocus: Story = {
  beforeEach: () => {
    restoreSpy.mockClear();
  },
  render: () => (
    <div className="max-w-md">
      <BackupCard onRestore={restoreSpy} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Export' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Restore' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(restoreSpy).toHaveBeenCalledOnce();
  },
};

/** The card under the dark token set. */
export const Dark: Story = { ...States, globals: { theme: 'dark' } };

/** The low-end glass profile: the card is an opaque surface, so nothing changes. */
export const CheapGlass: Story = { ...States, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...States, globals: { theme: 'dark', glass: 'solid' } };

/** Long copy in a 390px column wraps; the footer actions wrap instead of overflowing. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="max-w-sm">
      <BackupCard
        title="Automatic backup of the whole library, reading history and per-series reader settings"
        description="Backups older than thirty days are removed automatically unless you pinned them from the backup list."
      />
    </div>
  ),
};
