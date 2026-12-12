import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const SECTIONS = [
  { value: 'chapters', label: 'Chapters', body: '142 chapters · Updated today' },
  { value: 'details', label: 'Details', body: 'Ongoing · 3 sources' },
  { value: 'history', label: 'History', body: 'Read chapter 14 three days ago' },
] as const;

function SectionTabs({
  activateOnFocus,
  disabled,
  label = 'Manga sections',
}: {
  activateOnFocus?: boolean;
  disabled?: string;
  label?: string;
}) {
  return (
    <>
      <TabsList aria-label={label} {...(activateOnFocus === undefined ? {} : { activateOnFocus })}>
        {SECTIONS.map((section) => (
          <TabsTrigger
            key={section.value}
            value={section.value}
            disabled={section.value === disabled}
          >
            {section.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {SECTIONS.map((section) => (
        <TabsContent key={section.value} value={section.value}>
          {section.body}
        </TabsContent>
      ))}
    </>
  );
}

const meta = {
  title: 'Primitives/Tabs',
  component: Tabs,
  args: { defaultValue: 'chapters', onValueChange: fn() },
  render: (args) => (
    <Tabs {...args}>
      <SectionTabs />
    </Tabs>
  ),
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

const tab = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).getByRole('tab', { name });
const panelText = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('tabpanel').textContent;

/** The manga details sections, automatic activation, with the sliding raised pill. */
export const Default: Story = {};

/** Two, four and three tabs: the pill follows each list's own selection. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      <Tabs {...args} defaultValue="library">
        <TabsList aria-label="Shelf">
          <TabsTrigger value="library">Library</TabsTrigger>
          <TabsTrigger value="updates">Updates</TabsTrigger>
        </TabsList>
      </Tabs>
      <Tabs {...args} defaultValue="all">
        <TabsList aria-label="Library filter">
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="unread">Unread</TabsTrigger>
          <TabsTrigger value="downloaded">Downloaded</TabsTrigger>
          <TabsTrigger value="completed">Completed</TabsTrigger>
        </TabsList>
      </Tabs>
      <Tabs {...args}>
        <SectionTabs />
      </Tabs>
    </div>
  ),
};

/** Selected, resting and a disabled tab (focusable per WAI-ARIA, never selected). */
export const States: Story = {
  render: (args) => (
    <Tabs {...args}>
      <SectionTabs disabled="details" />
    </Tabs>
  ),
  play: async ({ canvasElement }) => {
    const details = tab(canvasElement, 'Details');
    await expect(details).toHaveAttribute('aria-disabled', 'true');
    await userEvent.tab();
    await userEvent.keyboard('{ArrowRight}');
    await expect(details).toHaveFocus();
    await expect(details).toHaveAttribute('aria-selected', 'false');
    await expect(tab(canvasElement, 'Chapters')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(canvasElement, 'Chapters')).toHaveAttribute('data-selected');
  },
};

/** Automatic (default): arrows, Home and End move focus and select; the ends wrap. */
export const KeyboardAutomatic: Story = {
  play: async ({ args, canvasElement }) => {
    await userEvent.tab();
    await expect(tab(canvasElement, 'Chapters')).toHaveFocus();

    await userEvent.keyboard('{ArrowRight}');
    await expect(tab(canvasElement, 'Details')).toHaveFocus();
    await expect(tab(canvasElement, 'Details')).toHaveAttribute('aria-selected', 'true');
    await expect(args.onValueChange).toHaveBeenLastCalledWith('details');
    await waitFor(() => expect(panelText(canvasElement)).toBe('Ongoing · 3 sources'));

    await userEvent.keyboard('{End}');
    await expect(tab(canvasElement, 'History')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Home}');
    await expect(tab(canvasElement, 'Chapters')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowLeft}');
    await expect(tab(canvasElement, 'History')).toHaveFocus();
    await expect(tab(canvasElement, 'History')).toHaveAttribute('aria-selected', 'true');

    // One tab stop: Tab leaves the list for the selected panel.
    await userEvent.tab();
    await expect(within(canvasElement).getByRole('tabpanel')).toHaveFocus();
  },
};

/** `activateOnFocus={false}`: arrows move focus only; Enter or Space selects. */
export const KeyboardManual: Story = {
  // `Tabs` reads `activateOnFocus` from a `TabsList` written in its children, so it is inline here.
  render: (args) => (
    <Tabs {...args}>
      <TabsList aria-label="Manga sections" activateOnFocus={false}>
        {SECTIONS.map((section) => (
          <TabsTrigger key={section.value} value={section.value}>
            {section.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {SECTIONS.map((section) => (
        <TabsContent key={section.value} value={section.value}>
          {section.body}
        </TabsContent>
      ))}
    </Tabs>
  ),
  play: async ({ args, canvasElement }) => {
    await userEvent.tab();
    await userEvent.keyboard('{ArrowRight}');
    await expect(tab(canvasElement, 'Details')).toHaveFocus();
    await expect(tab(canvasElement, 'Details')).toHaveAttribute('aria-selected', 'false');
    await expect(args.onValueChange).not.toHaveBeenCalled();

    await userEvent.keyboard('{Enter}');
    await expect(tab(canvasElement, 'Details')).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(panelText(canvasElement)).toBe('Ongoing · 3 sources'));

    await userEvent.keyboard('{End}');
    await expect(tab(canvasElement, 'History')).toHaveAttribute('aria-selected', 'false');
    await userEvent.keyboard(' ');
    await expect(tab(canvasElement, 'History')).toHaveAttribute('aria-selected', 'true');
    await expect(args.onValueChange).toHaveBeenCalledTimes(2);
  },
};

/**
 * The raised pill takes the theme's material (DESIGN.md §2.6): the edge width painted on the root
 * and the raised surface fill, and it still slides to the tab an arrow key selects.
 */
export const ThemeMaterial: Story = {
  beforeEach: () => {
    const root = document.documentElement;
    root.style.setProperty('--edge-width', '2px');
    return () => root.style.removeProperty('--edge-width');
  },
  play: async ({ canvasElement }) => {
    const indicator = canvasElement.querySelector<HTMLElement>('[data-slot="tabs-indicator"]');
    if (indicator === null) throw new Error('The list renders no indicator.');
    await expect(getComputedStyle(indicator).borderTopWidth).toBe('2px');
    await expect(indicator).toHaveClass('bg-surface-raised');
    const before = getComputedStyle(indicator).translate;
    await userEvent.click(tab(canvasElement, 'Chapters'));
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() =>
      expect(tab(canvasElement, 'Details')).toHaveAttribute('aria-selected', 'true'),
    );
    await waitFor(() => expect(getComputedStyle(indicator).translate).not.toBe(before));
  },
};

/** The variant set under the dark token set. */
export const Dark: Story = {
  ...Variants,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: tabs carry no glass, so they must read the same. */
export const CheapGlass: Story = {
  ...Variants,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Variants,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, selection still lands the pill on the tab; its slide is CSS-gated. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(tab(canvasElement, 'History'));
    const pill = canvasElement.querySelector<HTMLElement>('[data-slot="tabs-indicator"]');
    if (pill === null) throw new Error('no tabs indicator');
    await expect(pill).toHaveAttribute('aria-hidden', 'true');
    const history = tab(canvasElement, 'History');
    await waitFor(() =>
      expect(Number.parseFloat(pill.style.getPropertyValue('--active-tab-left'))).toBeCloseTo(
        history.offsetLeft,
        0,
      ),
    );
    // The OS preference drops the slide; the in-app switch only governs GSAP.
    await expect(pill).toHaveClass('motion-reduce:transition-none');
  },
};

/** Long labels in a 390px column: each tab keeps one line and the list scrolls sideways. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <div className="max-w-full overflow-x-auto">
      <Tabs {...args} defaultValue="all">
        <TabsList aria-label="Library categories">
          <TabsTrigger value="all">All titles in library</TabsTrigger>
          <TabsTrigger value="reading">Currently reading</TabsTrigger>
          <TabsTrigger value="plan">Plan to read later</TabsTrigger>
          <TabsTrigger value="done">Completed</TabsTrigger>
        </TabsList>
        <TabsContent value="all">218 titles</TabsContent>
        <TabsContent value="reading">12 titles</TabsContent>
        <TabsContent value="plan">40 titles</TabsContent>
        <TabsContent value="done">166 titles</TabsContent>
      </Tabs>
    </div>
  ),
};
