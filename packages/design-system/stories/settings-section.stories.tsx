import type { Meta, StoryObj } from '@storybook/react-vite';
import { useId } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { Button, DividedList, DividedRow, SettingsSection, Switch } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { present } from './present.js';

function ReadingRows() {
  // Several sections render these rows at once, so the label ids must stay unique per instance.
  const id = useId();
  return (
    <DividedList>
      <DividedRow>
        <div className="flex flex-col gap-0.5">
          <span id={`${id}-autoplay`} className="type-label">
            Continue to the next chapter
          </span>
          <span className="text-muted-foreground">Open the next chapter at the last page</span>
        </div>
        <Switch aria-labelledby={`${id}-autoplay`} defaultChecked />
      </DividedRow>
      <DividedRow>
        <div className="flex flex-col gap-0.5">
          <span id={`${id}-zoom`} className="type-label">
            Keep zoom between pages
          </span>
          <span className="text-muted-foreground">Applies to paged and double-page modes</span>
        </div>
        <Switch aria-labelledby={`${id}-zoom`} />
      </DividedRow>
    </DividedList>
  );
}

const meta = {
  title: 'Patterns/SettingsSection',
  component: SettingsSection,
  args: {
    title: 'Reading',
    description: 'How chapters open and move between pages.',
    children: <ReadingRows />,
  },
  render: (args) => (
    <div className="max-w-2xl">
      <SettingsSection {...args} />
    </div>
  ),
} satisfies Meta<typeof SettingsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A reading settings group: a divided list of toggles on one soft surface. */
export const Default: Story = {};

/** The three shapes the props produce: plain, collapsible and danger. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex max-w-2xl flex-col gap-6">
      <SettingsSection {...args} />
      <SettingsSection
        title="Downloads"
        description="Where chapters are stored for offline reading."
        collapsed
      >
        <ReadingRows />
      </SettingsSection>
      <SettingsSection title="Reset library" description="Removes every saved series." danger>
        <Button variant="destructive">Reset library</Button>
      </SettingsSection>
    </div>
  ),
};

/**
 * The compact interior: 20px around from the tablet class up and none on a phone, 8px between the
 * heading and its rows, and every row at least the 44px touch height. The group has no outline.
 */
export const Compact: Story = {
  play: async ({ canvasElement }) => {
    const surface = present(canvasElement.querySelector<HTMLElement>('[data-settings-section]'));
    const isWide = globalThis.matchMedia('(width >= 37.5rem)').matches;
    const { padding, borderTopWidth, rowGap } = getComputedStyle(surface);
    await expect({ padding, borderTopWidth, rowGap }).toEqual({
      padding: isWide ? '20px' : '0px',
      borderTopWidth: '0px',
      rowGap: '8px',
    });
    const rows = Array.from(surface.querySelectorAll('li'));
    await expect(rows).toHaveLength(2);
    await expect(
      Math.min(...rows.map((row) => row.getBoundingClientRect().height)),
    ).toBeGreaterThanOrEqual(44);
    // A row is no second box: no fill of its own inside the group.
    await expect(rows.map((row) => getComputedStyle(row).backgroundColor)).toEqual([
      'rgba(0, 0, 0, 0)',
      'rgba(0, 0, 0, 0)',
    ]);
    // Only the hairline between rows (`divide-y` rules every row but the last at its bottom).
    await expect(rows.map((row) => getComputedStyle(row).borderBottomWidth)).toEqual([
      '1px',
      '0px',
    ]);
  },
};

/** Collapsed (closed), open, and danger with its warning icon and tinted heading. */
export const States: Story = {
  render: (args) => (
    <div className="flex max-w-2xl flex-col gap-6">
      <SettingsSection {...args} title="Closed" collapsed />
      <SettingsSection {...args} title="Open" />
      <SettingsSection {...args} title="Danger zone" danger />
    </div>
  ),
};

/** Tab reaches the header button; Enter and Space fold and unfold the section. */
export const KeyboardToggle: Story = {
  args: { title: 'Downloads', collapsed: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const header = canvas.getByRole('button', { name: 'Downloads' });
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    // DESIGN.md §4: the h2 wraps the toggle, so heading navigation still lands on the section.
    await expect(canvas.getByRole('heading', { name: 'Downloads', level: 2 })).toContainElement(
      header,
    );

    await userEvent.tab();
    await expect(header).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(canvas.getByText('How chapters open and move between pages.')).toBeVisible();

    await userEvent.tab();
    await expect(
      canvas.getByRole('switch', { name: 'Continue to the next chapter' }),
    ).toHaveFocus();

    await userEvent.tab({ shift: true });
    await userEvent.keyboard(' ');
    await expect(header).toHaveAttribute('aria-expanded', 'false');
  },
};

/** Both sections under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** Cheap glass profile: the surface is opaque already, so nothing should change. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion, a fold snaps to its end state: open after one activation. */
export const ReducedMotion: Story = {
  args: { title: 'Downloads', collapsed: true },
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const header = canvas.getByRole('button', { name: 'Downloads' });
    await userEvent.click(header);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(canvas.getByRole('switch', { name: 'Keep zoom between pages' })).toBeVisible();
  },
};

/** A long title and description in a 390px column wrap without pushing the chevron out. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    title: 'Storage, offline downloads and cached chapter images for every source',
    description:
      'Downloaded chapters stay on this device until you remove them. Cached images are cleared when the cache passes its limit, oldest first.',
    collapsed: true,
  },
  render: (args) => (
    <div className="max-w-sm">
      <SettingsSection {...args} />
    </div>
  ),
};
